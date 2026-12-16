/**
 * Word template manager.
 *
 * The document engine drafts from the Word files shipped in data/templates. Staff can upload
 * a new version of any of them here: the upload is checked and stored as a draft, and once
 * someone releases it, it replaces the shipped file for every plan drafted afterwards
 * (docgen's assetFetch consults the released set first). The client interview is untouched —
 * a template only changes what the finished document says.
 *
 * Storage is GeauxPlans' own Supabase project: table doc_template_versions and the private
 * bucket "doc-templates" (supabase-migrations/011_doc_template_versions.sql). Nothing here talks
 * to GeauxCounsel.
 *
 * Drafting must never fail because of this module: if Supabase is unreachable, the last set of
 * released templates this instance loaded (or, failing that, the shipped files) is used.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PizZip = require('pizzip');
const { supabase } = require('../config/supabase');
const { FORM_TYPE_TO_APP } = require('./knacklyMapping');

const TABLE = 'doc_template_versions';
const BUCKET = 'doc-templates';
const DATA_DIR = process.env.DOCGEN_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const TEMPLATE_DIR = path.join(DATA_DIR, 'templates');
const CATALOGS = ['EstatePlanning', 'EstateAdmin', 'BusinessPlanning'];

// ─── The shipped library ──────────────────────────────────────────────────────

let library = null;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** A template's document title from the catalog's output name, without the engine fields. */
function titleFrom(output, name) {
  const s = String(output || '')
    .replace(/\{\[[^\]]*\]\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // "{[ClientName]}'s Will" loses the name: drop the dangling possessive it leaves behind.
    .replace(/(^|\s)'s\b/g, '$1')
    .replace(/^(?:and|\s)+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+(for|of|to|and|by|-)$/i, '')
    .trim();
  return s || name;
}

/** Which GeauxPlans plans list a template directly in their document program. */
function planNamesByTemplate(catalog) {
  const byTemplate = new Map();
  const families = new Set(Object.values(FORM_TYPE_TO_APP));
  for (const app of catalog?.apps || []) {
    if (!families.has(app.name)) continue;
    const plan = app.name.replace(/ Solo Documents$/, '');
    const program = [].concat(app.templates || []).join('\n');
    for (const m of program.matchAll(/\{\[([^\]]+)\]\}/g)) {
      for (const id of m[1].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
        if (!byTemplate.has(id[0])) byTemplate.set(id[0], new Set());
        byTemplate.get(id[0]).add(plan);
      }
    }
  }
  return byTemplate;
}

/**
 * The shipped templates (one per .docx under data/templates), with their titles, the plans that
 * use them, and every name the engine knows (questions, rules, templates, table columns) for
 * the upload check. Read once per instance: the shipped library only changes on deploy.
 */
function getLibrary() {
  if (library) return library;
  const meta = new Map();
  const known = new Set();
  let plans = new Map();

  for (const name of CATALOGS) {
    const catalog = readJson(path.join(DATA_DIR, 'catalogs', name, `${name}.json`));
    if (!catalog) continue;
    if (name === 'EstatePlanning') plans = planNamesByTemplate(catalog);
    for (const t of catalog.templates || []) {
      if (t.name && !meta.has(t.name)) meta.set(t.name, { title: titleFrom(t.output, t.name), catalog: name });
    }
    addKnown(known, catalog);
  }
  for (const file of safeReaddir(path.join(DATA_DIR, 'models'))) {
    addKnown(known, readJson(path.join(DATA_DIR, 'models', file)));
  }
  for (const file of safeReaddir(path.join(DATA_DIR, 'tables'))) {
    const raw = readJson(path.join(DATA_DIR, 'tables', file));
    const rows = Array.isArray(raw) ? raw : raw?.data || [];
    known.add(file.replace(/\.json$/, ''));
    for (const row of rows.slice(0, 5)) Object.keys(row || {}).forEach((k) => known.add(k));
  }

  const templates = safeReaddir(TEMPLATE_DIR)
    .filter((f) => /\.docx$/i.test(f) && !f.startsWith('~$'))
    .map((file) => {
      const name = file.replace(/\.docx$/i, '');
      const m = meta.get(name);
      return {
        name,
        title: m?.title || name,
        catalog: m?.catalog || null,
        plans: [...(plans.get(name) || [])].sort(),
        builtInBytes: fs.statSync(path.join(TEMPLATE_DIR, file)).size,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));

  library = { templates, byName: new Map(templates.map((t) => [t.name, t])), known };
  return library;
}

function addKnown(known, model) {
  if (!model) return;
  known.add(model.name);
  for (const p of model.properties || []) known.add(p.name);
  for (const f of model.formulas || []) known.add(f.name);
  for (const t of model.templates || []) known.add(t.name);
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function builtInFile(name) {
  return fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.docx`));
}

// ─── Upload check ─────────────────────────────────────────────────────────────

const KEYWORDS = new Set([
  'if', 'elseif', 'else', 'endif', 'list', 'endlist', 'end', 'true', 'false', 'null', 'undefined',
  'and', 'or', 'not', 'in', 'this', 'item', 'index', 'first', 'last', 'Math', 'Date', 'length',
]);

/** The text of every part of the document the engine fills: body, headers, footers, notes. */
function documentText(zip) {
  const parts = Object.keys(zip.files).filter((p) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(p)
  );
  return parts
    .map((p) =>
      zip
        .file(p)
        .asText()
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
    )
    .join('\n');
}

/** Every `{[...]}` field, and the names each one refers to. */
function readFields(text) {
  const fields = [];
  for (const m of text.matchAll(/\{\[([\s\S]*?)\]\}/g)) fields.push(m[1].replace(/\s+/g, ' ').trim());
  const names = new Set();
  for (const f of fields) {
    // Whatever follows endif/endlist/else is a comment ("endif if they have children").
    if (/^(end\s*if|end\s*list|end)\b|^else\b(?!\s*if\b)/i.test(f)) continue;
    const expr = f
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/.*$/, ' ')
      .split('|')[0]
      .replace(/"[^"]*"|'[^']*'/g, ' ')
      .replace(/^(else\s*if|elseif|if|list)\s+/i, '');
    for (const m of expr.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/g)) {
      const parts = m[0].split('.');
      // A call: the last part is a function (peek, contains, toUpperCase…), not a name.
      if (/^\s*\(/.test(expr.slice(m.index + m[0].length))) parts.pop();
      // _index, _values, _key… are the engine's own list helpers.
      for (const part of parts) if (!KEYWORDS.has(part) && !part.startsWith('_')) names.add(part);
    }
  }
  return { fields, names };
}

/** Opening/closing `if` and `list` blocks that don't pair up, in plain words. */
function blockProblems(fields) {
  const problems = [];
  const stack = [];
  for (const f of fields) {
    const word = f.toLowerCase();
    if (/^if\b/.test(word)) stack.push('if');
    else if (/^list\b/.test(word)) stack.push('list');
    else if (/^end\s*if\b/.test(word) || /^end\s*list\b/.test(word)) {
      const kind = /if/.test(word) ? 'if' : 'list';
      const open = stack.pop();
      if (open !== kind) {
        problems.push(
          open
            ? `A “${open}” section is closed with “end${kind}”.`
            : `There is an “end${kind}” with no matching “${kind}” before it.`
        );
        if (open) stack.push(open);
      }
    }
  }
  const left = { if: 0, list: 0 };
  stack.forEach((k) => left[k]++);
  if (left.if) problems.push(`${left.if} “if” section(s) are never closed with “endif”.`);
  if (left.list) problems.push(`${left.list} “list” section(s) are never closed with “endlist”.`);
  return problems;
}

function openZip(buffer) {
  try {
    const zip = new PizZip(buffer);
    return zip.file('word/document.xml') ? zip : null;
  } catch {
    return null;
  }
}

/** The names a .docx's fields use (empty when it isn't a Word file). */
function fieldNames(buffer) {
  const zip = openZip(buffer);
  return zip ? readFields(documentText(zip)).names : new Set();
}

/** What the check looks at in one file. */
function analyse(zip) {
  const text = documentText(zip);
  const { fields, names } = readFields(text);
  const gap = Math.abs((text.match(/\{\[/g) || []).length - (text.match(/\]\}/g) || []).length);
  return { fields, names, gap, blocks: blockProblems(fields) };
}

/**
 * Check an uploaded file against the version it would replace.
 *
 * Problems block release: not a Word file, and broken field brackets or `if`/`list` sections that
 * don't pair up. Only what the upload makes WORSE counts — a quirk the live version already has,
 * and drafts fine with, is no reason to refuse the new one. Warnings don't block: new names the
 * engine doesn't know (they would print blank), and answers added or dropped.
 *
 * With `name`, a new field that no interview question or catalog rule fills (see
 * services/interviewMap.js) also blocks release: it would print blank in every
 * plan drafted from it. Blanks the current version already has are only warned about.
 */
function checkTemplate(buffer, current, name) {
  const zip = openZip(buffer);
  if (!zip) {
    return { ok: false, problems: ['This isn’t a Word (.docx) file, or it is damaged.'], warnings: [], fieldCount: 0 };
  }
  const now = analyse(zip);
  const currentZip = current ? openZip(current) : null;
  const before = currentZip ? analyse(currentZip) : { fields: [], names: new Set(), gap: 0, blocks: [] };
  const problems = [];
  const warnings = [];

  if (now.gap > before.gap) problems.push(`${now.gap - before.gap} field(s) are missing a “{[” or “]}”.`);
  const already = before.blocks.slice();
  for (const p of now.blocks) {
    const i = already.indexOf(p);
    if (i >= 0) already.splice(i, 1);
    else problems.push(p);
  }

  const { known, byName } = getLibrary();
  const added = [...now.names].filter((n) => !before.names.has(n));
  const entry = name ? byName.get(name) : null;
  if (entry) {
    // Required lazily: interviewMap loads the catalog through this module's neighbours.
    const blank = require('./interviewMap').blankNames(entry.plans, added);
    if (blank.length) {
      problems.push(
        `No interview question or rule fills ${blank.join(', ')}, so ${blank.length === 1 ? 'it' : 'they'} would print blank. Add the question to the interview first, or take the field out.`
      );
    }
  } else {
    const unknown = added.filter((n) => !known.has(n)).sort();
    if (unknown.length) {
      warnings.push(`Not a question or rule GeauxPlans knows, so it may print blank: ${unknown.join(', ')}.`);
    }
  }
  if (currentZip) {
    const newKnown = added.filter((n) => known.has(n)).sort();
    const dropped = [...before.names].filter((n) => !now.names.has(n)).sort();
    if (newKnown.length) warnings.push(`Now fills in answers the current version doesn’t use: ${newKnown.join(', ')}.`);
    if (dropped.length) warnings.push(`No longer fills in: ${dropped.join(', ')}.`);
  }

  return { ok: problems.length === 0, problems, warnings, fieldCount: now.fields.length };
}

// ─── Versions ─────────────────────────────────────────────────────────────────

function requireStore() {
  if (!supabase) throw Object.assign(new Error('Template storage is not configured.'), { status: 503 });
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function allVersions() {
  requireStore();
  const { data, error } = await supabase
    .from(TABLE)
    .select('template_name, version, status, size_bytes, note, check_report, uploaded_by, released_by, released_at, created_at')
    .order('version', { ascending: false });
  if (error) throw Object.assign(new Error(setupMessage(error)), { status: 503 });
  return data || [];
}

function setupMessage(error) {
  return /relation .* does not exist|Could not find the table/i.test(error?.message || '')
    ? 'Template storage isn’t set up yet: run supabase-migrations/011_doc_template_versions.sql.'
    : 'Could not read template versions.';
}

/** The shipped library with each template's live version and version count. */
async function listTemplates() {
  const versions = await allVersions();
  const byName = new Map();
  for (const v of versions) {
    if (!byName.has(v.template_name)) byName.set(v.template_name, []);
    byName.get(v.template_name).push(v);
  }
  return getLibrary().templates.map((t) => {
    const vs = byName.get(t.name) || [];
    const live = vs.find((v) => v.status === 'released');
    return {
      ...t,
      live: live ? { version: live.version, releasedAt: live.released_at, releasedBy: live.released_by } : null,
      versionCount: vs.length,
      drafts: vs.filter((v) => v.status === 'draft').length,
    };
  });
}

function templateOrThrow(name) {
  const t = getLibrary().byName.get(name);
  if (!t) throw Object.assign(new Error('Not found'), { status: 404 });
  return t;
}

async function listVersions(name) {
  templateOrThrow(name);
  return (await allVersions()).filter((v) => v.template_name === name);
}

async function downloadVersion(name, version) {
  const { data, error } = await supabase.storage.from(BUCKET).download(`${name}/v${version}.docx`);
  if (error || !data) throw Object.assign(new Error('That file could not be read.'), { status: 404 });
  return Buffer.from(await data.arrayBuffer());
}

/** The file plans are drafted from right now: the released version, else the shipped one. */
async function liveFile(name) {
  const live = (await listVersions(name)).find((v) => v.status === 'released');
  return live ? downloadVersion(name, live.version) : builtInFile(name);
}

/** A version's file; "built-in" is the shipped one. */
async function getFile(name, version) {
  templateOrThrow(name);
  if (version === 'built-in') return builtInFile(name);
  if (version === 'live') return liveFile(name);
  const n = Number(version);
  if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error('Not found'), { status: 404 });
  requireStore();
  return downloadVersion(name, n);
}

/** Check an upload against the live version and store it as the next draft. */
async function uploadVersion(name, buffer, { note, by }) {
  templateOrThrow(name);
  requireStore();
  const report = checkTemplate(buffer, await liveFile(name), name);
  if (!openZip(buffer)) return { stored: false, report };

  const versions = await listVersions(name);
  const version = (versions[0]?.version || 0) + 1;
  const storagePath = `${name}/v${version}.docx`;
  const up = await supabase.storage.from(BUCKET).upload(storagePath, buffer, {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    upsert: false,
  });
  if (up.error) throw Object.assign(new Error('The file could not be saved.'), { status: 500 });

  const { error } = await supabase.from(TABLE).insert({
    template_name: name,
    version,
    storage_path: storagePath,
    sha256: sha256(buffer),
    size_bytes: buffer.length,
    note: note || null,
    check_report: report,
    uploaded_by: by,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([storagePath]);
    throw Object.assign(new Error(setupMessage(error)), { status: 500 });
  }
  return { stored: true, version, report };
}

/** Make a draft (or an earlier version) the one plans are drafted from. */
async function releaseVersion(name, version, by) {
  const v = (await listVersions(name)).find((x) => x.version === version);
  if (!v) throw Object.assign(new Error('Not found'), { status: 404 });
  if (v.check_report && v.check_report.ok === false) {
    throw Object.assign(new Error('This version has problems that would break documents. Fix them and upload again.'), { status: 422 });
  }
  const { error } = await supabase.rpc('release_doc_template_version', { p_template: name, p_version: version, p_by: by });
  if (error) throw Object.assign(new Error('Could not make that version live.'), { status: 500 });
  invalidateReleased();
}

/** Go back to the shipped file: retire the live version, if any. */
async function useBuiltIn(name) {
  templateOrThrow(name);
  requireStore();
  const { error } = await supabase.from(TABLE).update({ status: 'retired' }).eq('template_name', name).eq('status', 'released');
  if (error) throw Object.assign(new Error('Could not switch back to the built-in template.'), { status: 500 });
  invalidateReleased();
}

// ─── Released set, for drafting ───────────────────────────────────────────────

const RELEASED_TTL_MS = 60 * 1000;
let released = { at: 0, map: new Map() };
const fileCache = new Map(); // sha256 → Buffer; versions never change once stored

function invalidateReleased() {
  released = { at: 0, map: released.map };
}

/**
 * The released templates, keyed by template name. Re-read at most once a minute per instance;
 * on any failure the last good set is kept, so a Supabase outage never stops drafting.
 */
async function loadReleased() {
  if (!supabase) return released.map;
  if (Date.now() - released.at < RELEASED_TTL_MS) return released.map;
  try {
    const { data, error } = await supabase.from(TABLE).select('template_name, version, sha256').eq('status', 'released');
    if (error) throw error;
    const map = new Map();
    for (const row of data || []) {
      let buffer = fileCache.get(row.sha256);
      if (!buffer) {
        buffer = await downloadVersion(row.template_name, row.version);
        fileCache.set(row.sha256, buffer);
      }
      map.set(row.template_name, buffer);
    }
    released = { at: Date.now(), map };
  } catch (err) {
    // A missing table just means the manager hasn't been set up: draft from the shipped files.
    if (!/does not exist|Could not find the table/i.test(err?.message || '')) {
      console.error('docTemplates: could not load released templates, using the last good set:', err?.message || err);
    }
    released = { at: Date.now(), map: released.map };
  }
  return released.map;
}

/** Hand the released templates to the engine before it drafts. */
async function applyReleasedTemplates(engine) {
  if (typeof engine?.setTemplateOverrides !== 'function') return;
  engine.setTemplateOverrides(await loadReleased());
}

module.exports = {
  listTemplates,
  listVersions,
  getFile,
  uploadVersion,
  releaseVersion,
  useBuiltIn,
  checkTemplate,
  applyReleasedTemplates,
  getLibrary,
  fieldNames,
  namesIn: (text) => readFields(text).names,
  loadReleased,
  builtInFile,
};
