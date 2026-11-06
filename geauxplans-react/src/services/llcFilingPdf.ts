/**
 * Fills the Louisiana LLC filing packet (see data/laLlcForm.ts) with the
 * visitor's answers. Everything happens in the browser: the template is the
 * state's own PDF served from /public/forms, and nothing is uploaded.
 */

import type { PDFFont } from 'pdf-lib';
import { FORM_PAGES, FORM_PDF_URL, PAGE_HEIGHT, placeFiling, type LlcFilingData } from '../data/laLlcForm';

const MIN_FONT_SIZE = 6;

/** Largest size, down to MIN_FONT_SIZE, at which `text` fits in `maxWidth`. */
export function fitFontSize(text: string, maxWidth: number, size: number, widthAt: (t: string, s: number) => number) {
  let s = size;
  while (s > MIN_FONT_SIZE && widthAt(text, s) > maxWidth) s -= 0.5;
  return s;
}

/** Returns the filled packet. `template` is for tests; the page fetches FORM_PDF_URL. */
export async function buildFilingPdf(data: LlcFilingData, template?: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  // Loaded on demand: pdf-lib is only needed by the few visitors who download.
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  let bytes = template;
  if (!bytes) {
    const res = await fetch(FORM_PDF_URL);
    if (!res.ok) throw new Error(`Form template failed to load (${res.status})`);
    bytes = await res.arrayBuffer();
  }

  const pdf = await PDFDocument.load(bytes);
  const font: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();

  for (const item of placeFiling(data)) {
    const page = pages[FORM_PAGES.find(p => p.key === item.page)!.pdfIndex];
    const size = fitFontSize(item.text, item.maxWidth, item.size, (t, s) => font.widthOfTextAtSize(t, s));
    page.drawText(item.text, {
      x: item.x,
      y: PAGE_HEIGHT - item.y,
      size,
      font,
      color: rgb(0.05, 0.05, 0.45),
    });
  }

  pdf.setTitle(`${data.llcName || 'LLC'} - Louisiana Articles of Organization`);
  return pdf.save();
}
