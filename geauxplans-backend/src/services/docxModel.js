/**
 * A working model of a Word template's body, for the template editor and the AI
 * drafter (services/lawWatch.js).
 *
 *  - readDocument: every block (paragraph or table) with the formatting the
 *    editor's Word preview needs: style, heading level, alignment, indents,
 *    list numbers and run formatting.
 *  - applyEdits: replace, insert or delete paragraphs while keeping the Word
 *    formatting of the words that stay, and every Word field (cross-references,
 *    page references), hyperlink and bookmark exactly where it was.
 *  - redline: the same edits as real Word tracked changes, with comments.
 *  - compareDocuments: paragraph-by-paragraph differences between two files.
 *
 * Paragraph numbers are positions in word/document.xml in document order,
 * counted with the same pattern everywhere, so an index means the same
 * paragraph to every function here.
 *
 * A paragraph's text is the concatenation of its w:t text, tabs (\t) and line
 * breaks (\n), including the visible result of Word fields and hyperlink text.
 */

const PizZip = require('pizzip');

const PARAGRAPH = /<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g;
const BODY_BLOCK = /<w:tbl[\s>][\s\S]*?<\/w:tbl>|<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g;

const err = (message, status = 422) => Object.assign(new Error(message), { status });

const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ─── Reading a paragraph ──────────────────────────────────────────────────────

/** Text of any XML fragment: w:t, tabs and breaks, in order. */
function fragmentText(xml) {
  let text = '';
  const piece = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:t\s*\/>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>|<w:cr\/>/g;
  let m;
  while ((m = piece.exec(xml))) {
    if (m[1] !== undefined) text += decode(m[1]);
    else if (m[0].startsWith('<w:tab')) text += '\t';
    else if (m[0].startsWith('<w:br') || m[0] === '<w:cr/>') text += '\n';
  }
  return text;
}

/**
 * Split an XML fragment into its top-level elements. Each item is the element's
 * full markup and its tag name.
 */
function children(xml) {
  const out = [];
  let i = 0;
  while (i < xml.length) {
    const start = xml.indexOf('<', i);
    if (start < 0) break;
    const head = xml.slice(start).match(/^<([\w:]+)[^>]*?(\/?)>/);
    if (!head) {
      i = start + 1;
      continue;
    }
    const name = head[1];
    if (head[2] === '/') {
      out.push({ name, xml: head[0] });
      i = start + head[0].length;
      continue;
    }
    // Find the matching close tag, counting nested elements of the same name.
    const open = new RegExp(`<${name}(?=[\\s>/])[^>]*?(/?)>|</${name}>`, 'g');
    open.lastIndex = start;
    let depth = 0;
    let end = -1;
    let m;
    while ((m = open.exec(xml))) {
      if (m[0].startsWith('</')) depth -= 1;
      else if (m[1] !== '/') depth += 1;
      if (depth === 0) {
        end = open.lastIndex;
        break;
      }
    }
    if (end < 0) end = xml.length;
    out.push({ name, xml: xml.slice(start, end) });
    i = end;
  }
  return out;
}

const SIMPLE_RUN_CONTENT = /^(?:<w:rPr>[\s\S]*?<\/w:rPr>)?(?:<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:t\s*\/>|<w:tab\/>|<w:br\/>|<w:cr\/>|<w:lastRenderedPageBreak\/>|<w:softHyphen\/>|<w:noBreakHyphen\/>)*$/;

function runInner(runXml) {
  return runXml.replace(/^<w:r(?=[\s>])[^>]*>/, '').replace(/<\/w:r>$/, '');
}

