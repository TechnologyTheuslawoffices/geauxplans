/**
 * AI drafter with human approval, behind the template editor
 * (geauxplans-react pages/admin/TemplateEditor.tsx).
 *
 * Once a day (routes/cron.js) this fetches the Louisiana laws each template is
 * checked against (table template_law_watch) from legis.la.gov. When a law's
 * text changes, or a template has not been reviewed against the current text,
 * Claude reviews the template (services/lawDrafterAI.js) and its proposals are
 * stored as edits. Staff can also ask for changes in the editor's chat or on a
 * single paragraph.
 *
 * Every edit replaces a paragraph, inserts paragraph(s) after one, or deletes
 * one (services/docxModel.js keeps Word formatting, fields and links). Colours:
 *   red    — raised by the daily law check (origin 'ai')
 *   yellow — asked for by a person (origin 'human')
 * Staff accept or reject edits; an approver (an @theuslawoffices.com account)
 * turns the accepted ones into a new version through the template manager's own
 * path: upload → check → make live. Nothing reaches clients before that.
 */

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const templates = require('./docTemplates');
const docx = require('./docxModel');
const ai = require('./lawDrafterAI');
const interview = require('./interviewMap');
const lawLibrary = require('./lawLibrary');
const templateIndex = require('./templateIndex');

const APPROVER_DOMAIN = '@theuslawoffices.com';
const isApprover = (email) => typeof email === 'string' && email.toLowerCase().endsWith(APPROVER_DOMAIN);

const LAW_CHECK = 'GeauxPlans law check';
const OPEN_STATES = ['open', 'accepted', 'rejected'];
const KINDS = ['replace', 'insert_after', 'delete'];

const err = (message, status) => Object.assign(new Error(message), { status });

function requireStore() {
  if (!supabase) throw err('The database is not configured.', 503);
}

function requireApprover(email) {
  if (!isApprover(email)) throw err(`Only ${APPROVER_DOMAIN} accounts can do that.`, 403);
}

