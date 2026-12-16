/**
 * Template index (supabase-migrations/016_template_index.sql).
 *
 * Each paragraph of each live Word template is stored as one record — split by
 * the document's own structure (Word heading styles), never mid-clause — with a
 * compact header: template, the headings it sits under, the fields it uses, the
 * laws it cites. Each paragraph is then linked to the law library: its explicit
 * citations plus the few articles its words best match (link_template_laws).
 *
 * The law check uses the links to review a template against the laws that
 * govern its text (not only its hand-made list), and to flag templates when one
 * of those laws changes. Keyword search across all templates comes with it.
 */

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const templates = require('./docTemplates');
const docx = require('./docxModel');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const now = () => new Date().toISOString();

function need() {
  if (!supabase) {
    const e = new Error('The template index needs the database.');
    e.status = 503;
    throw e;
  }
}

/**
 * Laws a template cites in so many words. Strict on purpose: a will's own
 * "Article 4" must never be read as Civil Code art. 4.
 */
function citesIn(text) {
  const out = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\b(?:La\.?\s*)?R\.\s*S\.\s*(\d+)\s*:\s*(\d+(?:\.\d+)?)/g)) out.add(`R.S. ${m[1]}:${m[2]}`);
  for (const m of s.matchAll(/\b(?:La\.?\s*)?(?:C\.\s*C\.|Civil Code)\s*(?:art(?:icle)?s?\.?)?\s*(\d{1,4}(?:\.\d+)?)/gi)) out.add(`C.C. art. ${m[1]}`);
  return [...out];
}

// Words that say nothing about which law applies.
const STOP = new Set(
  (
    'about above after again against among another before being below between both cannot could during each either every ' +
    'further hereby herein hereof hereto hereunder heretofore including itself might other otherwise their theirs there therefore ' +
    'these thereof thereto those through under unless until whatever where whereas whether which while whose within without would ' +
    'shall should provided provide provides person persons party parties first second third named under said such same upon also ' +
    'extent terms term will wills testament documents document instrument following herein section article articles paragraph ' +
    'state louisiana parish county time times date dated day days year years make made making give given name names ' +
    'this that with from have been were they them then than said such each only into also must much more most some what when your ' +
    'here hers mine ours made does done like well just even over very will wish acknowledge existence intentionally knowledge chosen ' +
    'because except qualify'
  ).split(' ')
);

/** The words used to match a paragraph to the law, as an OR query: "disinherit | legitime | forced". */
function termsOf(text) {
  const plain = String(text || '')
    .replace(/\{\[[\s\S]*?\]\}/g, ' ')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ');
  const words = plain.split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w));
  if (words.length < 4) return ''; // headings and short lines link by their section, not by themselves
  const counts = new Map();
  words.forEach((w) => counts.set(w, (counts.get(w) || 0) + 1));
  return [...counts.keys()]
    .sort((a, b) => counts.get(b) - counts.get(a))
    .slice(0, 14)
    .join(' | ');
}