const runProps = (runXml) => (runInner(runXml).match(/^<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];

/**
 * A paragraph as: its opening tag, its properties, and a list of items —
 *   { type: 'char', ch, rPr }  one character of plain run text
 *   { type: 'atom', xml, text } anything else, kept whole: a Word field (from
 *     its begin to its end mark, result text included), a hyperlink, a bookmark,
 *     a picture. `text` is what it shows (often '').
 */
function parseParagraph(pXml) {
  const open = pXml.match(/^<w:p(?=[\s>])[^>]*>/)[0];
  let inner = pXml.slice(open.length, pXml.length - '</w:p>'.length);
  const pPrMatch = inner.match(/^<w:pPr>[\s\S]*?<\/w:pPr>/);
  const pPr = pPrMatch ? pPrMatch[0] : '';
  inner = inner.slice(pPr.length);

  // Text boxes and other drawings hold paragraphs of their own; the pattern that
  // finds paragraphs cannot tell where such a paragraph ends, so it is kept whole.
  if (/<w:txbxContent|<mc:AlternateContent/.test(inner)) {
    return { open, pPr, items: [{ type: 'atom', xml: inner, text: fragmentText(inner) }], locked: true };
  }

  const items = [];
  const kids = children(inner);
  for (let k = 0; k < kids.length; k++) {
    const kid = kids[k];
    if (kid.name === 'w:r' && /<w:fldChar[^>]*w:fldCharType="begin"/.test(kid.xml)) {
      // A complex field: everything up to its matching end mark is one atom.
      let depth = 0;
      let xml = '';
      let j = k;
      for (; j < kids.length; j++) {
        const part = kids[j].xml;
        xml += part;
        depth += (part.match(/w:fldCharType="begin"/g) || []).length;
        depth -= (part.match(/w:fldCharType="end"/g) || []).length;
        if (depth <= 0) break;
      }
      // Shown text is the result: what follows the "separate" mark.
      const sep = xml.search(/w:fldCharType="separate"/);
      const text = sep >= 0 ? fragmentText(xml.slice(sep)) : '';
      items.push({ type: 'atom', xml, text });
      k = j;
      continue;
    }
    if (kid.name === 'w:r' && SIMPLE_RUN_CONTENT.test(runInner(kid.xml))) {
      const rPr = runProps(kid.xml);
      for (const ch of fragmentText(kid.xml)) items.push({ type: 'char', ch, rPr });
      continue;
    }
    if (kid.name === 'w:proofErr') continue; // spelling marks: safe to drop
    items.push({ type: 'atom', xml: kid.xml, text: fragmentText(kid.xml) });
  }
  return { open, pPr, items };
}

const itemsText = (items) => items.map((it) => (it.type === 'char' ? it.ch : it.text)).join('');

function paragraphText(pXml) {
  return fragmentText(pXml);
}

// ─── Run formatting ───────────────────────────────────────────────────────────

function onOff(rPr, tag) {
  const m = rPr.match(new RegExp(`<w:${tag}(\\s[^>]*)?/>`));
  if (!m) return false;
  const val = (m[1] || '').match(/w:val="([^"]*)"/);
  return !val || !['0', 'false', 'off'].includes(val[1]);
}

function runFormat(rPr) {
  const f = {};
  if (onOff(rPr, 'b')) f.b = true;
  if (onOff(rPr, 'i')) f.i = true;
  const u = rPr.match(/<w:u\s+w:val="([^"]*)"/);
  if (u && u[1] !== 'none') f.u = true;
  if (onOff(rPr, 'caps')) f.caps = true;
  if (onOff(rPr, 'smallCaps')) f.smallCaps = true;
  if (onOff(rPr, 'strike')) f.strike = true;
  const sz = rPr.match(/<w:sz\s+w:val="(\d+)"/);
  if (sz) f.size = Number(sz[1]) / 2;
  return f;
}

// ─── Rewriting text while keeping formatting ──────────────────────────────────

