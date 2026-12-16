/**
 * Louisiana law library (supabase-migrations/015_law_library.sql).
 *
 * The one place GeauxPlans' AI gets Louisiana law from. A scheduled crawl reads
 * the Legislature's own site (legis.la.gov) and stores each Civil Code article /
 * Revised Statutes section in SCOPE as one record — split by the law's own
 * structure, never by length — with its heading, text, amendment history, the
 * defined terms it uses and what its cross-references cover. Every change to the
 * government text is logged and the old text kept.
 *
 * Retrieval is keyword-first and cheap: a citation in the question is looked up
 * directly; otherwise Postgres full-text search (search_law). Callers get compact
 * hits (header + snippet) and fetch the full article only for the few they use.
 *
 * Discovery needs no knowledge of the site's menus: it starts from article pages
 * we already know (the law check's sources, earlier crawls) and any table-of-
 * contents pages staff add, follows their law links, and probes neighbouring
 * document ids (articles in a chapter sit next to each other). Every page is
 * parsed and checked; only articles in SCOPE are kept.
 */

const crypto = require('crypto');
const { supabase } = require('../config/supabase');

const SITE = 'https://legis.la.gov';
/** Stored laws are re-read from the site once they are this many days old. */
const REFRESH_DAYS = 6;
const UA = 'GeauxPlans law library (+https://geauxplans.com)';

/** What the library keeps. Ranges are inclusive; R.S. ranges are within one title. */
const SCOPE = [
  { code: 'CC', from: 870, to: 1466, name: 'Civil Code — Successions' },
  { code: 'CC', from: 1467, to: 1723, name: 'Civil Code — Donations (incl. testaments)' },
  { code: 'CC', from: 2985, to: 3032, name: 'Civil Code — Mandate (powers of attorney)' },
  { code: 'RS', title: '9', from: 1721, to: 2252, name: 'R.S. Title 9 — Louisiana Trust Code' },
  { code: 'RS', title: '40', from: 1151, to: 1151.99, name: 'R.S. Title 40 — Advance directives (Natural Death Act)' },
  { code: 'CCP', from: 2811, to: 3462, name: 'Code of Civil Procedure — Successions (probate)' },
];

/**
 * Louisiana codes the library reads, by the label legis.la.gov prints on each page.
 * Laws outside SCOPE are kept too when a stored law refers to them (in_scope false).
 */
const CODES = {
  CC: { name: 'Civil Code', cite: (n) => `C.C. art. ${n}` },
  CCP: { name: 'Code of Civil Procedure', cite: (n) => `C.C.P. art. ${n}` },
  CE: { name: 'Code of Evidence', cite: (n) => `C.E. art. ${n}` },
  CHC: { name: "Children's Code", cite: (n) => `Ch.C. art. ${n}` },
};

/** How far the library follows references: in-scope law (0) -> its references (1) -> theirs (2), then stop. */
const MAX_REF_DEPTH = 2;
/** AI page lookups for referenced or requested laws, per run. */
const REF_LOOKUPS_PER_RUN = 15;

// ─── Small helpers ──────────────────────────────────────────────────────────

const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function need() {
  if (!supabase) {
    const e = new Error('The law library needs the database.');
    e.status = 503;
    throw e;
  }
}

const cite = (code, number, title) =>
  code === 'RS' ? `R.S. ${title}:${number}` : code === 'CONST' ? `La. Const. art. ${title}, §${number}` : (CODES[code] || CODES.CC).cite(number);
const sortKey = (code, number, title) => {
  const [whole, frac = '0'] = String(number).split('.');
  return `${code}|${String(title || '').padStart(3, '0')}|${whole.padStart(10, '0')}.${frac.padStart(4, '0')}`;
};

/** A stored citation back to its parts ("C.C.P. art. 2883" -> {code:'CCP', number:'2883'}). */
function parseCitation(c) {
  const t = String(c);
  let m = t.match(/^R\.S\. (\d+):(\d+(?:\.\d+)?)$/);
  if (m) return { code: 'RS', title: m[1], number: m[2] };
  m = t.match(/^La\. Const\. art\. (\d+), §(\d+(?:\.\d+)?)$/);
  if (m) return { code: 'CONST', title: m[1], number: m[2] };
  for (const [code, def] of Object.entries(CODES)) {
    const prefix = def.cite('');
    if (t.startsWith(prefix) && /^\d+(?:\.\d+)?$/.test(t.slice(prefix.length))) return { code, number: t.slice(prefix.length) };
  }
  return null;
}

function inScope(code, number, title) {
  const n = parseFloat(number);
  return SCOPE.some((s) => s.code === code && (s.title === undefined || s.title === String(title)) && n >= s.from && n <= s.to);
}

function scopeName(code, number, title) {
  const n = parseFloat(number);
  const sc = SCOPE.find((s) => s.code === code && (s.title === undefined || s.title === String(title)) && n >= s.from && n <= s.to);
  if (sc) return sc.name;
  return code === 'RS' ? `R.S. Title ${title} (referenced)` : code === 'CONST' ? 'Louisiana Constitution (referenced)' : `${(CODES[code] || CODES.CC).name} (referenced)`;
}

