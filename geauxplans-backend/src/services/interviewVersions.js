/**
 * Interview Designer store (supabase-migrations/014_interview_versions.sql).
 *
 * A version holds the whole client interview — interview.json plus every page's
 * question list — as staff edited it in the designer. Saves are drafts; one
 * version at most is live, and the client interview loads it in place of the
 * lists shipped with the app. With nothing live, clients get the built-in lists.
 */

const { supabase } = require('../config/supabase');

const TABLE = 'interview_versions';
const LIVE_TTL_MS = 60 * 1000;
let liveCache = null; // { at, value }

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function need() {
  if (!supabase) throw httpError(503, 'The interview store is not configured.');
}

/** Basic shape check so a broken save can never reach clients. */
function checkContent(content) {
  const problems = [];
  if (!content || typeof content !== 'object') return ['The interview is empty.'];
  const { interview, pages } = content;
  if (!interview || typeof interview.plans !== 'object') problems.push('interview.plans is missing.');
  if (!pages || typeof pages !== 'object') problems.push('pages is missing.');
  if (problems.length) return problems;
  for (const [formType, plan] of Object.entries(interview.plans)) {
    if (!Array.isArray(plan.pages)) {
      problems.push(`Plan ${formType} has no page list.`);
      continue;
    }
    for (const page of plan.pages) if (!pages[page]) problems.push(`Plan ${formType} shows page "${page}", which has no question list.`);
  }
  for (const [key, page] of Object.entries(pages)) {
    if (!page || page.page !== key) problems.push(`Page "${key}" is named "${page?.page}" inside.`);
    if (!Array.isArray(page?.blocks)) problems.push(`Page "${key}" has no blocks.`);
  }
  return problems;
}

const summary = (row) => ({
  id: row.id,
  version: row.version,
  note: row.note,
  status: row.status,
  created_by: row.created_by,
  released_by: row.released_by,
  released_at: row.released_at,
  created_at: row.created_at,
});

async function listVersions() {
  need();
  const { data, error } = await supabase
    .from(TABLE)
    .select('id, version, note, status, created_by, released_by, released_at, created_at')
    .order('version', { ascending: false });
  if (error) throw error;
  return data.map(summary);
}

async function getVersion(id) {
  need();
  const { data, error } = await supabase.from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw httpError(404, 'No such version.');
  return { ...summary(data), content: data.content };
}

async function saveDraft(content, note, email) {
  need();
  const problems = checkContent(content);
  if (problems.length) throw httpError(422, problems.join(' '));
  const { data: last, error: e1 } = await supabase.from(TABLE).select('version').order('version', { ascending: false }).limit(1);
  if (e1) throw e1;
  const version = (last?.[0]?.version || 0) + 1;
  const { data, error } = await supabase
    .from(TABLE)
    .insert({ version, content, note: note || null, status: 'draft', created_by: email })
    .select('*')
    .single();
  if (error) throw error;
  return summary(data);
}

async function retireLive() {
  const { error } = await supabase.from(TABLE).update({ status: 'retired' }).eq('status', 'released');
  if (error) throw error;
}

async function release(id, email) {
  need();
  const row = await getVersion(id);
  const problems = checkContent(row.content);
  if (problems.length) throw httpError(422, problems.join(' '));
  await retireLive();
  const { error } = await supabase
    .from(TABLE)
    .update({ status: 'released', released_by: email, released_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
  liveCache = null;
  return { ...row, status: 'released' };
}

/** Back to the lists shipped with the app. */
async function useBuiltIn() {
  need();
  await retireLive();
  liveCache = null;
}

/** The live version for clients ({version, content}) or null; cached a minute. */
async function getLive() {
  if (!supabase) return null;
  if (liveCache && Date.now() - liveCache.at < LIVE_TTL_MS) return liveCache.value;
  const { data, error } = await supabase.from(TABLE).select('version, content').eq('status', 'released').maybeSingle();
  if (error) throw error;
  liveCache = { at: Date.now(), value: data || null };
  return liveCache.value;
}

module.exports = { listVersions, getVersion, saveDraft, release, useBuiltIn, getLive, _internal: { checkContent } };