// Words and spaces; a {[field]} is always one token, so a moved or kept field is
// never shown as half struck out ("EstateAppTF &&" as loose words).
const tokens = (s) => s.match(/\{\[[\s\S]*?\]\}|\s+|[^\s{]+|\{/g) || [];

/** Word-level LCS diff of two strings: [{ kind: 'same'|'del'|'add', text }]. */
function diffText(before, after) {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  const ta = tokens(before);
  const tb = tokens(after);
  // Common start and end are kept as they are; only the middle is diffed.
  let pre = 0;
  while (pre < ta.length && pre < tb.length && ta[pre] === tb[pre]) pre++;
  let post = 0;
  while (post < ta.length - pre && post < tb.length - pre && ta[ta.length - 1 - post] === tb[tb.length - 1 - post]) post++;
  const head = ta.slice(0, pre).join('');
  const tail = ta.slice(ta.length - post).join('');
  const a = ta.slice(pre, ta.length - post);
  const b = tb.slice(pre, tb.length - post);
  const n = a.length;
  const m = b.length;
  const wrap = (middle) => [
    ...(head ? [{ kind: 'same', text: head }] : []),
    ...middle,
    ...(tail ? [{ kind: 'same', text: tail }] : []),
  ];
  if (n * m > 4000000) {
    return wrap([
      ...(a.length ? [{ kind: 'del', text: a.join('') }] : []),
      ...(b.length ? [{ kind: 'add', text: b.join('') }] : []),
    ]);
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  const push = (kind, text) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a[i++]);
    else push('add', b[j++]);
  }
  while (i < n) push('del', a[i++]);
  while (j < m) push('add', b[j++]);
  return wrap(out);
}

/**
 * Lay new text over one stretch of old items (chars and zero-width atoms) and
 * return the output items, each char marked rev: null | 'ins' | 'del'.
 * Kept words keep their formatting; new words take the formatting of the text
 * just before them.
 */
function overlaySegment(oldItems, newText, fallbackRPr) {
  const oldChars = [];
  const zeroAt = new Map(); // old char position -> zero-width atoms before it
  for (const it of oldItems) {
    if (it.type === 'char') oldChars.push(it);
    else {
      const at = oldChars.length;
      if (!zeroAt.has(at)) zeroAt.set(at, []);
      zeroAt.get(at).push(it);
    }
  }
  const oldText = oldChars.map((c) => c.ch).join('');
  const out = [];
  let oi = 0;
  let lastRPr = oldChars[0]?.rPr ?? fallbackRPr;
  const flushZero = (pos) => {
    if (zeroAt.has(pos)) {
      out.push(...zeroAt.get(pos));
      zeroAt.delete(pos);
    }
  };
  for (const piece of diffText(oldText, newText)) {
    if (piece.kind === 'add') {
      const rPr = lastRPr ?? oldChars[oi]?.rPr ?? fallbackRPr;
      for (const ch of piece.text) out.push({ type: 'char', ch, rPr, rev: 'ins' });
      continue;
    }
    for (let k = 0; k < piece.text.length; k++) {
      flushZero(oi);
      const c = oldChars[oi++];
      lastRPr = c.rPr;
      out.push({ type: 'char', ch: c.ch, rPr: c.rPr, rev: piece.kind === 'del' ? 'del' : null });
    }
  }
  flushZero(oi);
  for (const rest of zeroAt.values()) out.push(...rest);
  return out;
}

/**
 * Old paragraph items + new text → output items. Atoms that show text (fields,
 * hyperlinks) must still appear, in the same order, in the new text; they are
 * kept byte for byte and the text between them is diffed piece by piece.
 */
function overlayParagraph(items, newText) {
  const segments = [[]];
  const anchors = [];
  for (const it of items) {
    if (it.type === 'atom' && it.text) {
      anchors.push(it);
      segments.push([]);
    } else segments[segments.length - 1].push(it);
  }
  const fallback = items.find((it) => it.type === 'char')?.rPr || '';
  const newPieces = [];
  let cursor = 0;
  for (const a of anchors) {
    const at = newText.indexOf(a.text, cursor);
    if (at < 0) {
      throw err(`The new wording drops or changes "${a.text.trim().slice(0, 60)}", which is a Word field or link. Keep it as it is.`);
    }
    newPieces.push(newText.slice(cursor, at));
    cursor = at + a.text.length;
  }
  newPieces.push(newText.slice(cursor));

  const out = [];
  segments.forEach((seg, s) => {
    out.push(...overlaySegment(seg, newPieces[s], fallback));
    if (s < anchors.length) out.push({ ...anchors[s], rev: null });
  });
  return out;
}

function runContent(text, deleted) {
  const tag = deleted ? 'w:delText' : 'w:t';
  return text
    .split('\n')
    .map((line) =>
      line
        .split('\t')
        .map((part) => (part ? `<${tag} xml:space="preserve">${encode(part)}</${tag}>` : ''))
        .join('<w:tab/>')
    )
    .join('<w:br/>');
}

/** Output items → paragraph body XML. `rev` gives tracked-change markup. */
function emitItems(items, rev) {
  let xml = '';
  let i = 0;
  while (i < items.length) {
    const it = items[i];
    if (it.type === 'atom') {
      xml += it.xml;
      i++;
      continue;
    }
    if (it.rev === 'del' && !rev) {
      i++;
      continue;
    }
    let text = '';
    let j = i;
    while (j < items.length && items[j].type === 'char' && items[j].rPr === it.rPr && items[j].rev === it.rev) {
      text += items[j].ch;
      j++;
    }
    const run = `<w:r>${it.rPr}${runContent(text, it.rev === 'del' && rev)}</w:r>`;
    if (rev && it.rev === 'ins') xml += `<w:ins w:id="${rev.id()}" w:author="${encode(rev.author)}" w:date="${rev.date}">${run}</w:ins>`;
    else if (rev && it.rev === 'del') xml += `<w:del w:id="${rev.id()}" w:author="${encode(rev.author)}" w:date="${rev.date}">${run}</w:del>`;
    else xml += run;
    i = j;
  }
  return xml;
}

/** Paragraph properties for a new paragraph copied from `pPr`: no section break, no tracked marks. */
const cleanPPr = (pPr) => pPr.replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/g, '').replace(/<w:pPrChange[\s\S]*?<\/w:pPrChange>/g, '');