/**
 * Citations mentioned in free text, every code: "C.C.P. art. 2883", "Code of Evidence
 * art. 803", "Ch.C. art. 101", "La. Const. art. 12, §5", "R.S. 9:1725", "9:1725",
 * and Civil Code forms ("art. 1577", "C.C. 1577", "Civil Code article 1577").
 * Each match is blanked out before the next pattern, so "C.C.P. art. 2883" is never
 * also read as Civil Code art. 2883.
 */
function citationsIn(text) {
  const out = [];
  let s = String(text || '');
  const take = (re, make) => {
    s = s.replace(re, (...m) => {
      const c = make(m);
      if (c && !out.includes(c)) out.push(c);
      return ' '.repeat(m[0].length);
    });
  };
  const num = '(\\d{1,4}(?:\\.\\d+)?)';
  take(new RegExp(`\\bLa\\.?\\s*Const\\.?\\s*art\\.?\\s*(\\d+)\\s*,?\\s*§\\s*${num}`, 'gi'), (m) => cite('CONST', m[2], m[1]));
  take(new RegExp(`\\b(?:La\\.?\\s*)?(?:C\\.\\s*C\\.\\s*P\\.|Code of Civil Procedure)\\s*(?:art(?:icle)?s?\\.?)?\\s*${num}`, 'gi'), (m) => cite('CCP', m[1]));
  take(new RegExp(`\\b(?:La\\.?\\s*)?(?:C\\.\\s*E\\.|Code of Evidence)\\s*(?:art(?:icle)?s?\\.?)?\\s*${num}`, 'gi'), (m) => cite('CE', m[1]));
  take(new RegExp(`\\b(?:La\\.?\\s*)?(?:Ch\\.\\s*C\\.|Children'?s Code)\\s*(?:art(?:icle)?s?\\.?)?\\s*${num}`, 'gi'), (m) => cite('CHC', m[1]));
  take(/\b(?:La\.?\s*)?R\.?\s*S\.?\s*(\d+)\s*:\s*(\d+(?:\.\d+)?)|\b(\d{1,2})\s*:\s*(\d{3,4}(?:\.\d+)?)\b/gi, (m) => cite('RS', m[2] || m[4], m[1] || m[3]));
  take(new RegExp(`\\b(?:La\\.?\\s*)?C\\.\\s*C\\.\\s*(?:art(?:icle)?s?\\.?)?\\s*${num}`, 'gi'), (m) => cite('CC', m[1]));
  take(new RegExp(`\\b(?:Civil\\s+Code\\s*)?art(?:icle)?s?\\.?\\s*${num}`, 'gi'), (m) => cite('CC', m[1]));
  return out;
}

// ─── Fetching and reading pages ─────────────────────────────────────────────

const decodeHtml = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&sect;/g, '§')
    .replace(/&amp;/g, '&');

function pageText(html) {
  return decodeHtml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h\d|span)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

class SiteError extends Error {}

async function get(url) {
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000), redirect: 'follow' });
  } catch (e) {
    throw new SiteError(`legis.la.gov unreachable (${e.cause?.code || e.name || e.message})`);
  }
  if (res.status >= 500 || res.status === 403 || res.status === 429) throw new SiteError(`legis.la.gov answered ${res.status}`);
  if (!res.ok) return null;
  return res.text();
}

const articleUrl = (id) => `${SITE}/legis/Law.aspx?d=${id}`;
const printUrl = (id) => `${SITE}/legis/LawPrint.aspx?d=${id}`;
const docIdOf = (url) => (String(url).match(/[?&]d=(\d+)/i) || [])[1] || null;

/** Law-page links and table-of-contents links on a page (same site only). */
function linksIn(html, base) {
  const articles = new Set();
  const tocs = new Set();
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    let href = decodeHtml(m[1]);
    try {
      href = new URL(href, base).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\/(www\.)?legis\.la\.gov\//i.test(href)) continue;
    const id = /\/Law(?:Print)?\.aspx\?d=(\d+)/i.test(href) ? docIdOf(href) : null;
    if (id) articles.add(id);
    else if (/folder=|Laws?_?Toc|LawsContents|LawSearchList/i.test(href)) tocs.add(href);
  }
  return { articles: [...articles], tocs: [...tocs] };
}

const HISTORY_START = /^(Acts\s+\d{4}|Amended by|Added by|Enacted by|Redesignated|Repealed by|Source:|Formerly)/im;

/**
 * Read one law page. Returns null when the page holds no law (a block or error page).
 * `hint` is the code ('CC' | 'RS') expected when the page doesn't label itself.
 */
