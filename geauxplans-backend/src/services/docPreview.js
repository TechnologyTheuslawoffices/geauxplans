/**
 * Live, locked document preview for the Fill Now tools (/fill-now/*).
 *
 * The Fill Now tools are the paid plans' own interview, opened before payment.
 * As the visitor answers, this drafts one document of their plan with the same
 * engine, mapping and templates as a paid order, so the wording is exactly what
 * they will buy. What reaches the browser is deliberately incomplete, and that
 * is enforced HERE, not in the page: the full document never leaves the server.
 *
 *  - every second page is locked (except the page the visitor is filling in):
 *    only its headings are sent;
 *  - on open pages, every third passage of standard wording is replaced by
 *    same-length placeholder text before it is sent;
 *  - the visitor's own answers (names, places) are never hidden.
 */

const { transformFormDataToKnackly, appNameForFormType } = require('./knacklyMapping');
const { loadEngine } = require('./localDocgen');
const { applyReleasedTemplates } = require('./docTemplates');

/** The plans a Fill Now tool can be, and the document behind each preview tab. */
const PLAN_DOCS = {
  powerOfAttorneyForm: { fpoa: ['ClientFPOA'], hcpoa: ['ClientHPOATemplate'], hcd: ['ClientHCD'] },
  willBasedEstatePlan: { will: ['ClientSimpleWill'], fpoa: ['ClientFPOA'], hcpoa: ['ClientHPOATemplate'], hcd: ['ClientHCD'] },
  trustBasedEstatePlanSolo: {
    trust: ['GeauxSingleTrust'], will: ['ClientPourover'],
    fpoa: ['ClientFPOA'], hcpoa: ['ClientHPOATemplate'], hcd: ['ClientHCD'],
  },
};
PLAN_DOCS.powerOfAttorneyForm2Person = PLAN_DOCS.powerOfAttorneyForm;
PLAN_DOCS.willBasedEstatePlan2Person = PLAN_DOCS.willBasedEstatePlan;
PLAN_DOCS.trustBasedEstatePlan2Person = { ...PLAN_DOCS.trustBasedEstatePlanSolo, trust: ['GeauxJointTrust'] };

/** Characters of body text per preview page, roughly one printed page. */
const PAGE_BUDGET = 2600;

// ---------------------------------------------------------------------------
// DOCX → blocks
// ---------------------------------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(parseInt(e[1] === 'x' ? e.slice(2) : e.slice(1), e[1] === 'x' ? 16 : 10));
    return ENTITIES[e.toLowerCase()] || m;
  });

function paragraphText(xml) {
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) out += decode(m[1]);
    else out += m[0].startsWith('<w:tab') ? ' ' : (/w:type="page"/.test(m[0]) ? '' : ' ');
  }
  return out.replace(/\s+/g, ' ').trim();
}

