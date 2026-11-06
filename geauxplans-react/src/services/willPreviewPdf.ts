/**
 * Renders the disrupted will preview (data/willPreview.ts) as a PDF, in the
 * browser. Locked pages and blanked wording carry over from the preview, and
 * every page is stamped as a preview so it can't pass for a signable will.
 */

import type { PDFFont, PDFPage, RGB } from 'pdf-lib';
import { buildWill, type Block, type Run, type WillData } from '../data/willPreview';

const W = 612;
const H = 792;
const MARGIN = 72;
const BODY = 11;
const LEADING = 15;

export async function buildWillPreviewPdf(data: WillData): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb, degrees } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const serifBold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.1);
  const answerInk = rgb(0.05, 0.05, 0.6);
  const barColor = rgb(0.82, 0.83, 0.88);

  const pages = buildWill(data);

  const stamp = (page: PDFPage) => {
    page.drawText('PREVIEW - NOT VALID FOR SIGNING', {
      x: 120, y: 260, size: 34, font: sans, color: rgb(0.85, 0.2, 0.2), opacity: 0.16, rotate: degrees(40),
    });
    page.drawText('GeauxPlans will preview. Finish your plan at geauxplans.com to receive your signable will.', {
      x: MARGIN, y: 36, size: 8, font: serif, color: rgb(0.45, 0.45, 0.45),
    });
  };

  for (const p of pages) {
    const page = pdf.addPage([W, H]);
    page.drawText(`Page ${p.number} of ${pages.length}`, { x: W - MARGIN - 60, y: 36, size: 8, font: serif, color: rgb(0.45, 0.45, 0.45) });

    if (p.locked) {
      // Faint ruled bars suggest a full page of text without giving any of it away.
      for (let y = H - MARGIN; y > 120; y -= LEADING * 1.4) {
        const width = (W - MARGIN * 2) * (0.6 + ((y * 7) % 40) / 100);
        page.drawRectangle({ x: MARGIN, y, width, height: 6, color: rgb(0.93, 0.93, 0.95) });
      }
      page.drawRectangle({ x: 126, y: 330, width: 360, height: 120, color: rgb(1, 1, 1), borderColor: barColor, borderWidth: 1 });
      const lines = [`Page ${p.number} is locked`, p.lockedTitle || '', 'Included in your finished will'];
      lines.forEach((line, i) => {
        const font = i === 0 ? sans : serif;
        const size = i === 0 ? 15 : 11;
        const width = font.widthOfTextAtSize(line, size);
        page.drawText(line, { x: (W - width) / 2, y: 418 - i * 26, size, font, color: ink });
      });
      stamp(page);
      continue;
    }

    let y = H - MARGIN;
    for (const block of p.blocks) {
      y = drawBlock(page, block, y, { serif, serifBold, ink, answerInk, barColor });
    }
    stamp(page);
  }

  pdf.setTitle(`Will preview - ${data.fullName || 'GeauxPlans'}`);
  return pdf.save();
}

interface Fonts {
  serif: PDFFont;
  serifBold: PDFFont;
  ink: RGB;
  answerInk: RGB;
  barColor: RGB;
}

/** Lays out mixed runs word by word, wrapping at the margin. Returns the next y. */
function drawRuns(page: PDFPage, runs: Run[], y: number, f: Fonts, size = BODY, center = false): number {
  const maxX = W - MARGIN;
  type Word = { text: string; run: Run };
  const words: Word[] = runs.flatMap(run => run.text.split(/(?<=\s)/).filter(Boolean).map(text => ({ text, run })));
  const fontFor = (r: Run) => (r.answer ? f.serifBold : f.serif);

  // Break into lines first so a line can be centred.
  const lines: Word[][] = [[]];
  let x = MARGIN;
  for (const w of words) {
    const width = fontFor(w.run).widthOfTextAtSize(w.text, size);
    if (x + width > maxX && lines[lines.length - 1].length) {
      lines.push([]);
      x = MARGIN;
    }
    lines[lines.length - 1].push(w);
    x += width;
  }

  for (const line of lines) {
    const lineWidth = line.reduce((s, w) => s + fontFor(w.run).widthOfTextAtSize(w.text, size), 0);
    let cx = center ? (W - lineWidth) / 2 : MARGIN;
    for (const w of line) {
      const font = fontFor(w.run);
      const width = font.widthOfTextAtSize(w.text, size);
      if (w.run.blank) {
        page.drawRectangle({ x: cx, y: y - 2, width: Math.max(width - 3, 4), height: size - 1, color: f.barColor });
      } else {
        page.drawText(w.text, { x: cx, y, size, font, color: w.run.answer ? f.answerInk : f.ink });
      }
      cx += width;
    }
    y -= size === BODY ? LEADING : size + 6;
  }
  return y;
}

function drawBlock(page: PDFPage, block: Block, y: number, f: Fonts): number {
  switch (block.kind) {
    case 'title':
      return drawRuns(page, block.runs, y, f, 16, true) - 14;
    case 'heading':
      page.drawText(block.text.toUpperCase(), { x: MARGIN, y: y - 6, size: 11, font: f.serifBold, color: f.ink });
      return y - 6 - LEADING - 2;
    case 'para':
      return drawRuns(page, block.runs, y, f) - 8;
    case 'table': {
      const cols = [MARGIN, MARGIN + 250, MARGIN + 390];
      block.head.forEach((h, i) => page.drawText(h, { x: cols[i], y, size: 10, font: f.serifBold, color: f.ink }));
      y -= LEADING;
      for (const row of block.rows) {
        const rowY = y;
        row.forEach((cell, i) => page.drawText(cell.text, { x: cols[i], y: rowY, size: 10.5, font: f.serifBold, color: f.answerInk }));
        y -= LEADING;
      }
      return y - 8;
    }
    case 'signature':
      page.drawLine({ start: { x: W - MARGIN - 230, y: y - 18 }, end: { x: W - MARGIN, y: y - 18 }, thickness: 0.7, color: f.ink });
      page.drawText(block.label, { x: W - MARGIN - 230, y: y - 30, size: 9, font: f.serif, color: f.ink });
      return y - 44;
  }
}
