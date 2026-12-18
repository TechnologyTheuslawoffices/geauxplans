/**
 * GeauxPlans' own drip engine: nurture emails from docs/nurture-funnel.md.
 *
 *   recordEvent(event, payload)  an event comes in (leads, Stripe, submissions);
 *                                it starts and stops enrollments, and sends any
 *                                step that is due right away (A1).
 *   runDue()                     the cron (every 15 min) sends every due step.
 *
 * Tables: supabase-migrations/018_drip_engine.sql.
 *
 * Sending is controlled by DRIP_SENDING:
 *   off  (default) nothing is sent; events and enrollments are still recorded
 *   test           only to staff addresses in TEMPLATE_ADMIN_EMAILS
 *   on             to everyone
 * and also needs RESEND_API_KEY, DRIP_FROM and DRIP_MAILING_ADDRESS (the law
 * requires a postal address in every marketing email).
 *
 * A step more than STALE_MS late is skipped rather than sent, so turning sending
 * on after a pause never sends a backlog of old emails.
 */

const { supabase } = require('../../config/supabase');
const { SEQUENCES, ESTATE_PRODUCTS, LEGAL_EDGE, FILL_NOW_BRANCHES, HOUR } = require('./sequences');
const { TEMPLATES, render } = require('./templates');
const { sendEmail, mailerConfigured } = require('./mailer');
const { adminEmails } = require('../../middleware/templateAdmin');

const STALE_MS = 48 * HOUR;
const TZ = 'America/Chicago';

const normEmail = (e) => (typeof e === 'string' ? e.trim().toLowerCase() : '');

function settings() {
  const mode = ['test', 'on'].includes(process.env.DRIP_SENDING) ? process.env.DRIP_SENDING : 'off';
  return {
    mode,
    mailingAddress: (process.env.DRIP_MAILING_ADDRESS || '').trim(),
    siteUrl: (process.env.DRIP_SITE_URL || 'https://geauxplans.com').replace(/\/$/, ''),
    apiUrl: (process.env.DRIP_PUBLIC_API_URL || 'https://geauxplans-backend.vercel.app/api').replace(/\/$/, ''),
    mailer: mailerConfigured(),
  };
}

/** Why this address can't be sent to right now, or null if it can. */
function sendBlocker(email) {
  const s = settings();
  if (s.mode === 'off') return 'sending is off';
  if (!s.mailer) return 'email sender not set up';
  if (!s.mailingAddress) return 'no mailing address';
  if (s.mode === 'test' && !adminEmails().includes(email)) return 'test mode (staff only)';
  return null;
}

function centralHour(date) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(date));
}

const inWindow = (date, w) => !w || (centralHour(date) >= w.from && centralHour(date) < w.to);

// ---------------------------------------------------------------- contacts --

async function upsertContact(email, firstName) {
  await supabase.from('drip_contacts').upsert({ email }, { onConflict: 'email', ignoreDuplicates: true });
  if (firstName) {
    await supabase
      .from('drip_contacts')
      .update({ first_name: firstName, updated_at: new Date().toISOString() })
      .eq('email', email);
  }
}

async function getContact(email) {
  const { data } = await supabase.from('drip_contacts').select('*').eq('email', email).maybeSingle();
  return data;
}

async function hasEstatePurchase(email) {
  const { data } = await supabase
    .from('drip_events')
    .select('id')
    .eq('email', email)
    .eq('event', 'purchase.completed')
    .eq('payload->>estate', 'true')
    .limit(1);
  return !!(data && data.length);
}

// ------------------------------------------------------------- enrollments --