/** Mark a paragraph's own mark as inserted or deleted (needed for whole-paragraph changes). */
function markParagraph(pPr, mark) {
  if (!pPr) return `<w:pPr><w:rPr>${mark}</w:rPr></w:pPr>`;
  if (/<w:rPr>/.test(pPr)) return pPr.replace(/<w:rPr>/, `<w:rPr>${mark}`);
  return pPr.replace(/(<w:sectPr|<w:pPrChange|<\/w:pPr>)/, `<w:rPr>${mark}</w:rPr>$1`);
}

// ─── Reading the whole document ───────────────────────────────────────────────

function openDoc(buffer) {
  const zip = new PizZip(buffer);
  const file = zip.file('word/document.xml');
  if (!file) throw err('That file has no document body.');
  return { zip, xml: file.asText() };
}

function paragraphsOf(buffer) {
  const { xml } = openDoc(buffer);
  return (xml.match(PARAGRAPH) || []).map((p, index) => ({ index, text: paragraphText(p) }));
}

/** styles.xml: style id → { name, outline level, numbering, basedOn, bold }. */
function readStyles(zip) {
  const xml = zip.file('word/styles.xml')?.asText() || '';
  const styles = new Map();
  for (const s of xml.match(/<w:style\b[\s\S]*?<\/w:style>/g) || []) {
    const id = (s.match(/w:styleId="([^"]+)"/) || [])[1];
    if (!id) continue;
    const name = ((s.match(/<w:name w:val="([^"]+)"/) || [])[1] || id).toLowerCase();
    const outline = s.match(/<w:outlineLvl w:val="(\d+)"/);
    const numId = s.match(/<w:numId w:val="(\d+)"/);
    const ilvl = s.match(/<w:ilvl w:val="(\d+)"/);
    const basedOn = (s.match(/<w:basedOn w:val="([^"]+)"/) || [])[1] || null;
    const jc = (s.match(/<w:jc w:val="([^"]+)"/) || [])[1] || null;
    const rPr = (s.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    styles.set(id, {
      name,
      outline: outline ? Number(outline[1]) : null,
      num: numId ? { numId: numId[1], ilvl: ilvl ? Number(ilvl[1]) : 0 } : null,
      basedOn,
      jc,
      format: runFormat(rPr),
    });
  }
  return styles;
}

function styleChain(styles, id) {
  const chain = [];
  const seen = new Set();
  let cur = id;
  while (cur && styles.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    chain.push(styles.get(cur));
    cur = styles.get(cur).basedOn;
  }
  return chain;
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const ORD = { One: 'First', Two: 'Second', Three: 'Third', Five: 'Fifth', Eight: 'Eighth', Nine: 'Ninth', Twelve: 'Twelfth' };

function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  return String(n);
}

function ordinalWords(n) {
  const w = words(n);
  const parts = w.split('-');
  const last = parts.pop();
  const ord = ORD[last] || (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return [...parts, ord].join('-');
}

function formatNumber(n, fmt) {
  switch (fmt) {
    case 'lowerLetter':
    case 'upperLetter': {
      const letter = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
      return fmt === 'upperLetter' ? letter.toUpperCase() : letter;
    }
    case 'lowerRoman':
    case 'upperRoman': {
      let r = '';
      let v = n;
      for (const [k, s] of ROMAN) while (v >= k) { r += s; v -= k; }
      return fmt === 'upperRoman' ? r.toUpperCase() : r;
    }
    case 'cardinalText':
      return words(n);
    case 'ordinalText':
      return ordinalWords(n);
    case 'ordinal':
      return `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n);
    case 'none':
      return '';
    default:
      return String(n);
  }
}

/** numbering.xml → a function giving each numbered paragraph its label ("1.", "(a)", "Article One"). */
function numberer(zip) {
  const xml = zip.file('word/numbering.xml')?.asText() || '';
  const abstract = new Map();
  for (const a of xml.match(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g) || []) {
    const id = (a.match(/w:abstractNumId="(\d+)"/) || [])[1];
    const levels = new Map();
    for (const l of a.match(/<w:lvl\b[\s\S]*?<\/w:lvl>/g) || []) {
      const ilvl = Number((l.match(/w:ilvl="(\d+)"/) || [])[1] || 0);
      levels.set(ilvl, {
        start: Number((l.match(/<w:start w:val="(\d+)"/) || [])[1] || 1),
        fmt: (l.match(/<w:numFmt w:val="([^"]+)"/) || [])[1] || 'decimal',
        text: (l.match(/<w:lvlText w:val="([^"]*)"/) || [])[1] ?? '',
      });
    }
    abstract.set(id, levels);
  }
  const nums = new Map();
  for (const n of xml.match(/<w:num\b[\s\S]*?<\/w:num>/g) || []) {
    const id = (n.match(/w:numId="(\d+)"/) || [])[1];
    nums.set(id, (n.match(/<w:abstractNumId w:val="(\d+)"/) || [])[1]);
  }
  const counters = new Map(); // abstract id -> counts per level
  return (numId, ilvl) => {
    if (!numId || numId === '0') return null;
    const absId = nums.get(numId);
    const levels = abstract.get(absId);
    if (!levels) return null;
    const lvl = levels.get(ilvl);
    if (!lvl) return null;
    const counts = counters.get(absId) || [];
    counts[ilvl] = counts[ilvl] === undefined ? lvl.start : counts[ilvl] + 1;
    for (let d = ilvl + 1; d < 9; d++) counts[d] = undefined;
    counters.set(absId, counts);
    if (lvl.fmt === 'bullet') return '•';
    return decode(lvl.text).replace(/%(\d)/g, (_, d) => {
      const level = Number(d) - 1;
      const info = levels.get(level);
      const value = counts[level] ?? info?.start ?? 1;
      return formatNumber(value, level === ilvl ? lvl.fmt : info?.fmt || 'decimal');
    });
  };
}

const twipsToPx = (t) => Math.round(Number(t) / 15);

function describeParagraph(pXml, index, styles, number) {
  const { pPr, items } = parseParagraph(pXml);
  const styleId = (pPr.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || null;
  const chain = styleChain(styles, styleId);
  const name = chain[0]?.name || '';
  let level = null;
  const outline = pPr.match(/<w:outlineLvl w:val="(\d+)"/);
  const styleOutline = chain.find((s) => s.outline !== null)?.outline;
  if (outline) level = Number(outline[1]);
  else if (styleOutline !== undefined && styleOutline !== null) level = styleOutline;
  else if (/^heading (\d)/.test(name)) level = Number(name.match(/^heading (\d)/)[1]) - 1;
  if (name === 'title') level = 0;
  if (level !== null && level > 5) level = null;

  const align = (pPr.match(/<w:jc w:val="([^"]+)"/) || [])[1] || chain.find((s) => s.jc)?.jc || null;
  const ind = pPr.match(/<w:ind\b[^>]*\/>/);
  const indent = ind ? twipsToPx((ind[0].match(/w:(?:left|start)="(-?\d+)"/) || [])[1] || 0) : 0;
  const firstLine = ind
    ? twipsToPx((ind[0].match(/w:firstLine="(\d+)"/) || [])[1] || 0) - twipsToPx((ind[0].match(/w:hanging="(\d+)"/) || [])[1] || 0)
    : 0;

  const pNum = pPr.match(/<w:numPr>[\s\S]*?<\/w:numPr>/);
  let num = null;
  if (pNum) {
    num = {
      numId: (pNum[0].match(/<w:numId w:val="(\d+)"/) || [])[1],
      ilvl: Number((pNum[0].match(/<w:ilvl w:val="(\d+)"/) || [])[1] || 0),
    };
    if (!num.numId) {
      const fromStyle = chain.find((s) => s.num)?.num;
      num.numId = fromStyle?.numId;
    }
  } else {
    num = chain.find((s) => s.num)?.num || null;
  }
  const marker = num ? number(num.numId, num.ilvl) : null;

  const styleFormat = Object.assign({}, ...[...chain].reverse().map((s) => s.format));
  const runs = [];
  for (const it of items) {
    if (it.type === 'atom') {
      if (it.text) runs.push({ text: it.text, ref: true });
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && !last.ref && last.rPr === it.rPr) last.text += it.ch;
    else runs.push({ text: it.ch, rPr: it.rPr });
  }
  for (const r of runs) {
    if (!r.ref) Object.assign(r, { ...styleFormat, ...runFormat(r.rPr) });
    delete r.rPr;
  }
  return {
    type: 'p',
    index,
    text: itemsText(items),
    style: name || null,
    level,
    align,
    indent,
    firstLine,
    marker: marker || null,
    runs,
    toc: /^toc \d/.test(name),
    locked: !!parseParagraph(pXml).locked,
  };
}

/**
 * Every block of the body, in order: paragraphs, and tables of rows of cells of
 * paragraphs, each paragraph with its global index.
 */
function readDocument(buffer) {
  const { zip, xml } = openDoc(buffer);
  const styles = readStyles(zip);
  const number = numberer(zip);
  const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml;
  const blocks = [];
  let index = 0;
  for (const block of body.match(BODY_BLOCK) || []) {
    if (block.startsWith('<w:tbl')) {
      const rows = [];
      for (const tr of block.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || []) {
        const cells = [];
        for (const tc of tr.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || []) {
          const paragraphs = (tc.match(PARAGRAPH) || []).map((p) => describeParagraph(p, index++, styles, number));
          cells.push(paragraphs);
        }
        rows.push(cells);
      }
      // Paragraphs a malformed match skipped still need their numbers.
      const counted = rows.flat(2).length;
      const total = (block.match(PARAGRAPH) || []).length;
      index += total - counted;
      blocks.push({ type: 'table', rows });
    } else {
      blocks.push(describeParagraph(block, index++, styles, number));
    }
  }
  return blocks;
}

// ─── Applying edits ───────────────────────────────────────────────────────────

/**
 * Edits: { kind: 'replace'|'insert_after'|'delete', paragraph_index,
 * original_text, proposed_text }. Each edit's paragraph must still have
 * original_text, or the edit is refused (the template changed under it).
 *
 * With `redline` ({ author(edit), date, comment(edit) }) the changes are written
 * as tracked changes with a comment on each, instead of being applied.
 */
function transform(buffer, edits, redline) {
  const { zip, xml } = openDoc(buffer);
  const byIndex = new Map();
  for (const e of edits) {
    if (!byIndex.has(e.paragraph_index)) byIndex.set(e.paragraph_index, []);
    byIndex.get(e.paragraph_index).push(e);
  }
  let nextId = 900000;
  const id = () => nextId++;
  const comments = [];
  // Our comment numbers start after any comments the template already has.
  const existing = zip.file('word/comments.xml')?.asText() || '';
  const commentBase = Math.max(-1, ...(existing.match(/<w:comment\b[^>]*w:id="(\d+)"/g) || []).map((c) => Number(c.match(/w:id="(\d+)"/)[1]))) + 1;
  const all = xml.match(PARAGRAPH) || [];

  let index = -1;
  const out = xml.replace(PARAGRAPH, (p) => {
    index += 1;
    const mine = byIndex.get(index);
    if (!mine) return p;
    const parsed = parseParagraph(p);
    const text = itemsText(parsed.items);
    if (parsed.locked && mine.some((e) => e.kind !== 'insert_after')) {
      throw err('That paragraph holds a text box or picture; change it in Word instead.');
    }
    for (const e of mine) {
      if (text !== e.original_text) throw err('A paragraph changed since this change was proposed. Open the editor again to refresh.', 409);
    }
    let result = p;
    const replace = mine.find((e) => e.kind === 'replace');
    const del = mine.find((e) => e.kind === 'delete');
    const inserts = mine.filter((e) => e.kind === 'insert_after');

    const rev = redline ? { author: '', date: redline.date, id } : null;
    const commentWrap = (body, e) => {
      if (!redline) return body;
      const cid = commentBase + comments.length;
      comments.push({ id: cid, author: redline.author(e), text: redline.comment(e) });
      return `<w:commentRangeStart w:id="${cid}"/>${body}<w:commentRangeEnd w:id="${cid}"/><w:r><w:commentReference w:id="${cid}"/></w:r>`;
    };

    if (del) {
      if (!redline) {
        if (/\{\[/.test(text)) throw err('That paragraph has merge fields; remove it in Word instead.');
        if (/<w:bookmarkStart/.test(p)) throw err('Other text refers to that paragraph (it has a bookmark); remove it in Word instead.');
        result = '';
      } else {
        rev.author = redline.author(del);
        const items = parsed.items.map((it) => (it.type === 'char' ? { ...it, rev: 'del' } : it));
        result = `${parsed.open}${markParagraph(parsed.pPr, `<w:del w:id="${id()}" w:author="${encode(rev.author)}" w:date="${rev.date}"/>`)}${commentWrap(emitItems(items, rev), del)}</w:p>`;
      }
    } else if (replace) {
      if (rev) rev.author = redline.author(replace);
      const items = overlayParagraph(parsed.items, replace.proposed_text);
      result = `${parsed.open}${parsed.pPr}${commentWrap(emitItems(items, rev), replace)}</w:p>`;
    }

    for (const ins of inserts) {
      // New paragraphs look like the one they follow, unless that is a heading
      // or a table-of-contents line; then like the next paragraph.
      let model = parsed;
      if (/<w:pStyle w:val="(?:Heading|Title|TOC)/i.test(parsed.pPr) && all[index + 1]) model = parseParagraph(all[index + 1]);
      const rPr = model.items.find((it) => it.type === 'char')?.rPr || '';
      const pPr = cleanPPr(model.pPr);
      for (const para of ins.proposed_text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) {
        const items = [...para].map((ch) => ({ type: 'char', ch, rPr, rev: 'ins' }));
        if (redline) {
          rev.author = redline.author(ins);
          const mark = `<w:ins w:id="${id()}" w:author="${encode(rev.author)}" w:date="${rev.date}"/>`;
          result += `<w:p>${markParagraph(pPr, mark)}${commentWrap(emitItems(items, rev), ins)}</w:p>`;
        } else {
          result += `<w:p>${pPr}${emitItems(items.map((it) => ({ ...it, rev: null })), null)}</w:p>`;
        }
      }
    }
    return result;
  });

  // A table cell must keep at least one paragraph.
  const fixed = out.replace(/<w:tc(?=[\s>])[^>]*>[\s\S]*?<\/w:tc>/g, (cell) =>
    /<w:p(?=[\s>/])/.test(cell) ? cell : cell.replace(/<\/w:tc>$/, '<w:p/></w:tc>')
  );
  zip.file('word/document.xml', fixed);
  if (redline && comments.length) addComments(zip, comments, redline.date);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function addComments(zip, comments, date) {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const body = comments
    .map((c) => {
      const paras = c.text
        .split('\n')
        .map((line) => `<w:p><w:r><w:t xml:space="preserve">${encode(line)}</w:t></w:r></w:p>`)
        .join('');
      const initials = c.author.replace(/[^A-Za-z ]/g, '').split(' ').map((w) => w[0] || '').join('').slice(0, 3) || 'GP';
      return `<w:comment w:id="${c.id}" w:author="${encode(c.author)}" w:date="${date}" w:initials="${encode(initials)}">${paras}</w:comment>`;
    })
    .join('');
  const existing = zip.file('word/comments.xml');
  if (existing) {
    // Keep the template's own comments; ours were numbered after them.
    zip.file('word/comments.xml', existing.asText().replace('</w:comments>', `${body}</w:comments>`));
  } else {
    zip.file('word/comments.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}">${body}</w:comments>`);
  }

  const types = zip.file('[Content_Types].xml').asText();
  if (!types.includes('/word/comments.xml')) {
    zip.file(
      '[Content_Types].xml',
      types.replace(
        '</Types>',
        '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'
      )
    );
  }
  const relsPath = 'word/_rels/document.xml.rels';
  const rels = zip.file(relsPath).asText();
  if (!rels.includes('relationships/comments"')) {
    zip.file(
      relsPath,
      rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdGpComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'
      )
    );
  }
}

const applyEdits = (buffer, edits) => transform(buffer, edits, null);

function redline(buffer, edits, { author, comment, date = new Date().toISOString().replace(/\.\d+Z$/, 'Z') }) {
  return transform(buffer, edits, { author, comment, date });
}

// ─── Comparing versions ───────────────────────────────────────────────────────

/**
 * Paragraph-level differences between two files: rows of
 *   { kind: 'same'|'changed'|'added'|'removed', a, b, diff? }
 * where a/b are paragraph texts and `diff` is the word diff of a changed pair.
 * Empty paragraphs are left out.
 */
function compareDocuments(aBuf, bBuf) {
  const a = paragraphsOf(aBuf).filter((p) => p.text.trim());
  const b = paragraphsOf(bBuf).filter((p) => p.text.trim());
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i].text === b[j].text ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const raw = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i].text === b[j].text) {
      raw.push({ kind: 'same', a: a[i].text, b: b[j].text });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) raw.push({ kind: 'removed', a: a[i++].text });
    else raw.push({ kind: 'added', b: b[j++].text });
  }
  while (i < n) raw.push({ kind: 'removed', a: a[i++].text });
  while (j < m) raw.push({ kind: 'added', b: b[j++].text });

  // A removed paragraph directly followed by an added one is usually one paragraph reworded.
  const rows = [];
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k];
    const next = raw[k + 1];
    if (r.kind === 'removed' && next?.kind === 'added') {
      rows.push({ kind: 'changed', a: r.a, b: next.b, diff: diffText(r.a, next.b) });
      k++;
    } else rows.push(r);
  }
  return rows;
}

module.exports = {
  PARAGRAPH,
  paragraphsOf,
  paragraphText,
  parseParagraph,
  itemsText,
  readDocument,
  applyEdits,
  redline,
  compareDocuments,
  diffText,
};