/** The paragraphs of a template file as index records. */
function chunksOf(name, buffer) {
  const meta = templates.getLibrary().byName.get(name) || {};
  const doc = docx.readDocument(buffer);
  const paragraphs = (doc.paragraphs || doc).filter((p) => p.type === 'p');
  const heads = [];
  const out = [];
  for (const p of paragraphs) {
    const text = String(p.text || '').trim();
    if (!text || /^toc/i.test(p.style || '')) continue;
    const h = String(p.style || '').match(/^heading\s*(\d)/i);
    if (h) {
      const level = Number(h[1]);
      heads.length = level - 1;
      heads[level - 1] = text.replace(/\s+/g, ' ').slice(0, 80);
      continue;
    }
    if (/^title$/i.test(p.style || '')) continue;
    const breadcrumb = heads.filter(Boolean).join(' › ');
    const fields = [...new Set(templates.namesIn(text))].slice(0, 30);
    const cites = citesIn(text);
    const header = [
      `${meta.title || name} (${name})${breadcrumb ? ` › ${breadcrumb}` : ''} ¶${p.index}`,
      meta.plans?.length ? `Plans: ${meta.plans.join(', ')}` : null,
      fields.length ? `Fields: ${fields.slice(0, 10).join(', ')}` : null,
      cites.length ? `Cites: ${cites.join(', ')}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    out.push({
      template_name: name,
      paragraph_index: p.index,
      breadcrumb: breadcrumb || null,
      text,
      fields,
      cites,
      terms: termsOf(text),
      header,
      text_hash: sha(text),
      updated_at: now(),
    });
  }
  return out;
}

/** (Re)index one template from its live file; skipped when the file is unchanged. */
async function indexTemplate(name, { force = false } = {}) {
  need();
  const buffer = await templates.getFile(name, 'live');
  const fileHash = sha(buffer);
  const { data: state } = await supabase.from('template_index_state').select('file_hash').eq('template_name', name).maybeSingle();
  let reindexed = false;
  if (force || state?.file_hash !== fileHash) {
    const rows = chunksOf(name, buffer);
    await supabase.from('template_chunks').delete().eq('template_name', name);
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase.from('template_chunks').insert(rows.slice(i, i + 200));
      if (error) throw error;
    }
    await supabase.from('template_index_state').upsert({ template_name: name, file_hash: fileHash, chunk_count: rows.length, indexed_at: now() });
    reindexed = true;
  }
  const { error } = await supabase.rpc('link_template_laws', { t: name });
  if (error) throw error;
  return reindexed;
}

/** Index every template (changed files only) and refresh all law links, within a time budget. */
async function refreshAll({ budgetMs = 120000 } = {}) {
  need();
  const started = Date.now();
  const names = [...templates.getLibrary().byName.keys()];
  const summary = { templates: names.length, reindexed: 0, linked: 0, failed: [], unfinished: 0 };
  for (const name of names) {
    if (Date.now() - started > budgetMs) {
      summary.unfinished++;
      continue;
    }
    try {
      if (await indexTemplate(name)) summary.reindexed++;
      summary.linked++;
    } catch (e) {
      summary.failed.push(`${name}: ${e.message}`);
    }
  }
  return summary;
}

/** The laws linked to a template, most-linked first (citation -> paragraph count). */
async function linkedLaws(name, limit = 8) {
  need();
  const { data } = await supabase.from('template_chunks').select('laws').eq('template_name', name);
  const counts = new Map();
  for (const r of data || []) for (const c of r.laws || []) counts.set(c, (counts.get(c) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([citation, paragraphs]) => ({ citation, paragraphs }));
}

/** Laws linked to one paragraph. */
async function paragraphLaws(name, index) {
  need();
  const { data } = await supabase.from('template_chunks').select('laws').eq('template_name', name).eq('paragraph_index', index).maybeSingle();
  return data?.laws || [];
}

/** Paragraph -> linked laws, for a template (the editor shows them). */
async function lawLinks(name) {
  if (!supabase) return {};
  const { data } = await supabase.from('template_chunks').select('paragraph_index, laws').eq('template_name', name);
  const out = {};
  for (const r of data || []) if (r.laws?.length) out[r.paragraph_index] = r.laws;
  return out;
}

/** Templates with a paragraph linked to any of these laws. */
async function templatesLinkedTo(citations) {
  need();
  if (!citations.length) return [];
  const { data } = await supabase.from('template_chunks').select('template_name').overlaps('laws', citations);
  return [...new Set((data || []).map((r) => r.template_name))];
}

async function search(q, limit = 10) {
  need();
  const { data, error } = await supabase.rpc('search_templates', { q: String(q || ''), lim: limit });
  if (error) throw error;
  return data || [];
}

module.exports = {
  indexTemplate,
  refreshAll,
  linkedLaws,
  paragraphLaws,
  lawLinks,
  templatesLinkedTo,
  search,
  _internal: { chunksOf, termsOf, citesIn },
};