function paragraphBlock(xml) {
  const text = paragraphText(xml);
  const pageBreak = /<w:br [^>]*w:type="page"/.test(xml) || /<w:pageBreakBefore(?:\/>|\s)/.test(xml);
  if (!text) return pageBreak ? { kind: 'break' } : null;
  const style = (xml.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || '';
  if (/^TOC/i.test(style) || /^table of contents$/i.test(text)) return null;
  let kind = 'para';
  if (/ScriptforTitle|ClientName$/.test(style)) kind = 'title';
  else if (/Article|Heading/.test(style) && text.length < 90) kind = 'heading';
  return { kind, style, text, pageBreak };
}

/** Body children in order: paragraphs and tables (tables are not nested in our templates). */
function docBlocks(documentXml) {
  const body = (documentXml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || '';
  const blocks = [];
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g;
  let m;
  while ((m = re.exec(body))) {
    const xml = m[0];
    if (xml.startsWith('<w:tbl>')) {
      const rows = (xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map((tr) =>
        (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map((tc) =>
          (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(paragraphText).filter(Boolean).join(' ')
        )
      ).filter((r) => r.some(Boolean));
      if (!rows.length) continue;
      // The templates repeat a one-row table per list item; join them.
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'table' && prev.rows[0].length === rows[0].length) prev.rows.push(...rows);
      else blocks.push({ kind: 'table', rows });
    } else {
      const b = paragraphBlock(xml);
      if (b) blocks.push(b);
    }
  }
  return blocks;
}

/**
 * Drops the cover page and table of contents: the will proper starts at the
 * title block ("Last Will and Testament / of / name") right before Article One.
 */
function bodyOnly(blocks) {
  const firstArticle = blocks.findIndex((b) => /Article/.test(b.style || ''));
  if (firstArticle < 0) return blocks;
  // Back up over the one title group ("Last Will and Testament", "of", name)
  // that heads the body; the cover and contents pages carry copies of it.
  let start = firstArticle;
  while (start > 0 && blocks[start - 1].kind === 'title') {
    start--;
    if (/^last will/i.test(blocks[start].text)) break;
  }
  return blocks.slice(start).map((b, i) => (i === 0 ? { ...b, pageBreak: false } : b));
}

function paginate(blocks) {
  const pages = [];
  let current = [];
  let used = 0;
  const flush = () => {
    if (current.length) pages.push(current);
    current = [];
    used = 0;
  };
  for (const b of blocks) {
    if (b.kind === 'break') { if (pages.length || current.length) flush(); continue; }
    if (b.pageBreak && current.length) flush();
    const size = b.kind === 'table'
      ? b.rows.reduce((n, r) => n + r.join(' ').length + 60, 0)
      : b.text.length + (b.kind === 'para' ? 80 : 120);
    // Keep a heading with the paragraph after it.
    if (used + size > PAGE_BUDGET && current.length && current[current.length - 1].kind !== 'heading') flush();
    current.push(b);
    used += size;
  }
  flush();
  return pages;
}

// ---------------------------------------------------------------------------
// The visitor's answers
// ---------------------------------------------------------------------------

/** Choice values that also occur as ordinary words; never treated as answers. */
const NOT_ANSWERS = new Set([
  'yes', 'no', 'true', 'false', 'none', 'male', 'female', 'joint', 'client', 'spouse', 'outright', 'in trust',
  'louisiana', 'other', 'individual', 'an individual person', 'principal', 'immediate', 'springing',
]);

/** Answer fields that hold names and places, the things the documents print. */
const ANSWER_KEYS = /name|surname|city|parish|street|recipient|executor|guardian|agent|trustee|beneficiar|successor/i;

/**
 * The names and places the visitor typed or picked, so their own answers are
 * never hidden. Choice values ("Yes", "son") and long free text are left out:
 * matching them would unmask template wording around them.
 */
function answerStrings(formData) {
  const out = new Set();
  const walk = (v, key, depth) => {
    if (depth > 6 || v == null) return;
    if (typeof v === 'string') {
      const s = v.replace(/\s+/g, ' ').trim();
      if (ANSWER_KEYS.test(key) && s.length > 2 && s.length <= 80 && /[A-Z0-9]/.test(s) && !NOT_ANSWERS.has(s.toLowerCase())) {
        out.add(s);
      }
      return;
    }
    if (Array.isArray(v)) { v.slice(0, 50).forEach((x) => walk(x, key, depth + 1)); return; }
    if (typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k, depth + 1));
  };
  walk(formData, '', 0);

  // Full names as the documents print them.
  const nameOf = (p) => (p ? [p.first_name, p.middle_name, p.surname, p.suffix].filter(Boolean).join(' ') : '');
  const people = [
    formData.personal_info, formData.spouse_info, ...(formData.children || []),
    ...((formData.people_or_entities_who_will_serve_as_agents || {}).parties || []),
  ];
  people.forEach((p) => { const n = nameOf(p); if (n.length > 1) out.add(n); });
  const parish = formData.personal_info && formData.personal_info.parish;
  if (parish) out.add(`${parish} Parish`);
  return Array.from(out);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function answerPattern(formData) {
  const unique = answerStrings(formData).sort((a, b) => b.length - a.length).slice(0, 300);
  // Whole words only, so "John" never unmasks part of "Johnson's".
  return unique.length ? new RegExp(`(?<![\\w])(${unique.map(escapeRe).join('|')})(?![\\w])`, 'gi') : null;
}

// ---------------------------------------------------------------------------
// The paywall
// ---------------------------------------------------------------------------

/** Placeholder of the same word lengths, so the hidden wording is never sent. */
const mask = (text) => text.split(/\s+/).map((w) => 'x'.repeat(w.length)).join(' ');

function protect(pages, formData, keepOpen) {
  const answers = answerPattern(formData);
  let passage = 0;

  const runsOf = (text) => {
    const pieces = answers ? text.split(answers) : [text];
    const runs = [];
    pieces.forEach((piece, i) => {
      if (!piece) return;
      if (i % 2 === 1) { runs.push({ text: piece, answer: true }); return; }
      // Standard wording, a sentence at a time; every third substantial one is hidden.
      for (const sentence of piece.split(/(?<=[.;:])\s+/)) {
        if (!sentence) continue;
        if (sentence.trim().length >= 12 && ++passage % 3 === 0) runs.push({ text: mask(sentence), blank: true });
        else runs.push({ text: sentence });
        runs.push({ text: ' ' });
      }
    });
    return runs;
  };

  return pages.map((blocks, i) => {
    const number = i + 1;
    const headings = blocks.filter((b) => b.kind === 'heading').map((b) => b.text);
    // The page being filled in stays open; the rest alternate.
    if (number % 2 === 0 && !keepOpen.has(number)) {
      return {
        number,
        locked: true,
        lockedTitle: headings.slice(0, 2).join(' · ') || 'Standard provisions',
        blocks: [],
      };
    }
    return {
      number,
      locked: false,
      blocks: blocks.map((b) => {
        if (b.kind === 'heading') return { kind: 'heading', text: b.text };
        if (b.kind === 'table') {
          return { kind: 'table', head: b.rows[0], rows: b.rows.slice(1).map((r) => r.map((c) => ({ text: c, answer: true }))) };
        }
        if (b.kind === 'title') return { kind: 'title', runs: runsOf(b.text).map((r) => (r.blank ? { text: r.text } : r)) };
        return { kind: 'para', runs: runsOf(b.text) };
      }),
    };
  });
}

/** Headings that hold what each interview page fills in. */
const FOCUS = {
  children: [/^tutorship/i, /^my family/i, /family/i],
  guardians: [/^tutorship/i, /tutor/i],
  executors: [/executor/i],
  will_distribution: [/^residuary distribution/i, /residuary/i],
  trustees: [/trustee/i],
  distribution: [/distribution/i, /residuary/i],
  trust_setup: [/trust/i],
};

function focusPage(rawPages, focus) {
  for (const re of FOCUS[focus] || []) {
    const i = rawPages.findIndex((blocks) =>
      blocks.some((b) => b.kind === 'heading' && re.test(b.text) && !/powers? of/i.test(b.text)));
    if (i >= 0) return i + 1;
  }
  return 1;
}

/**
 * @param {{formType: string, formData: object, doc?: string, focus?: string}} input
 * @returns {Promise<{doc: string, docs: string[], pages: object[], focusPage: number}>}
 */
async function buildDocPreview(input) {
  const { formType, formData } = input || {};
  const plan = PLAN_DOCS[formType];
  if (!plan) throw Object.assign(new Error('Unknown plan'), { status: 400 });
  if (!formData || typeof formData !== 'object' || Array.isArray(formData)) {
    throw Object.assign(new Error('No answers'), { status: 400 });
  }
  const docs = Object.keys(plan);
  const doc = docs.includes(input.doc) ? input.doc : docs[0];
  const templates = plan[doc];

  const record = transformFormDataToKnackly(formData, formType);
  const engine = loadEngine();
  await applyReleasedTemplates(engine);
  const { documents, errors } = await engine.generateDocuments({
    appName: appNameForFormType(formType),
    data: record,
    onlyDocs: (name) => templates.includes(name),
  });
  const file = (documents || [])[0];
  if (!file) throw new Error(`Nothing drafted: ${(errors || []).join('; ') || 'unknown reason'}`);

  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(file.buffer);
  const xml = await zip.file('word/document.xml').async('string');
  const rawPages = paginate(bodyOnly(docBlocks(xml)));
  const focus = focusPage(rawPages, input.focus);
  return { doc, docs, pages: protect(rawPages, formData, new Set([focus])), focusPage: focus };
}

module.exports = { buildDocPreview, PLAN_DOCS };