function parseLaw(html, hint) {
  const text = pageText(html).split(/\nIf you experience any technical difficulties/i)[0];
  // R.S.: "RS 9:1725" label and a "§1725. Definitions" heading.
  const rsLabel = text.match(/\bRS\s+(\d+)\s*[: ]\s*(\d+(?:\.\d+)?)\b/);
  const sect = text.match(/^§\s*(\d+(?:\.\d+)?)\.\s*(.*)$/m);
  // Codes: a "CC 1577" / "CCP 2883" / "CE 803" / "CHC 101" label and an "Art. N. Heading" line;
  // the Constitution: "CONST 7 21" and a "§21. Heading" line.
  const codeLabel = text.match(/\b(CCRP|CCP|CHC|CE|CC|CONST)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\b/);
  // "Art. 1576. Heading" — repealed articles are printed "Art 877. Repealed by ..." (no period).
  const art = text.match(/^Art\.?\s*(\d+(?:\.\d+)?)\.\s*(.*)$/m);

  let code;
  let title = null;
  let number;
  let heading;
  let start;
  const label = codeLabel?.[1];
  if (rsLabel && (sect || !art)) {
    code = 'RS';
    title = rsLabel[1];
    number = rsLabel[2];
    heading = sect ? sect[2] : '';
    start = sect ? sect.index + sect[0].length : rsLabel.index + rsLabel[0].length;
  } else if (label === 'CONST' && sect) {
    code = 'CONST';
    title = codeLabel[2];
    number = codeLabel[3] || sect[1];
    heading = sect[2];
    start = sect.index + sect[0].length;
  } else if (art) {
    if (label && !CODES[label]) return { otherCode: label }; // e.g. Code of Criminal Procedure
    code = label || (hint && CODES[hint] ? hint : 'CC');
    number = art[1];
    heading = art[2];
    start = art.index + art[0].length;
  } else {
    if (label) return { otherCode: label };
    // A heading page for a part of a code ("RS 9 TITLE 9. CIVIL CODE-ANCILLARIES"): no law of its own.
    if (/\b(RS|CC|CCP|CHC|CE|CONST)\s+\d+\s+(TITLE|CHAPTER|BOOK|PART|SUBPART|SECTION|SUBTITLE)\b/i.test(text)) return { heading: true };
    return null;
  }
  let rest = text.slice(start).trim();
  let history = '';
  const h = rest.match(HISTORY_START);
  if (h) {
    history = rest.slice(h.index).trim();
    rest = rest.slice(0, h.index).trim();
  }
  heading = (heading || '').trim();
  const repealed = /^\[?\s*repealed/i.test(heading) || /^\[?\s*repealed/i.test(rest);
  // A repealed article names the repealing act in its heading, not a history line.
  const acts = [...`${repealed ? heading : ''} ${history}`.replace(/\{\{[\s\S]*?\}\}/g, ' ').matchAll(/Acts\s+(\d{4})(?:,\s*[^,]*?Ex\.\s*Sess\.)?,\s*No\.\s*(\d+)/gi)].map((m) => ({ y: +m[1], n: +m[2], t: m[0] }));
  acts.sort((a, b) => a.y - b.y || a.n - b.n);
  return {
    code,
    title,
    number,
    heading,
    body: rest,
    history,
    lastAct: acts.length ? acts[acts.length - 1].t.replace(/\s+/g, ' ') : null,
    status: repealed ? 'repealed' : 'current',
  };
}

/**
 * Citations a law's text refers to: other codes and R.S. sections by name, and bare
 * "Article N" / "Section N of this Title" within its own code or title.
 */
function crossRefs(code, title, body, self) {
  const out = new Set();
  let s = String(body || '');
  const list = '((?:\\d+(?:\\.\\d+)?(?:\\s*(?:,|and|or|through)\\s*)?)+)';
  const each = (re, make) => {
    s = s.replace(re, (...m) => {
      for (const n of (m[1] || '').match(/\d+(?:\.\d+)?/g) || []) out.add(make(n));
      return ' '.repeat(m[0].length);
    });
  };
  const named = { 'Civil Code': 'CC', 'Code of Civil Procedure': 'CCP', 'Code of Evidence': 'CE', "Children's Code": 'CHC', "Children\u2019s Code": 'CHC' };
  for (const [words, c] of Object.entries(named)) {
    each(new RegExp(`\\b${words} Articles?\\s+${list}`, 'gi'), (n) => cite(c, n));
    each(new RegExp(`\\bArticles?\\s+${list}\\s+of the (?:Louisiana )?${words}`, 'gi'), (n) => cite(c, n));
  }
  for (const c of citationsIn(s)) if (!/^C\.C\. art\./.test(c)) out.add(c);
  s = s.replace(/\b(?:La\.?\s*)?R\.\s*S\.\s*\d+\s*:\s*\d+(?:\.\d+)?/g, ' ');
  if (CODES[code]) {
    each(new RegExp(`\\bArticles?\\s+${list}`, 'g'), (n) => cite(code, n));
  } else if (code === 'RS') {
    each(new RegExp(`\\bSections?\\s+${list}\\s+of this (?:Title|Chapter|Part|Code)`, 'gi'), (n) => cite('RS', n, title));
  }
  out.delete(self);
  return [...out].slice(0, 20);
}

/** Terms a definitions article defines: "Term" means ... */
function definitionsIn(body, source) {
  const out = [];
  for (const m of body.matchAll(/["“]([^"”]{2,60})["”]\s+(?:means|shall mean|includes|has the meaning|is)\s+([^\n]{5,400}?[.;])(?=\s|$)/g)) {
    out.push({ term: m[1].trim(), definition: m[2].trim().slice(0, 300), source });
  }
  return out;
}

// ─── Crawl state ────────────────────────────────────────────────────────────

async function getState(key, fallback) {
  const { data } = await supabase.from('law_crawl').select('value').eq('key', key).maybeSingle();
  return data ? data.value : fallback;
}
async function setState(key, value) {
  const { error } = await supabase.from('law_crawl').upsert({ key, value, updated_at: now() });
  if (error) throw error;
}

// ─── Storing articles ───────────────────────────────────────────────────────

const hashOf = (p) => sha([p.heading, p.body, p.history].map((s) => String(s || '').replace(/\s+/g, ' ').trim()).join('\n'));

async function store(parsed, docId, from = null) {
  const citation = cite(parsed.code, parsed.number, parsed.title);
  const { data: old } = await supabase.from('law_articles').select('*').eq('citation', citation).maybeSingle();
  const hash = hashOf(parsed);
  const row = {
    citation,
    code: parsed.code,
    title_no: parsed.title,
    number: parsed.number,
    sort_key: sortKey(parsed.code, parsed.number, parsed.title),
    doc_id: docId,
    source_url: articleUrl(docId),
    heading: parsed.heading,
    breadcrumb: scopeName(parsed.code, parsed.number, parsed.title),
    body: parsed.body,
    history: parsed.history || null,
    last_act: parsed.lastAct,
    status: parsed.status,
    cross_refs: crossRefs(parsed.code, parsed.title, parsed.body, citation),
    text_hash: hash,
    fetched_at: now(),
  };
  let kind = null;
  if (!old) kind = 'new';
  else if (old.text_hash !== hash) {
    kind = parsed.status === 'repealed' && old.status !== 'repealed' ? 'repealed' : old.status === 'repealed' && parsed.status !== 'repealed' ? 'restored' : 'changed';
    Object.assign(row, { previous_body: old.body, previous_history: old.history, changed_at: now() });
  }
  row.in_scope = inScope(parsed.code, parsed.number, parsed.title);
  row.referenced_by = [...new Set([...(old?.referenced_by || []), ...(from ? [from] : [])])].slice(0, 30);
  let { error } = await supabase.from('law_articles').upsert(row);
  if (error && /in_scope|referenced_by/.test(error.message || '')) {
    // Before migration 017: store without the reference columns.
    delete row.in_scope;
    delete row.referenced_by;
    ({ error } = await supabase.from('law_articles').upsert(row));
  }
  if (error) throw error;
  if (kind) {
    await supabase.from('law_changes').insert({ citation, kind, old_hash: old?.text_hash || null, new_hash: hash, last_act: parsed.lastAct });
  }
  return { citation, kind };
}

// ─── The crawl ──────────────────────────────────────────────────────────────

/**
 * Laws the library should fetch because a stored law refers to them (depth 1-2) or
 * the AI said it needed them (depth 1). { citation: { depth, from: [], tries, at } }.
 */
async function want(citations, depth, from) {
  if (!citations.length || depth > MAX_REF_DEPTH) return 0;
  const wanted = await getState('wanted', {});
  let added = 0;
  for (const item of citations) {
    // A citation, or { citation, from } when each came from a different law.
    const c = typeof item === 'string' ? item : item.citation;
    const by = typeof item === 'string' ? from : item.from;
    if (!parseCitation(c)) continue;
    const w = wanted[c] || { depth, from: [], tries: 0, at: Date.now() };
    w.depth = Math.min(w.depth, depth);
    if (by && !w.from.includes(by)) w.from = [...w.from, by].slice(0, 10);
    if (!wanted[c]) added++;
    wanted[c] = w;
  }
  await setState('wanted', wanted);
  return added;
}

/** Ask the library for laws (e.g. ones the AI said it needed); those already stored are skipped. */
async function request(citations, from) {
  need();
  const clean = [...new Set(citations.flatMap((c) => citationsIn(c)))];
  if (!clean.length) return [];
  const { data } = await supabase.from('law_articles').select('citation').in('citation', clean);
  const have = new Set((data || []).map((a) => a.citation));
  const missing = clean.filter((c) => !have.has(c));
  await want(missing, 1, from);
  return missing;
}

/** Which of these citations aren't in the library yet. */
async function missingOf(citations) {
  need();
  if (!citations.length) return [];
  const { data } = await supabase.from('law_articles').select('citation').in('citation', citations);
  const have = new Set((data || []).map((a) => a.citation));
  return citations.filter((c) => !have.has(c));
}

/** Pages for wanted laws: remembered ones first, then a few AI lookups on legis.la.gov. */
async function resolveWanted(limit = REF_LOOKUPS_PER_RUN) {
  const wanted = await getState('wanted', {});
  const ids = await getState('cite_ids', {});
  const items = [];
  const ai = require('./lawDrafterAI');
  let lookups = 0;
  const order = Object.entries(wanted).sort((a, b) => a[1].depth - b[1].depth || a[1].at - b[1].at);
  for (const [citation, w] of order) {
    const known = ids[citation];
    if (known?.id) {
      items.push({ id: known.id, ref: true, want: citation, depth: w.depth, from: w.from[0] || null });
      continue;
    }
    if (known && Date.now() - known.at < 7 * 24 * 3600 * 1000) continue; // looked up recently, not found
    if (lookups >= limit) continue;
    lookups++;
    try {
      const url = await ai.findLawUrl(citation);
      const id = (url && docIdOf(url)) || null;
      ids[citation] = { id, at: Date.now() };
      if (id) items.push({ id, ref: true, want: citation, depth: w.depth, from: w.from[0] || null });
      else w.tries++;
    } catch (e) {
      console.error('law library lookup', citation, e.message);
      break;
    }
    if (w.tries >= 3) delete wanted[citation];
  }
  await setState('cite_ids', ids);
  await setState('wanted', wanted);
  return items;
}

/** Where a cycle starts: known article pages, staff-added contents pages. */
async function seeds() {
  const items = [];
  const { data: arts } = await supabase.from('law_articles').select('doc_id, code').order('fetched_at', { ascending: true });
  for (const a of arts || []) if (a.doc_id) items.push({ id: a.doc_id, hint: a.code });
  const { data: sources } = await supabase.from('law_sources').select('citation, url');
  for (const s of sources || []) {
    const id = docIdOf(s.url || '');
    const c = parseCitation(s.citation);
    if (id && c) items.push({ id, hint: c.code });
  }
  for (const r of await getState('roots', [])) items.push({ toc: r.url, hint: r.code });
  items.push(...(await gapSeeds()));
  items.push(...(await anchorSeeds()));
  return items;
}

/**
 * Pages between two stored articles of the same range: when art. 1570 is page A
 * and art. 1580 is page B, the missing 1571-1579 are almost always pages A..B.
 */
async function gapSeeds() {
  const { data } = await supabase.from('law_articles').select('code, title_no, number, doc_id').not('doc_id', 'is', null);
  const items = [];
  const groups = new Map();
  for (const a of data || []) {
    const k = `${a.code}|${a.title_no || ''}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  for (const list of groups.values()) {
    list.sort((x, y) => parseFloat(x.number) - parseFloat(y.number));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      const numberGap = parseFloat(b.number) - parseFloat(a.number);
      const lo = Math.min(+a.doc_id, +b.doc_id);
      const hi = Math.max(+a.doc_id, +b.doc_id);
      if (numberGap <= 1 || hi - lo <= 1 || hi - lo > 80) continue;
      for (let id = lo + 1; id < hi; id++) items.push({ id: String(id), hint: a.code, probe: true });
    }
  }
  return items;
}

/**
 * A first page for each part of SCOPE with nothing stored (or a long run of
 * missing articles), found by one small AI web search restricted to legis.la.gov.
 * At most `limit` searches per cycle.
 */
async function anchorSeeds(limit = 10) {
  const { data } = await supabase.from('law_articles').select('code, title_no, number');
  const have = new Set((data || []).map((a) => `${a.code}|${a.title_no || ''}|${parseFloat(a.number)}`));
  // Runs of missing article numbers per range: { citation (first missing), length, empty }.
  const runs = [];
  for (const s of SCOPE) {
    const step = s.code === 'RS' && s.to - s.from < 1 ? 0.1 : 1;
    let start = null;
    let length = 0;
    let stored = 0;
    const close = () => {
      if (start !== null) runs.push({ citation: cite(s.code, String(start), s.title), length, scope: s.name });
      start = null;
      length = 0;
    };
    for (let n = s.from; n <= s.to + 1e-9; n = Math.round((n + step) * 10) / 10) {
      if (have.has(`${s.code}|${s.title || ''}|${n}`)) {
        stored++;
        close();
        continue;
      }
      if (start === null) start = n;
      length++;
      // Long runs get a lookup every 40 numbers.
      if (length % 40 === 0) {
        runs.push({ citation: cite(s.code, String(Math.round((start + length - 1) * 10) / 10), s.title), length: 40, scope: s.name });
      }
    }
    close();
    if (!stored) runs.forEach((r) => r.scope === s.name && (r.empty = true));
  }
  // Empty parts of the library first, then the longest gaps; single missing numbers
  // (usually repealed and never reused) only after everything else.
  // Each part gets its turn before any part gets a second lookup.
  const turn = new Map();
  const ranked = runs
    .filter((r) => r.empty || r.length >= 3)
    .sort((a, b) => Number(!!b.empty) - Number(!!a.empty) || b.length - a.length)
    .map((r) => {
      const t = turn.get(r.scope) || 0;
      turn.set(r.scope, t + 1);
      return { ...r, t };
    });
  const wanted = ranked
    .sort((a, b) => a.t - b.t || Number(!!b.empty) - Number(!!a.empty) || b.length - a.length)
    .map((r) => r.citation);
  // { citation: { at, id } } — pages found before are reused without asking again.
  const found = await getState('anchors', {});
  const items = [];
  const report = [];
  for (const a of Object.values(found)) if (a.id) items.push({ id: a.id, hint: a.code, anchor: true });
  const ai = require('./lawDrafterAI');
  let searches = 0;
  for (const citation of wanted) {
    if (searches >= limit) break;
    const prior = found[citation];
    if (prior && (prior.id || Date.now() - prior.at < 7 * 24 * 3600 * 1000)) continue;
    searches++;
    const code = citation.startsWith('R.S.') ? 'RS' : 'CC';
    try {
      const url = await ai.findLawUrl(citation);
      const id = (url && docIdOf(url)) || null;
      found[citation] = { at: Date.now(), id, code };
      report.push({ citation, page: id ? printUrl(id) : null });
      if (id) items.push({ id, hint: code, anchor: true });
    } catch (e) {
      found[citation] = { at: Date.now(), id: null, code };
      report.push({ citation, error: String(e.message).slice(0, 160) });
      break;
    }
  }
  await setState('anchors', found);
  await setState('anchor_report', report);
  return items;
}

/**
 * Crawl for up to `budgetMs`, then save where it stopped; the next run carries on.
 * Stops early (keeping its place) when legis.la.gov is unreachable.
 */
async function crawl({ budgetMs = 150000, concurrency = 4, politeMs = 150 } = {}) {
  need();
  const started = Date.now();
  let queue = await getState('queue', []);
  let seen = new Set(await getState('seen', []));
  const probes = await getState('probes', {});
  if (!queue.length) {
    queue = await seeds();
    seen = new Set();
  }
  // Finding what's missing comes first; re-reading stored laws only once they are
  // a week old (the laws templates rely on are re-read by the law check itself).
  const { data: fresh } = await supabase
    .from('law_articles')
    .select('doc_id')
    .gt('fetched_at', new Date(Date.now() - REFRESH_DAYS * 24 * 3600 * 1000).toISOString());
  const recent = new Set((fresh || []).map((a) => a.doc_id));
  queue = [...(await resolveWanted()), ...queue];
  const rank = (it) => (it.ref ? 0 : it.anchor ? 0 : it.toc ? 1 : it.probe ? 2 : 3);
  queue = queue.filter((it) => it.toc || it.probe || it.anchor || it.ref || !recent.has(it.id)).sort((a, b) => rank(a) - rank(b));
  const definitions = await getState('definitions', {});
  const summary = { fetched: 0, stored: 0, new: 0, changed: 0, repealed: 0, skipped: 0, errors: 0, empty: 0, failures: [], notes: [], siteDown: false, startedAt: now() };
  let failures = 0;
  // References seen this run: written to the wanted list once, at the end.
  const refsFound = [];

  const key = (it) => (it.toc ? `toc:${it.toc}` : `d:${it.id}`);
  const push = (it) => {
    if (!seen.has(key(it))) queue.push(it);
  };

  const visit = async (it) => {
    if (it.toc) {
      const html = await get(it.toc);
      if (!html) return;
      const { articles, tocs } = linksIn(html, it.toc);
      articles.forEach((id) => push({ id, hint: it.hint }));
      tocs.forEach((t) => push({ toc: t, hint: it.hint }));
      summary.fetched++;
      return;
    }
    const html = await get(printUrl(it.id));
    summary.fetched++;
    if (!html) return;
    const parsed = parseLaw(html, it.hint);
    if (!parsed) {
      if (it.probe) {
        summary.empty++;
        return;
      }
      // A page we expected a law on came back without one: a block/error page.
      throw new SiteError(`no law on the page: "${pageText(html).slice(0, 120).replace(/\s+/g, ' ')}"`);
    }
    if (parsed.heading === true) {
      summary.skipped++;
      return;
    }
    const found = !parsed.otherCode && parsed.code ? cite(parsed.code, parsed.number, parsed.title) : null;
    if (it.ref) {
      const wanted = await getState('wanted', {});
      const ids = await getState('cite_ids', {});
      if (found !== it.want) {
        // The page found for this law is another law: forget it and look again later.
        ids[it.want] = { id: null, at: Date.now() };
        if (wanted[it.want]) wanted[it.want].tries++;
        if (wanted[it.want]?.tries >= 3) delete wanted[it.want];
        await setState('cite_ids', ids);
        await setState('wanted', wanted);
        if (summary.notes.length < 15) summary.notes.push({ page: printUrl(it.id), note: `looked for ${it.want}, page is ${found || 'not a law'}` });
        return;
      }
      delete wanted[it.want];
      await setState('wanted', wanted);
      const { kind } = await store(parsed, it.id, it.from);
      summary.stored++;
      summary.referenced = (summary.referenced || 0) + 1;
      if (kind) summary[kind === 'restored' ? 'changed' : kind]++;
      // References of a referenced law are followed once more, then never.
      const refs = crossRefs(parsed.code, parsed.title, parsed.body, found);
      if (it.depth < MAX_REF_DEPTH) refsFound.push({ citations: refs, depth: it.depth + 1, from: found });
      return;
    }
    if (parsed.otherCode || !inScope(parsed.code, parsed.number, parsed.title)) {
      summary.skipped++;
      if (!it.probe && summary.notes.length < 15) {
        summary.notes.push({
          page: printUrl(it.id),
          note: parsed.otherCode ? `another code (${parsed.otherCode})` : `read as ${cite(parsed.code, parsed.number, parsed.title)}, outside the library's scope`,
        });
      }
      return;
    }
    const { citation, kind } = await store(parsed, it.id);
    summary.stored++;
    // Laws an in-scope law refers to are fetched too (depth 1); see MAX_REF_DEPTH.
    refsFound.push({ citations: crossRefs(parsed.code, parsed.title, parsed.body, citation), depth: 1, from: citation });
    if (kind) summary[kind === 'restored' ? 'changed' : kind]++;
    if (/definition/i.test(parsed.heading)) {
      const scopeKey = parsed.code === 'RS' ? `RS ${parsed.title}` : 'CC';
      const defs = definitionsIn(parsed.body, citation);
      if (defs.length) definitions[scopeKey] = [...(definitions[scopeKey] || []).filter((d) => d.source !== citation), ...defs];
    }
    // Neighbouring documents are usually the neighbouring articles.
    const n = Number(it.id);
    for (const d of [1, 2, 3, 4, -1, -2, -3, -4]) {
      const next = String(n + d);
      if (!probes[next]) push({ id: next, hint: parsed.code, probe: true });
    }
  };

  while (queue.length && Date.now() - started < budgetMs) {
    const batch = [];
    while (batch.length < concurrency && queue.length) {
      const it = queue.shift();
      if (seen.has(key(it))) continue;
      seen.add(key(it));
      if (it.id) probes[it.id] = 1;
      batch.push(it);
    }
    const results = await Promise.allSettled(batch.map(visit));
    results.forEach((r, i) => {
      if (r.status === 'rejected' && summary.failures.length < 15) {
        const it = batch[i];
        summary.failures.push({ page: it.toc || printUrl(it.id), error: String(r.reason?.message || r.reason).slice(0, 200) });
      }
    });
    for (const r of results) {
      if (r.status === 'rejected') {
        summary.errors++;
        if (r.reason instanceof SiteError) failures++;
        else console.error('law library:', r.reason?.message || r.reason);
      } else failures = 0;
    }
    if (failures >= 6) {
      summary.siteDown = true;
      // Put the batch back so nothing is skipped.
      batch.forEach((it) => {
        seen.delete(key(it));
        queue.unshift(it);
      });
      break;
    }
    await sleep(politeMs);
  }

  try {
    const missing = new Set(await missingOf([...new Set(refsFound.flatMap((r) => r.citations))]));
    for (const depth of [1, 2]) {
      const group = refsFound.filter((r) => r.depth === depth);
      const wantedNow = group.flatMap((r) => r.citations.filter((c) => missing.has(c)).map((c) => ({ citation: c, from: r.from })));
      if (wantedNow.length) summary.wantedAdded = (summary.wantedAdded || 0) + (await want(wantedNow, depth, null));
    }
  } catch (e) {
    console.error('law library references:', e.message);
  }
  summary.anchors = await getState('anchor_report', []);
  summary.finishedAt = now();
  summary.queued = queue.length;
  summary.cycleDone = queue.length === 0;
  await setState('queue', queue);
  await setState('seen', [...seen]);
  // Probes are forgotten at the end of each cycle so new articles are found next time.
  await setState('probes', summary.cycleDone ? {} : probes);
  await setState('definitions', definitions);
  if (summary.cycleDone || summary.stored) await enrich();
  await setState('last_run', summary);
  return summary;
}

