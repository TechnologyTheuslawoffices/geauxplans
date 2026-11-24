/**
 * The Fill Now tools: each paid plan's own interview (pages/POAForm.tsx),
 * opened before payment beside a live, locked preview of the documents. It is
 * the plans' order reversed: fill first, then pay to unlock the documents.
 *
 * Answers are kept in this browser until checkout; once the visitor has paid,
 * the plan's interview fills itself in from them (see POAForm's load).
 */

export interface FillNowPlan {
  slug: string;
  /** Menu and page title. */
  title: string;
  lede: string;
  productId: number;
  soloType: string;
  coupleType: string;
  soloLabel: string;
  coupleLabel: string;
  priceSolo: number;
  priceCouple: number;
}

/** In the order the Fill Now menu lists them, after the business tool. */
export const FILL_NOW_PLANS: FillNowPlan[] = [
  {
    slug: 'power-of-attorney',
    title: 'Louisiana Power of Attorney',
    lede: 'Answer the questions and watch your financial and healthcare powers of attorney and living will fill in.',
    productId: 614,
    soloType: 'powerOfAttorneyForm',
    coupleType: 'powerOfAttorneyForm2Person',
    soloLabel: 'One person',
    coupleLabel: 'Two people',
    priceSolo: 99,
    priceCouple: 149,
  },
  {
    slug: 'will',
    title: 'Louisiana Will',
    lede: 'Answer the questions and watch your will, powers of attorney and living will fill in.',
    productId: 673,
    soloType: 'willBasedEstatePlan',
    coupleType: 'willBasedEstatePlan2Person',
    soloLabel: 'Just me',
    coupleLabel: 'Me and my spouse',
    priceSolo: 199,
    priceCouple: 299,
  },
  {
    slug: 'trust',
    title: 'Louisiana Living Trust',
    lede: 'Answer the questions and watch your living trust, pourover will, powers of attorney and living will fill in.',
    productId: 676,
    soloType: 'trustBasedEstatePlanSolo',
    coupleType: 'trustBasedEstatePlan2Person',
    soloLabel: 'Just me',
    coupleLabel: 'Me and my spouse',
    priceSolo: 399,
    priceCouple: 599,
  },
];

const draftKey = (formType: string) => `gp_fill_now_draft:${formType}`;

// Browser storage can be missing or blocked (private windows); the tool still
// works then, the answers just are not kept.
export function readFillNowDraft<T>(formType: string): T | null {
  try {
    const raw = window.localStorage.getItem(draftKey(formType));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeFillNowDraft(formType: string, formData: unknown): void {
  try {
    window.localStorage.setItem(draftKey(formType), JSON.stringify(formData));
  } catch {
    // Not kept; see above.
  }
}

export function clearFillNowDraft(formType: string): void {
  try {
    window.localStorage.removeItem(draftKey(formType));
  } catch {
    // Nothing to clear.
  }
}
