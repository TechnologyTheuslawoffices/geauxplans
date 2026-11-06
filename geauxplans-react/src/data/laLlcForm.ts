/**
 * Louisiana Secretary of State LLC filing packet (SS365 Rev. 10/26), as used by
 * the free filing tool at /llc/louisiana.
 *
 * The state's PDF has no fillable fields, so every answer is placed by
 * coordinate. This map is the single source of truth for both the live preview
 * (HTML over a page image) and the downloaded PDF (pdf-lib over the original
 * file), so the two can't drift apart.
 *
 * Coordinates are PDF points on a 612 x 792 page, measured from the TOP-LEFT,
 * and `y` is the text baseline, sitting just above the printed blank line.
 * They were measured from the 10/26 revision; if the state republishes the
 * form, re-measure before swapping the file in public/forms.
 */

export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;
export const FORM_PDF_URL = '/forms/la-llc-articles-365.pdf';

/** The three packet pages that take answers. pdfIndex is 0-based. */
export const FORM_PAGES = [
  { key: 'transmittal', pdfIndex: 0, image: '/forms/la-llc-page-1.png', label: 'Transmittal' },
  { key: 'articles', pdfIndex: 1, image: '/forms/la-llc-page-2.png', label: 'Articles of Organization' },
  { key: 'initialReport', pdfIndex: 3, image: '/forms/la-llc-page-4.png', label: 'Initial Report' },
] as const;

export type FormPageKey = typeof FORM_PAGES[number]['key'];

export type ServiceLevel = 'routine' | 'expedite' | 'priority';

export interface LlcPerson {
  name: string;
  address: string;
}

export interface LlcFilingData {
  llcName: string;
  purpose: 'any' | 'limited';
  limitedPurpose: string;
  management: 'member' | 'manager';
  parish: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  officeStreet: string;
  officeCity: string;
  officeZip: string;
  agentIsMe: boolean;
  /**
   * "Protect your privacy. Hire us to file for you." GeauxPlans files the LLC
   * and serves as registered agent, so its Louisiana office goes on public
   * record instead of the visitor's address. The preview shows GeauxPlans in
   * those spots; the real address is added when GeauxPlans files.
   */
  hireUs: boolean;
  agentName: string;
  agentAddress: string;
  /** First members (member-managed) or managers (manager-managed). The form has room for three. */
  people: LlcPerson[];
  serviceLevel: ServiceLevel;
}

export const EMPTY_FILING: LlcFilingData = {
  llcName: '',
  purpose: 'any',
  limitedPurpose: '',
  management: 'member',
  parish: '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  street: '',
  city: '',
  state: 'LA',
  zip: '',
  officeStreet: '',
  officeCity: '',
  officeZip: '',
  agentIsMe: true,
  hireUs: false,
  agentName: '',
  agentAddress: '',
  people: [{ name: '', address: '' }],
  serviceLevel: 'routine',
};

/** One piece of text placed on a form page. */
export interface PlacedText {
  id: string;
  page: FormPageKey;
  text: string;
  x: number;
  y: number;
  /** The blank's width in points; longer text is shrunk to fit. */
  maxWidth: number;
  size: number;
}

const FONT_SIZE = 10;
const CHECK = 'X';

export function filerName(d: LlcFilingData): string {
  return [d.firstName, d.lastName].map(s => s.trim()).filter(Boolean).join(' ');
}

export function officeAddress(d: LlcFilingData): string {
  if (d.hireUs) return 'GeauxPlans registered office, Louisiana';
  const cityZip = [d.officeCity.trim(), ['LA', d.officeZip.trim()].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return [d.officeStreet.trim(), d.officeStreet.trim() || d.officeCity.trim() ? cityZip : '']
    .filter(Boolean)
    .join(', ');
}

export function agentLine(d: LlcFilingData): string {
  if (d.hireUs) return 'GeauxPlans, as registered agent';
  const name = d.agentIsMe ? filerName(d) : d.agentName.trim();
  const address = d.agentIsMe ? officeAddress(d) : d.agentAddress.trim();
  return [name, address].filter(Boolean).join(', ');
}

/** Every answer, positioned on its page. Empty answers are left off. */
export function placeFiling(d: LlcFilingData): PlacedText[] {
  const items: PlacedText[] = [];
  const put = (id: string, page: FormPageKey, text: string, x: number, y: number, maxWidth: number) => {
    const t = text.trim();
    if (t) items.push({ id, page, text: t, x, y, maxWidth, size: FONT_SIZE });
  };

  // Page 1: transmittal. Labels sit UNDER their lines, so baselines are just above each line.
  const box = { routine: 57.5, expedite: 137.6, priority: 261.8 }[d.serviceLevel];
  put('service', 'transmittal', CHECK, box, 266.2, 10);
  put('t-name', 'transmittal', d.llcName, 55, 351, 500);
  put('t-filer', 'transmittal', filerName(d), 55, 403, 500);
  put('t-street', 'transmittal', d.street, 55, 451, 500);
  put('t-city', 'transmittal', d.city, 55, 499, 185);
  put('t-state', 'transmittal', d.state, 245, 499, 150);
  put('t-zip', 'transmittal', d.zip, 404, 499, 150);
  put('t-phone', 'transmittal', d.phone, 55, 546, 180);
  put('t-email', 'transmittal', d.email, 404, 546, 152);

  // Page 2: Articles of Organization. STATE/PARISH name where it is signed before the notary.
  put('a-state', 'articles', 'Louisiana', 147, 211, 138);
  put('a-parish', 'articles', d.parish, 201, 240, 125);
  put('a-name', 'articles', d.llcName, 327, 280, 229);
  if (d.purpose === 'any') {
    put('a-purpose-any', 'articles', CHECK, 90.8, 330, 8);
  } else {
    put('a-purpose-limited', 'articles', CHECK, 90.8, 356.4, 8);
    put('a-purpose-text', 'articles', d.limitedPurpose, 124, 357, 432);
  }
  put('a-duration', 'articles', 'Perpetual', 437, 398, 119);
  put('a-mgmt', 'articles', CHECK, 333.4, d.management === 'member' ? 422.3 : 435.4, 8);

  // Page 4: Initial Report.
  put('r-name', 'initialReport', d.llcName, 286, 144, 266);
  put('r-office', 'initialReport', officeAddress(d), 66, 201.5, 486);
  put('r-agent', 'initialReport', agentLine(d), 66, 261, 486);
  const peopleBaselines = [341, 368, 395];
  d.people.slice(0, 3).forEach((p, i) => {
    put(`r-person-${i}`, 'initialReport', [p.name.trim(), p.address.trim()].filter(Boolean).join(', '),
      66, peopleBaselines[i], 486);
  });

  return items;
}

/** Which page each wizard step writes to, so the preview can follow along. */
export const STEP_PAGES: FormPageKey[] = ['articles', 'transmittal', 'initialReport', 'initialReport', 'articles'];