/** Fill each article's defined terms, cross-reference notes and header. */
async function enrich() {
  const definitions = await getState('definitions', {});
  const { data: all } = await supabase.from('law_articles').select('citation, code, title_no, heading, body, history, last_act, status, breadcrumb, cross_refs, defined_terms, header');
  // One line per referenced law: its heading and first sentence. Never its own references.
  const firstLine = new Map(
    (all || []).map((a) => [a.citation, `${a.heading || ''}${a.status === 'repealed' ? ' [REPEALED]' : ''}: ${String(a.body || '').split(/(?<=[.;])\s/)[0].slice(0, 160)}`])
  );
  const updates = [];
  for (const a of all || []) {
    const dict = definitions[a.code === 'RS' ? `RS ${a.title_no}` : 'CC'] || [];
    const lower = (a.body || '').toLowerCase();
    const terms = dict
      .filter((d) => d.source !== a.citation && d.term.length >= 4 && new RegExp(`\\b${d.term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower))
      .slice(0, 6);
    const refs = (a.cross_refs || []).map((c) => (firstLine.has(c) ? `${c} — ${firstLine.get(c)}` : `${c} (not in the library yet)`)).slice(0, 6);
    const header = [
      `${a.citation} — ${a.heading || ''}${a.status === 'repealed' ? ' [REPEALED]' : ''}`,
      [a.breadcrumb, a.last_act ? `Last amended: ${a.last_act}` : null, 'Source: legis.la.gov'].filter(Boolean).join(' | '),
      terms.length ? `Defined terms: ${terms.map((t) => `"${t.term}" = ${t.definition.slice(0, 140)} (${t.source})`).join('; ')}` : null,
      refs.length ? `Refers to:\n${refs.map((r) => `  • ${r}`).join('\n')}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    if (header !== a.header || JSON.stringify(terms) !== JSON.stringify(a.defined_terms)) updates.push({ citation: a.citation, header, defined_terms: terms });
  }
  for (const u of updates) {
    await supabase.from('law_articles').update({ header: u.header, defined_terms: u.defined_terms }).eq('citation', u.citation);
  }
  return updates.length;
}

// ─── Retrieval ──────────────────────────────────────────────────────────────

const compact = (a, snippet) => ({
  citation: a.citation,
  heading: a.heading,
  status: a.status,
  header: a.header || `${a.citation} — ${a.heading || ''}`,
  snippet: snippet ?? String(a.body || '').slice(0, 280),
});

/**
 * Keyword-first search. Citations in the question are looked up exactly and
 * come first; the remaining words go to full-text search. Compact results.
 */
async function search(q, limit = 8) {
  need();
  const cites = citationsIn(q);
  const exact = [];
  if (cites.length) {
    const { data } = await supabase.from('law_articles').select('citation, heading, status, header, body').in('citation', cites);
    exact.push(...(data || []).map((a) => compact(a)));
  }
  const words = String(q || '')
    .replace(/\b(?:La\.?\s*)?R\.?\s*S\.?\s*\d+\s*:\s*\d+(?:\.\d+)?|\b(?:C\.?\s*C\.?|Civil Code)?\s*art(?:icle)?s?\.?\s*\d+(?:\.\d+)?/gi, ' ')
    .trim();
  let text = [];
  if (words.length > 2 && exact.length < limit) {
    const { data, error } = await supabase.rpc('search_law', { q: words, lim: limit });
    if (error) throw error;
    text = (data || []).filter((r) => !exact.some((e) => e.citation === r.citation)).map((r) => compact(r, String(r.snippet || '').replace(/<\/?b>/g, '')));
  }
  return [...exact, ...text].slice(0, limit);
}

/** Full articles (parent context) for the few citations a caller will use. */
async function getArticles(citations) {
  need();
  if (!citations.length) return [];
  const { data, error } = await supabase
    .from('law_articles')
    .select('citation, heading, header, body, history, status, source_url, fetched_at, changed_at, last_act')
    .in('citation', citations);
  if (error) throw error;
  return data || [];
}

/** One article as the AI should read it: header, text, history, source. */
function forAI(a) {
  return [a.header || a.citation, '', a.body, a.history ? `\nHistory: ${a.history}` : '', `Source: ${a.source_url} (fetched ${String(a.fetched_at).slice(0, 10)})`]
    .filter((x) => x !== '')
    .join('\n');
}

async function status() {
  need();
  const [{ count: total }, { count: repealed }, lastRun, roots, { data: changes }] = await Promise.all([
    supabase.from('law_articles').select('citation', { count: 'exact', head: true }),
    supabase.from('law_articles').select('citation', { count: 'exact', head: true }).eq('status', 'repealed'),
    getState('last_run', null),
    getState('roots', []),
    supabase.from('law_changes').select('citation, kind, last_act, detected_at').neq('kind', 'new').order('detected_at', { ascending: false }).limit(25),
  ]);
  const queue = await getState('queue', []);
  const byScope = [];
  for (const s of SCOPE) {
    let q = supabase.from('law_articles').select('citation', { count: 'exact', head: true }).eq('code', s.code).eq('breadcrumb', s.name);
    const { count } = await q;
    byScope.push({ name: s.name, count: count || 0 });
  }
  const [{ count: chunks }, { count: linkedChunks }, { count: indexed }] = await Promise.all([
    supabase.from('template_chunks').select('paragraph_index', { count: 'exact', head: true }),
    supabase.from('template_chunks').select('paragraph_index', { count: 'exact', head: true }).neq('laws', '{}'),
    supabase.from('template_index_state').select('template_name', { count: 'exact', head: true }),
  ]).catch(() => [{}, {}, {}]);
  return {
    total: total || 0,
    repealed: repealed || 0,
    byScope,
    lastRun,
    queued: queue.length,
    roots,
    recentChanges: changes || [],
    templateIndex: { templates: indexed || 0, paragraphs: chunks || 0, linked: linkedChunks || 0 },
    referenced: (await supabase.from('law_articles').select('citation', { count: 'exact', head: true }).eq('in_scope', false)).count || 0,
    wanted: Object.keys(await getState('wanted', {})).length,
  };
}

/** What our server sees on a legis.la.gov page and how the reader reads it. */
async function peek(url) {
  if (!/^https?:\/\/(www\.)?legis\.la\.gov\//i.test(url || '')) {
    const e = new Error('Paste a legis.la.gov link.');
    e.status = 400;
    throw e;
  }
  const id = docIdOf(url);
  const target = id && /\/Law(?:Print)?\.aspx/i.test(url) ? printUrl(id) : url;
  let html;
  try {
    html = await get(target);
  } catch (e) {
    return { url: target, error: e.message };
  }
  if (html === null) return { url: target, error: 'Not found (404)' };
  const parsed = parseLaw(html, null);
  const links = linksIn(html, target);
  return {
    url: target,
    read: parsed && !parsed.otherCode ? { citation: cite(parsed.code, parsed.number, parsed.title), heading: parsed.heading, lastAct: parsed.lastAct, status: parsed.status, inScope: inScope(parsed.code, parsed.number, parsed.title) } : parsed,
    text: pageText(html).slice(0, 2500),
    links: { articles: links.articles.length, contents: links.tocs.slice(0, 20) },
  };
}

async function addRoot(url, code, email) {
  need();
  if (!/^https?:\/\/(www\.)?legis\.la\.gov\//i.test(url || '')) {
    const e = new Error('Paste a legis.la.gov link.');
    e.status = 400;
    throw e;
  }
  const roots = await getState('roots', []);
  if (!roots.some((r) => r.url === url)) roots.push({ url, code: code === 'RS' ? 'RS' : 'CC', addedBy: email, at: now() });
  await setState('roots', roots);
  // Visit it on the next run.
  const queue = await getState('queue', []);
  const id = /\/Law(?:Print)?\.aspx\?d=\d+/i.test(url) ? docIdOf(url) : null;
  queue.unshift(id ? { id, hint: code } : { toc: url, hint: code });
  await setState('queue', queue);
  return roots;
}

module.exports = {
  SCOPE,
  crawl,
  enrich,
  search,
  getArticles,
  forAI,
  status,
  addRoot,
  peek,
  citationsIn,
  request,
  missingOf,
  parseCitation,
  MAX_REF_DEPTH,
  _internal: { want, resolveWanted, parseLaw, linksIn, crossRefs, definitionsIn, inScope, parseCitation, pageText, SiteError, get, printUrl },
};