function templateOrThrow(name) {
  const t = templates.getLibrary().byName.get(name);
  if (!t) throw err('Not found', 404);
  return t;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

// ─── Citations ────────────────────────────────────────────────────────────────

/** "C.C. art. 1577" or "R.S. 40:1151.2", normalised; null if not one of those. */
function normaliseCitation(input) {
  const s = String(input || '').trim();
  const cc = s.match(/^(?:La\.?\s*)?C\.?\s*C\.?\s*(?:art\.?|article)\s*(\d+(?:\.\d+)?)$/i) || s.match(/^(?:Civil Code\s*)?(?:art\.?|article)\s*(\d+(?:\.\d+)?)$/i);
  if (cc) return `C.C. art. ${cc[1]}`;
  const rs = s.match(/^(?:La\.?\s*)?R\.?\s*S\.?\s*(\d+)\s*:\s*(\d+(?:\.\d+)?)$/i);
  if (rs) return `R.S. ${rs[1]}:${rs[2]}`;
  return null;
}

/** How the law's own page heads it, to confirm we fetched the right one. */
function headingPattern(citation) {
  const cc = citation.match(/^C\.C\. art\. (\d+(?:\.\d+)?)$/);
  if (cc) return new RegExp(`Art\\.\\s*${cc[1].replace('.', '\\.')}\\b`);
  const rs = citation.match(/^R\.S\. (\d+):(\d+(?:\.\d+)?)$/);
  if (rs) return new RegExp(`RS\\s*${rs[1]}:${rs[2].replace('.', '\\.')}\\b`);
  return null;
}

// ─── What to watch ────────────────────────────────────────────────────────────

async function watchMap() {
  const { data, error } = await supabase.from('template_law_watch').select('template_name, citation');
  if (error) throw err(`Law list unavailable: ${error.message}`, 500);
  const map = new Map();
  for (const r of data || []) {
    if (!map.has(r.template_name)) map.set(r.template_name, []);
    map.get(r.template_name).push(r.citation);
  }
  return map;
}

async function lawsOf(name) {
  const { data } = await supabase.from('template_law_watch').select('citation').eq('template_name', name);
  return (data || []).map((r) => r.citation).sort();
}

// ─── Fetching the law ─────────────────────────────────────────────────────────

const decodeHtml = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&');

function pageText(html) {
  return decodeHtml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

async function fetchLawText(url, citation) {
  const id = (url.match(/[?&]d=(\d+)/) || [])[1];
  if (!id) throw err('Not a legis.la.gov law page.', 422);
  const res = await fetch(`https://legis.la.gov/legis/LawPrint.aspx?d=${id}`, {
    headers: { 'User-Agent': 'GeauxPlans law check (+https://geauxplans.com)' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw err(`legis.la.gov answered ${res.status}.`, 502);
  const text = pageText(await res.text());
  // A page with no law on it at all is the site failing (maintenance or a block
  // page), not the wrong law: report it as unreachable and keep the link.
  if (!/\bArt\.\s*\d|§\s*\d|\bRS\s*\d+:\d/.test(text)) throw err('legis.la.gov returned a page with no law on it (site down or blocking).', 503);
  const heading = headingPattern(citation);
  const at = heading ? text.search(heading) : -1;
  if (at < 0) throw err(`That page is not ${citation}.`, 404);
  return text.slice(at, at + 30000).split(/\nIf you experience any technical difficulties/i)[0].trim();
}

/** A library article in the same shape fetchLawText returns (heading, text, history). */
function libraryText(a, citation) {
  const cc = citation.match(/^C\.C\. art\. (.+)$/);
  const rs = citation.match(/^R\.S\. (\d+):(.+)$/);
  const head = cc ? `Art. ${cc[1]}. ${a.heading || ''}` : rs ? `RS ${rs[1]}:${rs[2]}\n§${rs[2]}. ${a.heading || ''}` : a.heading || '';
  return [head, a.body, a.history].filter(Boolean).join('\n').trim();
}

async function loadSources() {
  const { data, error } = await supabase.from('law_sources').select('*');
  if (error) throw err(`Law sources unavailable: ${error.message}`, 500);
  return new Map((data || []).map((r) => [r.citation, r]));
}

/** Fetch one law (finding its page first if needed) and store what changed. */
async function refreshSource(citation, row) {
  const update = { citation, updated_at: now() };
  try {
    // The law library (lawLibrary.js) is read first: it already holds the
    // government text, checked and current, so no page fetch or AI search is needed.
    let text = null;
    try {
      const [art] = await lawLibrary.getArticles([citation]);
      if (art && Date.now() - new Date(art.fetched_at).getTime() < 3 * 24 * 3600 * 1000) {
        text = libraryText(art, citation);
        if (!row?.url_set_by) update.url = art.source_url;
      }
    } catch {
      text = null;
    }
    if (!text) {
      let url = row?.url;
      if (!url) {
        url = await ai.findLawUrl(citation);
        if (!url) throw err('No legis.la.gov page found.', 404);
        update.url = url;
      }
      text = await fetchLawText(url, citation);
    }
    const hash = sha256(text.replace(/\s+/g, ' ').toLowerCase());
    Object.assign(update, { status: 'ok', error: null, fetched_at: update.updated_at });
    if (row?.text_hash && row.text_hash !== hash) {
      Object.assign(update, { previous_text: row.text, changed_at: update.updated_at });
    }
    Object.assign(update, { text, text_hash: hash });
  } catch (e) {
    Object.assign(update, { status: e.status === 404 ? 'not_found' : 'unreachable', error: e.message });
    // A page that turned out to be the wrong law is forgotten, so it is looked up again.
    if (e.status === 404 && !row?.url_set_by) update.url = null;
  }
  const { error } = await supabase.from('law_sources').upsert(update);
  if (error) console.error(`law_sources ${citation}:`, error.message);
  return { ...(row || {}), ...update };
}

// ─── Reviews ──────────────────────────────────────────────────────────────────

const liveBuffer = (name) => templates.getFile(name, 'live');

/** What a review covers: the live file and the text of each law it relies on. */
function signatureOf(buffer, citations, sources) {
  const laws = citations.map((c) => `${c}=${sources.get(c)?.text_hash || ''}`).sort();
  return sha256(`${sha256(buffer)}|${laws.join('|')}`);
}

/** Validate one AI proposal against the paragraphs; returns a row or a reason it was left out. */
function proposalRow(name, byIndex, f, base) {
  const kind = KINDS.includes(f.kind) ? f.kind : 'replace';
  const p = byIndex.get(f.paragraph);
  if (!p) return { dropped: 'unknown paragraph' };
  const text = (f.proposedText || '').trim();
  let fields = { needsQuestion: [] };
  if (kind === 'replace') {
    if (!text || text === p.text.trim()) return { dropped: 'no change' };
    fields = fieldCheck(name, p.text, text);
  }
  if (kind === 'insert_after') {
    if (!text) return { dropped: 'empty insert' };
    fields = fieldCheck(name, '', text);
  }
  if (fields.dropped) return fields;
  if (kind === 'delete' && /\{\[/.test(p.text)) return { dropped: 'delete with merge fields' };
  return {
    row: {
      template_name: name,
      paragraph_index: p.index,
      kind,
      original_text: p.text,
      proposed_text: kind === 'delete' ? '' : text,
      citations: f.citations || [],
      reason: f.reason,
      attorney_review: !!f.attorneyReview,
      ...(fields.needsQuestion.length ? { needs_question: fields.needsQuestion } : {}),
      ...base,
    },
  };
}

/** The `{[...]}` fields in a passage, in order. */
const fieldsOf = (text) => (text.match(/\{\[[\s\S]*?\]\}/g) || []).map((f) => f.replace(/\s+/g, ''));

function sameFields(a, b) {
  const fa = fieldsOf(a);
  const fb = fieldsOf(b);
  return fa.length === fb.length && fa.every((f, i) => f === fb[i]);
}

const STRUCTURAL = /^\{\[(if|else|elseif|endif|end|list|endlist)\b/i;

/**
 * The merge fields a proposal may use. Every field the paragraph has must stay,
 * in order; new ones may be added, but only plain ones (no if/list sections,
 * which could unbalance the template). A new field that no interview question
 * or rule fills is kept, flagged as needing a new question: it can't be
 * accepted until the interview asks for it.
 */
function fieldCheck(name, original, proposed) {
  const before = fieldsOf(original);
  const added = [];
  let i = 0;
  for (const raw of proposed.match(/\{\[[\s\S]*?\]\}/g) || []) {
    if (i < before.length && raw.replace(/\s+/g, '') === before[i]) i++;
    else added.push(raw.replace(/\s+/g, ' ').replace(/^\{\[\s*/, '{['));
  }
  if (i < before.length) return { dropped: 'changed merge fields' };
  if (added.some((f) => STRUCTURAL.test(f))) return { dropped: 'added if/list sections' };
  if (!added.length) return { needsQuestion: [] };
  const names = templates.namesIn(added.join(' '));
  return { needsQuestion: interview.blankNames(templateOrThrow(name).plans, names) };
}

/** The interview's fields, for the AI: what a new {[field]} may name. */
function fieldGuide(name) {
  const t = templateOrThrow(name);
  return interview.fillablePaths(t.plans).map((f) => `${f.path} — ${f.question}`);
}

/**
 * Save edits, merging into an existing open edit of the same kind on the same
 * paragraph (which then becomes a human edit if a person asked for it).
 */
async function saveEdits(name, rows, { by, human }) {
  if (!rows.length) return [];
  const { data: existing } = await supabase
    .from('template_law_edits')
    .select('*')
    .eq('template_name', name)
    .in('status', OPEN_STATES);
  const saved = [];
  for (const r of rows) {
    const same = (existing || []).find((e) => e.paragraph_index === r.paragraph_index && e.kind === r.kind);
    const turn = { role: 'assistant', text: r.reason || '', at: now(), by: human ? 'AI' : LAW_CHECK };
    if (same) {
      const { data, error } = await supabase
        .from('template_law_edits')
        .update({
          proposed_text: r.proposed_text,
          origin: human ? 'human' : same.origin,
          citations: [...new Set([...(same.citations || []), ...(r.citations || [])])],
          reason: r.reason || same.reason,
          attorney_review: r.attorney_review || same.attorney_review,
          ...(r.needs_question || same.needs_question?.length ? { needs_question: r.needs_question || [] } : {}),
          history: [...(same.history || []), ...(r.prompt ? [{ role: 'user', text: r.prompt, at: now(), by }] : []), turn],
          status: 'open',
          decided_by: null,
          decided_at: null,
          updated_at: now(),
        })
        .eq('id', same.id)
        .select()
        .single();
      if (error) throw err(`Could not save: ${error.message}`, 500);
      saved.push(data);
    } else {
      const { prompt, ...row } = r;
      const { data, error } = await supabase
        .from('template_law_edits')
        .insert({
          ...row,
          origin: human ? 'human' : 'ai',
          raised_by_ai: !human,
          history: [...(prompt ? [{ role: 'user', text: prompt, at: now(), by }] : []), turn],
          created_by: human ? by : LAW_CHECK,
        })
        .select()
        .single();
      if (error) throw err(`Could not save: ${error.message}`, 500);
      saved.push(data);
    }
  }
  return saved;
}

/**
 * Laws as the AI reads them: each law's library header (where it sits, last
 * amendment, defined terms it uses, what its cross-references cover) before its
 * text. Fingerprints are taken from the text alone, so adding headers never
 * starts a review by itself.
 */
async function withHeaders(laws) {
  if (!laws.length) return laws;
  let arts = [];
  try {
    arts = await lawLibrary.getArticles(laws.map((l) => l.citation));
  } catch {
    return laws;
  }
  const byCite = new Map(arts.map((a) => [a.citation, a]));
  return laws.map((l) => {
    const a = byCite.get(l.citation);
    return a?.header ? { ...l, text: `${a.header}\n\n${l.text}` } : l;
  });
}

/**
 * The laws linked to a template's text by the template index that aren't on its
 * hand-made list, as { citation, text } from the law library (current text only).
 */
async function linkedLawTexts(name, exclude, { paragraph = null, limit = 6 } = {}) {
  try {
    const cites =
      paragraph === null
        ? (await templateIndex.linkedLaws(name, limit + exclude.length)).map((l) => l.citation)
        : await templateIndex.paragraphLaws(name, paragraph);
    const extra = cites.filter((c) => !exclude.includes(c)).slice(0, limit);
    if (!extra.length) return [];
    const arts = await lawLibrary.getArticles(extra);
    return arts.filter((a) => a.status === 'current').map((a) => ({ citation: a.citation, text: libraryText(a, a.citation), linked: true }));
  } catch {
    return [];
  }
}

/** Most review rounds spent fetching laws for the same claims before they are left to an attorney. */
const MAX_LAW_ROUNDS = 2;

/**
 * The AI's requests for laws it wasn't given, kept only when tied to a claim, in a
 * citation form the library understands, not already provided, and at most 3 per
 * claim — so a review can't wander off chasing laws its claims don't need.
 */
function lawRequests(raw, provided) {
  const out = [];
  const perClaim = new Map();
  for (const r of raw || []) {
    const claim = String(r?.claim || '').trim();
    const [citation] = lawLibrary.citationsIn(String(r?.citation || ''));
    if (!claim || !citation || provided.includes(citation)) continue;
    const n = perClaim.get(claim) || 0;
    if (n >= 3 || out.some((o) => o.citation === citation && o.claim === claim)) continue;
    perClaim.set(claim, n + 1);
    out.push({ citation, claim, paragraph: Number.isInteger(r.paragraph) ? r.paragraph : -1 });
  }
  return out;
}

/** "I need C.C.P. art. 2883 (for: ...)" lines for chat replies. */
function missingNote(requests) {
  if (!requests.length) return '';
  return `\n\nTo settle this I need law I wasn't given: ${requests.map((r) => `${r.citation} (for: ${r.claim})`).join('; ')}. It is being fetched from legis.la.gov into the law library; ask again after the next library run.`;
}

/** Save a review row; before migration 017 the missing/rounds/unresolved columns don't exist. */
async function saveReview(row) {
  let { error } = await supabase.from('template_law_reviews').upsert(row);
  if (error && /missing|rounds|unresolved/.test(error.message || '')) {
    const { missing, rounds, unresolved, ...rest } = row;
    ({ error } = await supabase.from('template_law_reviews').upsert(rest));
  }
  if (error) throw error;
}

async function reviewTemplate(name, citations, sources) {
  const buffer = await liveBuffer(name);
  const paragraphs = docx.paragraphsOf(buffer).filter((p) => p.text.trim());
  const byIndex = new Map(paragraphs.map((p) => [p.index, p]));
  const last = (await supabase.from('template_law_reviews').select('*').eq('template_name', name).maybeSingle()).data;
  const since = last?.reviewed_at ? new Date(last.reviewed_at) : null;

  const listed = citations.map((c) => {
    const s = sources.get(c);
    const changed = !!(s.changed_at && since && new Date(s.changed_at) > since);
    return { citation: c, text: s.text, changed, previousText: changed ? s.previous_text : null };
  });
  // Plus the laws the template's own words are linked to (template index), with
  // the ones changed since the last review marked.
  const linked = await linkedLawTexts(name, citations);
  if (linked.length) {
    const { data: arts } = await supabase.from('law_articles').select('citation, changed_at, previous_body').in('citation', linked.map((l) => l.citation));
    const meta = new Map((arts || []).map((a) => [a.citation, a]));
    for (const l of linked) {
      const a = meta.get(l.citation);
      l.changed = !!(a?.changed_at && since && new Date(a.changed_at) > since);
      l.previousText = l.changed ? a.previous_body : null;
    }
  }
  // Laws the previous round asked for, now in the library.
  const asked = Array.isArray(last?.missing) ? last.missing : [];
  const have = new Set([...citations, ...linked.map((l) => l.citation)]);
  const askedCites = [...new Set(asked.map((m) => m.citation))].filter((c) => !have.has(c));
  let requested = [];
  if (askedCites.length) {
    const arts = await lawLibrary.getArticles(askedCites).catch(() => []);
    requested = arts.map((a) => ({ citation: a.citation, text: libraryText(a, a.citation), requested: true }));
  }
  const laws = await withHeaders([...listed, ...linked, ...requested]);
  const allowed = laws.map((l) => l.citation);

  // After laws arrive for an earlier round, every open law-check change is re-checked.
  let earlier = [];
  if (asked.length) {
    const { data: open } = await supabase.from('template_law_edits').select('*').eq('template_name', name).eq('origin', 'ai').eq('status', 'open');
    earlier = (open || []).map((e) => ({ id: e.id, paragraph: e.paragraph_index, kind: e.kind, text: e.proposed_text, reason: e.reason, history: e.history }));
  }

  const findings = await ai.reviewTemplate({ title: templateOrThrow(name).title || name, paragraphs, laws, fields: fieldGuide(name), earlier });
  const rows = [];
  const dropped = [];
  for (const f of findings) {
    const reason = f.claim && !String(f.reason || '').startsWith('Claim:') ? `Claim: ${f.claim}\n${f.reason || ''}` : f.reason;
    const r = proposalRow(name, byIndex, { ...f, reason, citations: (f.citations || []).filter((c) => allowed.includes(c)) }, {});
    if (r.row) rows.push(r.row);
    else if (r.dropped !== 'no change') dropped.push(r.dropped);
  }

  // Earlier open law-check proposals are superseded by this review — except ones the
  // re-check confirmed and no new finding replaces, which stay open with a note.
  const verdicts = new Map((findings.verdicts || []).map((v) => [v.paragraph, v]));
  const keep = [];
  for (const e of earlier) {
    const v = verdicts.get(e.paragraph);
    const replaced = rows.some((r) => r.paragraph_index === e.paragraph);
    const note = v ? { role: 'assistant', text: `Re-checked against the law now available: ${v.verdict}. ${v.reason}`, at: now(), by: LAW_CHECK } : null;
    if (v?.verdict === 'confirmed' && !replaced) {
      keep.push(e.id);
      await supabase.from('template_law_edits').update({ history: [...(e.history || []), note], updated_at: now() }).eq('id', e.id);
    } else if (note) {
      await supabase.from('template_law_edits').update({ history: [...(e.history || []), note] }).eq('id', e.id);
    }
  }
  let stale = supabase.from('template_law_edits').update({ status: 'stale', updated_at: now() }).eq('template_name', name).eq('origin', 'ai').eq('status', 'open');
  if (keep.length) stale = stale.not('id', 'in', `(${keep.join(',')})`);
  await stale;
  await saveEdits(name, rows, { by: LAW_CHECK, human: false });
  const wantLaws = lawRequests(findings.missingLaws, allowed);
  const round = wantLaws.length ? (asked.length ? (last?.rounds || 0) + 1 : 1) : 0;
  const giveUp = round > MAX_LAW_ROUNDS;
  if (wantLaws.length && !giveUp) await lawLibrary.request(wantLaws.map((w) => w.citation), `ai:${name}`).catch(() => []);
  await saveReview({
    template_name: name,
    signature: signatureOf(buffer, citations, sources),
    reviewed_at: now(),
    finding_count: rows.length,
    error: dropped.length ? `Left out ${dropped.length} proposal(s): ${[...new Set(dropped)].join(', ')}.` : null,
    missing: giveUp ? [] : wantLaws,
    rounds: giveUp ? 0 : round,
    unresolved: giveUp ? wantLaws : [],
  });
  return rows.length;
}

/**
 * The daily job: refresh every watched law, then review templates whose live
 * file or laws changed since their last review, until the time budget runs out.
 * Whatever is left is picked up by the next run.
 */
async function runDailyCheck({ budgetMs = 240000, only = null } = {}) {
  requireStore();
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const summary = { laws: { ok: 0, changed: 0, failed: [] }, reviewed: [], skipped: [], findings: 0, unfinished: [] };

  const watch = await watchMap();
  const names = [...watch.keys()].filter((n) => (!only || n === only) && templates.getLibrary().byName.has(n));
  const citations = [...new Set(names.flatMap((n) => watch.get(n)))];

  const sources = await loadSources();
  for (const citation of citations) {
    const before = sources.get(citation);
    const after = await refreshSource(citation, before);
    sources.set(citation, after);
    if (after.status === 'ok') {
      summary.laws.ok += 1;
      if (after.changed_at && after.changed_at !== before?.changed_at) summary.laws.changed += 1;
    } else {
      summary.laws.failed.push(`${citation}: ${after.error}`);
    }
  }

  const { data: reviews } = await supabase.from('template_law_reviews').select('template_name, signature');
  const lastSignature = new Map((reviews || []).map((r) => [r.template_name, r.signature]));

  for (const name of names) {
    const cites = watch.get(name);
    if (cites.some((c) => sources.get(c)?.status !== 'ok' || !sources.get(c)?.text)) {
      summary.skipped.push(name); // never review against a partial picture of the law
      continue;
    }
    const buffer = await liveBuffer(name);
    if (lastSignature.get(name) === signatureOf(buffer, cites, sources)) continue;
    if (left() < 90000) {
      summary.unfinished.push(name);
      continue;
    }
    try {
      summary.findings += await reviewTemplate(name, cites, sources);
      summary.reviewed.push(name);
    } catch (e) {
      console.error(`Law review of ${name} failed:`, e.message);
      await supabase.from('template_law_reviews').upsert({
        template_name: name,
        signature: 'failed',
        reviewed_at: now(),
        finding_count: 0,
        error: e.message,
      });
    }
  }
  // Templates whose text is linked to a law that changed since their last review
  // (template index), even when that law isn't on their hand-made list.
  try {
    const { data: changes } = await supabase
      .from('law_changes')
      .select('citation, detected_at')
      .neq('kind', 'new')
      .gt('detected_at', new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString());
    const changed = [...new Set((changes || []).map((c) => c.citation))];
    const touched = (await templateIndex.templatesLinkedTo(changed)).filter((n) => templates.getLibrary().byName.has(n) && (!only || n === only));
    const { data: reviewed } = await supabase.from('template_law_reviews').select('template_name, reviewed_at').in('template_name', touched.length ? touched : ['']);
    const lastAt = new Map((reviewed || []).map((r) => [r.template_name, r.reviewed_at]));
    for (const name of touched) {
      if (summary.reviewed.includes(name)) continue;
      const newest = (changes || []).filter((c) => c.citation && changed.includes(c.citation)).map((c) => c.detected_at).sort().pop();
      if (lastAt.get(name) && newest && new Date(lastAt.get(name)) > new Date(newest)) continue;
      if (left() < 90000) {
        summary.unfinished.push(name);
        continue;
      }
      const cites = (watch.get(name) || []).filter((c) => sources.get(c)?.status === 'ok' && sources.get(c)?.text);
      try {
        summary.findings += await reviewTemplate(name, cites, sources);
        summary.reviewed.push(name);
      } catch (e) {
        console.error(`Law review of ${name} (linked law changed) failed:`, e.message);
      }
    }
  } catch (e) {
    console.error('Linked-law check failed:', e.message);
  }

  // Reviews that asked for laws: run again once at least one has arrived.
  try {
    const { data: waiting } = await supabase.from('template_law_reviews').select('template_name, missing').neq('missing', '[]');
    for (const r of waiting || []) {
      const name = r.template_name;
      if (summary.reviewed.includes(name) || (only && name !== only) || !templates.getLibrary().byName.has(name)) continue;
      const cites = [...new Set((r.missing || []).map((m) => m.citation))];
      const still = await lawLibrary.missingOf(cites);
      if (still.length === cites.length) continue; // nothing new yet
      if (left() < 90000) {
        summary.unfinished.push(name);
        continue;
      }
      const listed = (watch.get(name) || []).filter((c) => sources.get(c)?.status === 'ok' && sources.get(c)?.text);
      try {
        summary.findings += await reviewTemplate(name, listed, sources);
        summary.reviewed.push(name);
      } catch (e) {
        console.error(`Law review of ${name} (laws arrived) failed:`, e.message);
      }
    }
  } catch (e) {
    // Before migration 017 there is no missing column.
    if (!/missing/.test(e.message || '')) console.error('Missing-law recheck failed:', e.message);
  }
  return summary;
}

/**
 * How complete the law behind a template's review is: laws its last review asked
 * for and is waiting on, claims left unproven after the last round, and laws its
 * laws refer to that aren't in the library yet.
 */
async function lawCoverage(name) {
  const review = (await supabase.from('template_law_reviews').select('*').eq('template_name', name).maybeSingle()).data || {};
  const cites = [...new Set([...(await lawsOf(name)), ...(await templateIndex.linkedLaws(name, 8).catch(() => [])).map((l) => l.citation)])];
  let refsMissing = [];
  if (cites.length) {
    const { data } = await supabase.from('law_articles').select('cross_refs').in('citation', cites);
    const refs = [...new Set((data || []).flatMap((a) => a.cross_refs || []))];
    refsMissing = (await lawLibrary.missingOf(refs)).slice(0, 12);
  }
  const asked = Array.isArray(review.missing) ? review.missing : [];
  const stillMissing = new Set(await lawLibrary.missingOf([...new Set(asked.map((m) => m.citation))]));
  return {
    waiting: asked.filter((m) => stillMissing.has(m.citation)),
    unresolved: Array.isArray(review.unresolved) ? review.unresolved : [],
    refsMissing,
    complete: !asked.length && !(review.unresolved || []).length && !refsMissing.length,
  };
}

// ─── The editor's view ────────────────────────────────────────────────────────

/**
 * Edits whose paragraph moved (an approved version added or removed paragraphs
 * above it) are re-anchored to the paragraph that now has their text, when
 * exactly one does; the rest are marked stale.
 */
async function reconcileEdits(name, paragraphs) {
  const { data: edits, error } = await supabase
    .from('template_law_edits')
    .select('*')
    .eq('template_name', name)
    .in('status', OPEN_STATES)
    .order('paragraph_index');
  if (error) throw err(`Edits unavailable: ${error.message}`, 500);
  const live = [];
  for (const e of edits || []) {
    if (paragraphs[e.paragraph_index]?.text === e.original_text) {
      live.push(e);
      continue;
    }
    const matches = paragraphs.filter((p) => p.text === e.original_text);
    if (matches.length === 1) {
      await supabase.from('template_law_edits').update({ paragraph_index: matches[0].index, updated_at: now() }).eq('id', e.id);
      live.push({ ...e, paragraph_index: matches[0].index });
    } else {
      await supabase.from('template_law_edits').update({ status: 'stale', updated_at: now() }).eq('id', e.id);
    }
  }
  return live;
}

/** Everything the editor shows for a template. */
async function editorView(name) {
  requireStore();
  const t = templateOrThrow(name);
  const buffer = await liveBuffer(name);
  const blocks = docx.readDocument(buffer);
  const paragraphs = docx.paragraphsOf(buffer);
  const edits = await reconcileEdits(name, paragraphs);
  const citations = await lawsOf(name);
  const sources = citations.length
    ? (await supabase.from('law_sources').select('citation, url, status, error, fetched_at, changed_at').in('citation', citations)).data || []
    : [];
  const review = (await supabase.from('template_law_reviews').select('*').eq('template_name', name).maybeSingle()).data;
  const chat = (await supabase.from('template_chats').select('messages').eq('template_name', name).maybeSingle()).data?.messages || [];
  const versions = await templates.listVersions(name);
  const live = versions.find((v) => v.status === 'released');
  return {
    name,
    title: t.title || name,
    interview: interview.classifyNames(t.plans, templates.fieldNames(buffer)),
    lawLinks: await templateIndex.lawLinks(name).catch(() => ({})),
    lawCoverage: await lawCoverage(name).catch(() => null),
    plans: t.plans || [],
    live: live ? { version: live.version, releasedAt: live.released_at } : null,
    versions: versions.map((v) => ({ version: v.version, status: v.status, note: v.note, created_at: v.created_at })),
    blocks,
    edits,
    citations: citations.map((c) => ({ citation: c, ...(sources.find((s) => s.citation === c) || { status: 'pending' }) })),
    review,
    chat,
  };
}

// ─── Making changes ───────────────────────────────────────────────────────────

async function lawTexts(name, { paragraph = null } = {}) {
  const citations = await lawsOf(name);
  let listed = [];
  if (citations.length) {
    const { data } = await supabase.from('law_sources').select('citation, text').in('citation', citations).eq('status', 'ok');
    listed = (data || []).filter((l) => l.text);
  }
  const linked = await linkedLawTexts(name, citations, { paragraph, limit: paragraph === null ? 4 : 3 });
  return withHeaders([...listed, ...linked]);
}

async function getEdit(id) {
  const { data, error } = await supabase.from('template_law_edits').select('*').eq('id', id).maybeSingle();
  if (error || !data) throw err('Not found', 404);
  return data;
}

/** A person's prompt on one existing edit: rework its wording (the edit turns yellow). */
async function promptEdit({ editId, instruction, by }) {
  requireStore();
  const text = String(instruction || '').trim().slice(0, 2000);
  if (!text) throw err('Say what you want changed.', 400);
  const edit = await getEdit(editId);
  if (!OPEN_STATES.includes(edit.status)) throw err('That change is closed.', 409);
  if (edit.kind === 'delete') throw err('That change deletes the paragraph; reject it, or ask in the chat for different wording instead.', 400);
  const paragraphs = docx.paragraphsOf(await liveBuffer(edit.template_name));
  if (paragraphs[edit.paragraph_index]?.text !== edit.original_text) throw err('That paragraph changed since this was proposed.', 409);

  const result = await ai.revisePassage({
    originalText: edit.kind === 'replace' ? edit.original_text : '',
    currentProposal: edit.proposed_text,
    instruction: text,
    history: (edit.history || []).map((h) => ({ role: h.role, text: h.text })),
    laws: await lawTexts(edit.template_name, { paragraph: edit.paragraph_index }),
    fields: fieldGuide(edit.template_name),
  });
  const reviseWants = lawRequests(result.missingLaws, []);
  if (reviseWants.length) await lawLibrary.request(reviseWants.map((w) => w.citation), `ai:${edit.template_name}`).catch(() => []);
  const fields = fieldCheck(edit.template_name, edit.kind === 'replace' ? edit.original_text : '', result.proposedText);
  if (fields.dropped) {
    throw err(
      fields.dropped === 'added if/list sections'
        ? 'The AI added an if/list section, so its wording was not used. Try asking again.'
        : 'The AI changed the merge fields in that paragraph, so its wording was not used. Try asking again.',
      422
    );
  }
  const [saved] = await saveEdits(
    edit.template_name,
    [{ paragraph_index: edit.paragraph_index, kind: edit.kind, original_text: edit.original_text, proposed_text: result.proposedText, reason: result.note + missingNote(reviseWants), attorney_review: !!result.attorneyReview, citations: [], needs_question: fields.needsQuestion, prompt: text }],
    { by, human: true }
  );
  return saved;
}

/**
 * The editor chat. The message goes to the AI with the whole template, its laws,
 * the changes already proposed and the conversation so far; edits it proposes
 * are saved as yellow (human) edits.
 */
async function chat({ name, message, focus, by }) {
  requireStore();
  const t = templateOrThrow(name);
  const text = String(message || '').trim().slice(0, 4000);
  if (!text) throw err('Type a message.', 400);
  const buffer = await liveBuffer(name);
  const paragraphs = docx.paragraphsOf(buffer);
  const nonEmpty = paragraphs.filter((p) => p.text.trim());
  const byIndex = new Map(nonEmpty.map((p) => [p.index, p]));
  const pending = await reconcileEdits(name, paragraphs);
  const thread = (await supabase.from('template_chats').select('messages').eq('template_name', name).maybeSingle()).data?.messages || [];

  const result = await ai.chatTemplate({
    title: t.title || name,
    paragraphs: nonEmpty,
    laws: await lawTexts(name, { paragraph: Number.isInteger(focus) ? focus : null }),
    history: thread.map((m) => ({ role: m.role, text: m.text })),
    pending: pending.map((e) => ({ paragraph: e.paragraph_index, kind: e.kind, text: e.proposed_text, origin: e.origin, status: e.status })),
    focus: Number.isInteger(focus) ? focus : null,
    message: text,
    fields: fieldGuide(name),
  });

  const rows = [];
  const dropped = [];
  for (const f of result.edits || []) {
    const r = proposalRow(name, byIndex, f, {});
    if (r.row) rows.push({ ...r.row, prompt: text });
    else if (r.dropped !== 'no change') dropped.push(r.dropped);
  }
  const saved = await saveEdits(name, rows, { by, human: true });
  const base = dropped.length
    ? `${result.reply}\n\n(${dropped.length} suggestion(s) were left out: ${[...new Set(dropped)].join(', ')}.)`
    : result.reply;
  const chatWants = lawRequests(result.missingLaws, []);
  if (chatWants.length) await lawLibrary.request(chatWants.map((w) => w.citation), `ai:${name}`).catch(() => []);
  const reply = base + missingNote(chatWants);
  const messages = [
    ...thread,
    { role: 'user', text, at: now(), by },
    { role: 'assistant', text: reply, at: now(), by: 'AI', editIds: saved.map((e) => e.id) },
  ].slice(-200);
  await supabase.from('template_chats').upsert({ template_name: name, messages, updated_at: now() });
  return { reply, edits: saved };
}

async function decideEdit(id, decision, by) {
  requireStore();
  if (!['accepted', 'rejected', 'open'].includes(decision)) throw err('Unknown decision.', 400);
  const edit = await getEdit(id);
  if (!OPEN_STATES.includes(edit.status)) throw err('That change is closed.', 409);
  if (decision === 'accepted' && edit.needs_question?.length) {
    throw err(`This change uses ${edit.needs_question.join(', ')}, which no interview question fills yet, so it would print blank. Add the question to the interview first, or ask the AI to reword it without that.`, 409);
  }
  const { data, error } = await supabase
    .from('template_law_edits')
    .update({
      status: decision,
      decided_by: decision === 'open' ? null : by,
      decided_at: decision === 'open' ? null : now(),
      updated_at: now(),
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw err(`Could not save: ${error.message}`, 500);
  return data;
}

async function clearChat(name) {
  requireStore();
  templateOrThrow(name);
  await supabase.from('template_chats').upsert({ template_name: name, messages: [], updated_at: now() });
}

/**
 * Approve: write the accepted edits into a new version, run the template
 * manager's check, and make it live. Approvers only.
 */
async function approveTemplate(name, by) {
  requireStore();
  requireApprover(by);
  templateOrThrow(name);
  const paragraphs = docx.paragraphsOf(await liveBuffer(name));
  const accepted = (await reconcileEdits(name, paragraphs)).filter((e) => e.status === 'accepted');
  if (!accepted.length) throw err('Accept at least one change first.', 400);
  const blank = accepted.filter((e) => e.needs_question?.length);
  if (blank.length) throw err(`${blank.length} accepted change(s) use fields no interview question fills yet. Undo them first.`, 409);

  const buffer = docx.applyEdits(await liveBuffer(name), accepted);
  const cites = [...new Set(accepted.flatMap((e) => e.citations || []))];
  const fromCheck = accepted.filter((e) => e.raised_by_ai).length;
  const note = [
    `Approved ${accepted.length} change(s) in the editor`,
    fromCheck ? `${fromCheck} from the law check` : null,
    cites.length ? `(${cites.join(', ')})` : null,
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 500);

  const result = await templates.uploadVersion(name, buffer, { note, by });
  if (!result.stored || result.report?.ok === false) {
    return { released: false, version: result.version || null, report: result.report };
  }
  await templates.releaseVersion(name, result.version, by);
  await supabase
    .from('template_law_edits')
    .update({ status: 'applied', applied_version: result.version, updated_at: now() })
    .in('id', accepted.map((e) => e.id));
  return { released: true, version: result.version, report: result.report };
}

/** The live template with open and accepted changes as Word tracked changes and comments. */
async function redlineFile(name, { include = 'pending' } = {}) {
  requireStore();
  templateOrThrow(name);
  const buffer = await liveBuffer(name);
  const edits = (await reconcileEdits(name, docx.paragraphsOf(buffer))).filter((e) =>
    include === 'accepted' ? e.status === 'accepted' : e.status !== 'rejected'
  );
  if (!edits.length) throw err('There are no changes to show.', 400);
  return docx.redline(buffer, edits, {
    author: (e) => (e.origin === 'ai' ? LAW_CHECK : (e.history || []).filter((h) => h.role === 'user').pop()?.by || e.created_by || 'GeauxPlans staff'),
    comment: (e) =>
      [
        e.origin === 'ai' ? 'Raised by the daily Louisiana law check.' : e.raised_by_ai ? 'Raised by the law check, reworded on request.' : 'Requested in the template editor.',
        e.reason ? `Why: ${e.reason}` : null,
        e.citations?.length ? `Law: ${e.citations.join(', ')}` : null,
        e.attorney_review ? 'Needs attorney review.' : null,
        `Status: ${e.status}.`,
      ]
        .filter(Boolean)
        .join('\n'),
  });
}

// ─── Versions ─────────────────────────────────────────────────────────────────

/** Paragraph differences between two versions ("built-in", "live" or a number). */
async function compareVersions(name, a, b) {
  requireStore();
  templateOrThrow(name);
  const [fa, fb] = await Promise.all([templates.getFile(name, String(a)), templates.getFile(name, String(b))]);
  return docx.compareDocuments(fa, fb);
}

// ─── Law lists ────────────────────────────────────────────────────────────────

async function addLaw(name, input, by) {
  requireStore();
  requireApprover(by);
  templateOrThrow(name);
  const citation = normaliseCitation(input);
  if (!citation) throw err('Write it like "C.C. art. 1577" or "R.S. 40:1151.2".', 400);
  const { error } = await supabase.from('template_law_watch').upsert({ template_name: name, citation, added_by: by });
  if (error) throw err(`Could not save: ${error.message}`, 500);
  const sources = await loadSources();
  if (!sources.get(citation)?.text) await refreshSource(citation, sources.get(citation));
  return citation;
}

async function removeLaw(name, citation, by) {
  requireStore();
  requireApprover(by);
  const { error } = await supabase.from('template_law_watch').delete().eq('template_name', name).eq('citation', citation);
  if (error) throw err(`Could not save: ${error.message}`, 500);
}

/** Point a citation at a specific legis.la.gov page (when the automatic search picks the wrong one). */
async function setLawUrl(citation, url, by) {
  requireStore();
  requireApprover(by);
  if (!/^https:\/\/(www\.)?legis\.la\.gov\/legis\/Law(Print)?\.aspx\?(.*&)?d=\d+/i.test(url || '')) {
    throw err('Paste a legis.la.gov law page link (it contains "Law.aspx?d=").', 400);
  }
  const sources = await loadSources();
  const row = { ...(sources.get(citation) || {}), url };
  await supabase.from('law_sources').upsert({ citation, url, url_set_by: by, updated_at: now() });
  return refreshSource(citation, { ...row, url_set_by: by });
}

async function listSources() {
  requireStore();
  const watch = await watchMap();
  const rows = await loadSources();
  const citations = [...new Set([...watch.values()].flat())].sort();
  return citations.map((c) => {
    const r = rows.get(c);
    return {
      citation: c,
      url: r?.url || null,
      status: r?.status || 'pending',
      error: r?.error || null,
      fetchedAt: r?.fetched_at || null,
      changedAt: r?.changed_at || null,
      templates: [...watch.keys()].filter((t) => watch.get(t).includes(c)),
    };
  });
}

/** Per template: is it watched, and how many changes are waiting. For the template list. */
async function listSummary() {
  if (!supabase) return {};
  const [watch, edits] = await Promise.all([
    supabase.from('template_law_watch').select('template_name'),
    supabase.from('template_law_edits').select('template_name, origin, status').in('status', ['open', 'accepted']),
  ]);
  const out = {};
  for (const w of watch.data || []) out[w.template_name] ||= { watched: true, ai: 0, human: 0, accepted: 0 };
  for (const e of edits.data || []) {
    const c = (out[e.template_name] ||= { watched: false, ai: 0, human: 0, accepted: 0 });
    if (e.status === 'accepted') c.accepted += 1;
    else c[e.origin] += 1;
  }
  return out;
}

module.exports = {
  isApprover,
  runDailyCheck,
  editorView,
  promptEdit,
  chat,
  clearChat,
  decideEdit,
  approveTemplate,
  redlineFile,
  compareVersions,
  addLaw,
  removeLaw,
  setLawUrl,
  listSources,
  listSummary,
  // for tests
  _internal: { normaliseCitation, headingPattern, pageText, sameFields, proposalRow, fieldCheck, lawRequests, missingNote },
};