/** Start a sequence for a contact, honouring its re-entry rule. Returns the row or null. */
async function enroll(email, sequenceId, branch = '', now = new Date()) {
  const seq = SEQUENCES[sequenceId];
  const { data: existing } = await supabase
    .from('drip_enrollments')
    .select('*')
    .eq('email', email)
    .eq('sequence_id', sequenceId);
  const rows = existing || [];
  const same = rows.find((r) => r.branch === branch);

  const fresh = {
    status: 'active',
    cycle: 0,
    cycle_started_at: now.toISOString(),
    next_step: 0,
    next_send_at: new Date(now.getTime() + seq.steps[0].delay).toISOString(),
    stop_reason: null,
    started_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  if (seq.reentry === 'never' && rows.length) return null;
  if (seq.reentry === 'per_branch' && same) return null;
  if (seq.reentry === 'after_stop' && same) {
    if (same.status === 'active') return null;
    const { data } = await supabase.from('drip_enrollments').update(fresh).eq('id', same.id).select().single();
    return data;
  }

  const { data, error } = await supabase
    .from('drip_enrollments')
    .insert({ email, sequence_id: sequenceId, branch, ...fresh })
    .select()
    .single();
  if (error) {
    // 23505: another request enrolled them a moment ago.
    if (error.code !== '23505') console.error(`Drip enroll ${sequenceId} failed:`, error.message);
    return null;
  }
  return data;
}

async function stop(email, sequenceId, reason, { exceptBranch } = {}) {
  let q = supabase
    .from('drip_enrollments')
    .update({ status: 'stopped', next_send_at: null, stop_reason: reason, updated_at: new Date().toISOString() })
    .eq('email', email)
    .eq('status', 'active');
  if (sequenceId) q = q.eq('sequence_id', sequenceId);
  if (exceptBranch != null) q = q.neq('branch', exceptBranch);
  const { error } = await q;
  if (error) console.error(`Drip stop ${sequenceId || 'all'} failed:`, error.message);
}

// ------------------------------------------------------------------ events --

/**
 * Record an event and apply the funnel's start/stop rules.
 * payload: { email, firstName?, name?, dedupeKey?, ...event fields }
 */
async function recordEvent(event, payload = {}) {
  if (!supabase) return { skipped: 'no database' };
  const email = normEmail(payload.email);
  if (!email) return { skipped: 'no email' };

  const { dedupeKey, ...rest } = payload;
  const firstName = (payload.firstName || (payload.name || '').trim().split(/\s+/)[0] || '').slice(0, 100);
  await upsertContact(email, firstName);

  const { error: evError } = await supabase
    .from('drip_events')
    .insert({ event, email, dedupe_key: dedupeKey || null, payload: { ...rest, email } });
  if (evError) {
    if (evError.code === '23505') return { duplicate: true };
    console.error(`Drip event ${event} not stored:`, evError.message);
    return { error: evError.message };
  }

  const started = [];
  if (event === 'lead.starter_kit') {
    if (!(await hasEstatePurchase(email))) started.push(await enroll(email, 'gp_starter_kit_nurture'));
  } else if (event === 'fill_now.started') {
    await stop(email, 'gp_starter_kit_nurture', 'started a plan');
    if (!(await hasEstatePurchase(email))) {
      const plan = FILL_NOW_BRANCHES[payload.details?.plan] ? payload.details.plan : 'will';
      await stop(email, 'gp_finish_your_plan', 'started another plan', { exceptBranch: plan });
      started.push(await enroll(email, 'gp_finish_your_plan', plan));
    }
  } else if (event === 'purchase.completed') {
    if (payload.estate) {
      await stop(email, 'gp_starter_kit_nurture', 'purchased');
      await stop(email, 'gp_finish_your_plan', 'purchased');
    }
    if ((payload.products || []).some((p) => Number(p.productId) === LEGAL_EDGE)) {
      started.push(await enroll(email, 'gp_legal_edge_annual_review'));
    }
  } else if (event === 'subscription.cancelled' && Number(payload.productId) === LEGAL_EDGE) {
    await stop(email, 'gp_legal_edge_annual_review', 'subscription cancelled');
  }

  // Send whatever is due now (the Starter Kit email goes out immediately).
  for (const row of started.filter(Boolean)) {
    await processEnrollment(row).catch((e) => console.error('Drip immediate send failed:', e.message));
  }
  return { recorded: true, started: started.filter(Boolean).map((r) => r.sequence_id) };
}

// ----------------------------------------------------------------- sending --

function nextPosition(row, seq) {
  let step = row.next_step + 1;
  let cycle = row.cycle;
  let cycleStart = new Date(row.cycle_started_at);
  if (step >= seq.steps.length) {
    if (!seq.repeatEvery) return null;
    step = 0;
    cycle += 1;
    cycleStart = new Date(cycleStart.getTime() + seq.repeatEvery);
  }
  return {
    next_step: step,
    cycle,
    cycle_started_at: cycleStart.toISOString(),
    next_send_at: new Date(cycleStart.getTime() + seq.steps[step].delay).toISOString(),
  };
}

async function advance(row, seq) {
  const pos = nextPosition(row, seq);
  const update = pos
    ? { ...pos, updated_at: new Date().toISOString() }
    : { status: 'completed', next_send_at: null, updated_at: new Date().toISOString() };
  const { data } = await supabase.from('drip_enrollments').update(update).eq('id', row.id).select().single();
  return data || { ...row, ...update };
}

async function logSkip(row, step, reason) {
  await supabase.from('drip_sends').insert({
    enrollment_id: row.id,
    email: row.email,
    step_key: `${row.cycle}:${step.id}`,
    template: step.template,
    status: 'skipped',
    error: reason,
  });
}

function unsubscribeLinks(contact) {
  const s = settings();
  return {
    page: `${s.siteUrl}/unsubscribe?t=${contact.unsubscribe_token}`,
    oneClick: `${s.apiUrl}/drip/unsubscribe?t=${contact.unsubscribe_token}`,
  };
}

/**
 * Send this enrollment's next step if it is due. Late steps are skipped.
 * Returns what happened: 'sent' | 'failed' | 'retry' | 'waiting' | 'blocked' | 'done' | 'stopped'.
 */
async function processEnrollment(row, now = new Date()) {
  const seq = SEQUENCES[row.sequence_id];
  if (!seq || row.status !== 'active') return 'done';

  // Skip past anything too late to be worth sending.
  for (;;) {
    const step = seq.steps[row.next_step];
    const due = new Date(row.cycle_started_at).getTime() + step.delay;
    if (due > now.getTime()) return 'waiting';
    if (now.getTime() - due <= STALE_MS) break;
    await logSkip(row, step, 'too late to send');
    row = await advance(row, seq);
    if (row.status !== 'active') return 'done';
  }

  const step = seq.steps[row.next_step];
  const contact = await getContact(row.email);
  if (!contact || contact.unsubscribed_at) {
    await stop(row.email, null, 'unsubscribed');
    return 'stopped';
  }
  if (!inWindow(now, step.window)) return 'waiting';
  const blocker = sendBlocker(row.email);
  if (blocker) return 'blocked';

  // Claim the step first: a second run racing this one gets a unique violation.
  const stepKey = `${row.cycle}:${step.id}`;
  const { data: claim, error: claimError } = await supabase
    .from('drip_sends')
    .insert({ enrollment_id: row.id, email: row.email, step_key: stepKey, template: step.template, status: 'sending' })
    .select('id')
    .single();
  if (claimError) return claimError.code === '23505' ? 'done' : 'failed';

  const s = settings();
  const links = unsubscribeLinks(contact);
  const branch = seq.branches ? seq.branches[row.branch] || seq.branches[seq.defaultBranch] : {};
  const mail = render(step.template, {
    ...branch,
    ...(contact.first_name ? { first_name: contact.first_name } : {}),
    unsubscribe_url: links.page,
    mailing_address: s.mailingAddress,
  });
  const result = await sendEmail({
    to: row.email,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    oneClickUrl: links.oneClick,
    idempotencyKey: `${row.id}:${stepKey}`,
  });

  if (result.ok) {
    await supabase.from('drip_sends').update({ status: 'sent', subject: mail.subject, provider_id: result.id }).eq('id', claim.id);
    await advance(row, seq);
    return 'sent';
  }
  if (result.retry) {
    // Release the claim; the next run tries again until the step goes stale.
    await supabase.from('drip_sends').delete().eq('id', claim.id);
    console.error(`Drip send ${stepKey} to ${row.email} will retry: ${result.error}`);
    return 'retry';
  }
  await supabase.from('drip_sends').update({ status: 'failed', subject: mail.subject, error: result.error }).eq('id', claim.id);
  await advance(row, seq);
  console.error(`Drip send ${stepKey} to ${row.email} failed: ${result.error}`);
  return 'failed';
}

/** Cron: send every due step, within the time budget. */
async function runDue({ budgetMs = 50000, limit = 500 } = {}) {
  if (!supabase) return { skipped: 'no database' };
  const started = Date.now();
  const now = new Date();
  const { data: rows, error } = await supabase
    .from('drip_enrollments')
    .select('*')
    .eq('status', 'active')
    .lte('next_send_at', now.toISOString())
    .order('next_send_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);

  const counts = { due: rows.length, mode: settings().mode };
  for (const row of rows) {
    if (Date.now() - started > budgetMs) {
      counts.outOfTime = true;
      break;
    }
    const outcome = await processEnrollment(row, now).catch((e) => {
      console.error(`Drip enrollment ${row.id} threw:`, e.message);
      return 'error';
    });
    counts[outcome] = (counts[outcome] || 0) + 1;
  }
  return counts;
}

// ------------------------------------------------------------------- staff --

async function unsubscribe(token) {
  if (!supabase || !/^[0-9a-f-]{36}$/i.test(token || '')) return { ok: false };
  const { data } = await supabase
    .from('drip_contacts')
    .select('email, unsubscribed_at')
    .eq('unsubscribe_token', token)
    .maybeSingle();
  if (!data) return { ok: false };
  if (!data.unsubscribed_at) {
    await supabase
      .from('drip_contacts')
      .update({ unsubscribed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('email', data.email);
  }
  await stop(data.email, null, 'unsubscribed');
  return { ok: true };
}

/** Staff: unsubscribe by address (creates the contact if it is new, so it stays blocked). */
async function unsubscribeEmail(email) {
  email = normEmail(email);
  await upsertContact(email);
  await supabase
    .from('drip_contacts')
    .update({ unsubscribed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('email', email)
    .is('unsubscribed_at', null);
  await stop(email, null, 'unsubscribed by staff');
}

async function resubscribeEmail(email) {
  email = normEmail(email);
  await supabase.from('drip_contacts').update({ unsubscribed_at: null, updated_at: new Date().toISOString() }).eq('email', email);
}

async function status() {
  const s = settings();
  const since = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const [enr, sends, recent, contacts, unsubscribed] = await Promise.all([
    supabase.from('drip_enrollments').select('sequence_id, branch, status, next_step').limit(20000),
    supabase.from('drip_sends').select('template, status').gte('created_at', since).limit(20000),
    supabase.from('drip_sends').select('email, step_key, template, subject, status, error, created_at').order('created_at', { ascending: false }).limit(40),
    supabase.from('drip_contacts').select('email', { count: 'exact', head: true }),
    supabase.from('drip_contacts').select('email', { count: 'exact', head: true }).not('unsubscribed_at', 'is', null),
  ]);
  const err = [enr, sends, recent].find((r) => r.error);
  if (err) throw new Error(err.error.message);

  const sequences = Object.entries(SEQUENCES).map(([id, seq]) => {
    const rows = enr.data.filter((r) => r.sequence_id === id);
    const count = (st) => rows.filter((r) => r.status === st).length;
    return {
      id,
      name: seq.name,
      active: count('active'),
      completed: count('completed'),
      stopped: count('stopped'),
      steps: seq.steps.map((step, i) => {
        const tpl = TEMPLATES[step.template];
        const sent7 = sends.data.filter((x) => x.template === step.template);
        return {
          id: step.id,
          template: step.template,
          subject: tpl.subject,
          legal: !!tpl.legal,
          delayHours: Math.round(step.delay / HOUR),
          waiting: rows.filter((r) => r.status === 'active' && r.next_step === i).length,
          sent7d: sent7.filter((x) => x.status === 'sent').length,
          failed7d: sent7.filter((x) => x.status === 'failed').length,
          skipped7d: sent7.filter((x) => x.status === 'skipped').length,
        };
      }),
    };
  });

  return {
    mode: s.mode,
    ready: { mailer: s.mailer, mailingAddress: !!s.mailingAddress, from: process.env.DRIP_FROM || null },
    contacts: contacts.count || 0,
    unsubscribed: unsubscribed.count || 0,
    sequences,
    recent: recent.data,
  };
}

async function contactDetail(email) {
  email = normEmail(email);
  const [contact, events, enrollments, sends] = await Promise.all([
    getContact(email),
    supabase.from('drip_events').select('event, payload, occurred_at').eq('email', email).order('occurred_at', { ascending: false }).limit(50),
    supabase.from('drip_enrollments').select('*').eq('email', email).order('started_at', { ascending: false }),
    supabase.from('drip_sends').select('step_key, template, subject, status, error, created_at').eq('email', email).order('created_at', { ascending: false }).limit(100),
  ]);
  return {
    contact: contact ? { email: contact.email, first_name: contact.first_name, unsubscribed_at: contact.unsubscribed_at, created_at: contact.created_at } : null,
    events: events.data || [],
    enrollments: (enrollments.data || []).map((e) => ({ ...e, sequence_name: SEQUENCES[e.sequence_id]?.name || e.sequence_id })),
    sends: sends.data || [],
  };
}

function preview(templateId, vars = {}) {
  const s = settings();
  return render(templateId, {
    first_name: 'Jane',
    ...FILL_NOW_BRANCHES.will,
    unsubscribe_url: `${s.siteUrl}/unsubscribe?t=preview`,
    mailing_address: s.mailingAddress || '[mailing address]',
    ...vars,
  });
}

/** Staff: send one template to an address now, whatever the sending mode. */
async function sendTest(templateId, to) {
  const mail = preview(templateId);
  return sendEmail({ to, subject: `[Test] ${mail.subject}`, html: mail.html, text: mail.text });
}

module.exports = {
  recordEvent,
  runDue,
  processEnrollment,
  unsubscribe,
  unsubscribeEmail,
  resubscribeEmail,
  status,
  contactDetail,
  preview,
  sendTest,
  settings,
  ESTATE_PRODUCTS,
};
