/**
 * Teaser rendition of the GeauxPlans Louisiana will, for the free preview at
 * /louisiana-will.
 *
 * The wording follows the opening clauses of the attorney-drafted template
 * (geauxplans-backend/data/templates/ClientSimpleWill.docx), but this is NOT
 * that document and is never valid for signing. It is deliberately disrupted
 * so the visitor sees their own will taking shape without getting a usable
 * one:
 *
 *  - interval pages: every second page is locked, shown only as a placeholder;
 *  - interval blanks: on the open pages, every third run of standard wording is
 *    blanked out. The visitor's own answers are never blanked; seeing their
 *    names in the document is the point.
 *
 * The finished, signable will comes from the paid interview.
 */

export interface WillPerson {
  name: string;
}

export interface WillLegatee {
  name: string;
  relationship: string;
  share: string;
}

export interface WillData {
  fullName: string;
  parish: string;
  married: boolean;
  spouseName: string;
  children: WillPerson[];
  tutorName: string;
  executorIsSpouse: boolean;
  executorName: string;
  backupExecutorName: string;
  legatees: WillLegatee[];
  email: string;
}

export const EMPTY_WILL: WillData = {
  fullName: '',
  parish: '',
  married: false,
  spouseName: '',
  children: [],
  tutorName: '',
  executorIsSpouse: true,
  executorName: '',
  backupExecutorName: '',
  legatees: [{ name: '', relationship: '', share: '100' }],
  email: '',
};

/**
 * A run of text. `answer` runs come from the visitor; `keep` runs are standard
 * wording that describes the visitor's own answers. Neither is ever blanked.
 */
export interface Run {
  text: string;
  answer?: boolean;
  keep?: boolean;
  blank?: boolean;
}

export type Block =
  | { kind: 'title'; runs: Run[] }
  | { kind: 'heading'; text: string }
  | { kind: 'para'; runs: Run[] }
  | { kind: 'table'; head: string[]; rows: Run[][] }
  | { kind: 'signature'; label: string };

export interface WillPage {
  number: number;
  locked: boolean;
  /** For locked pages, what the page holds in the finished will. */
  lockedTitle?: string;
  blocks: Block[];
}

const BLANK_NAME = '____________________';

const a = (text: string, fallback = BLANK_NAME): Run => ({ text: text.trim() || fallback, answer: true });
const t = (text: string): Run => ({ text });
const k = (text: string): Run => ({ text, keep: true });

function namesList(names: string[]): string {
  const n = names.map(s => s.trim()).filter(Boolean);
  if (n.length <= 1) return n[0] || '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

export function executorName(d: WillData): string {
  return d.married && d.executorIsSpouse ? d.spouseName : d.executorName;
}

export function shareTotal(d: WillData): number {
  return d.legatees.reduce((sum, l) => sum + (parseFloat(l.share) || 0), 0);
}

/** Builds the full page sequence, then applies the interval blanks. */
export function buildWill(d: WillData): WillPage[] {
  const childNames = d.children.map(c => c.name.trim()).filter(Boolean);
  const childCount = d.children.length;
  const hasChildren = childCount > 0;

  const family: Run[] = [];
  if (d.married) {
    family.push(k('I am married to '), a(d.spouseName), k('. '));
  } else {
    family.push(k('I am not married. '));
  }
  if (hasChildren) {
    family.push(
      k(`${d.married ? 'We have' : 'I have'} ${NUMBER_WORDS[childCount] || childCount} (${childCount}) living child${childCount === 1 ? '' : 'ren'}, whose name${childCount === 1 ? ' is' : 's are'} `),
      a(namesList(childNames)),
      k('.'),
    );
  } else {
    family.push(k('I have no children born or adopted.'));
  }

  const legateeRows: Run[][] = d.legatees
    .filter(l => l.name.trim() || l.share.trim())
    .map(l => [a(l.name), a(l.relationship, '—'), a(l.share ? `${l.share}%` : '', '—')]);

  const pages: WillPage[] = [
    {
      number: 1,
      locked: false,
      blocks: [
        { kind: 'title', runs: [t('Last Will and Testament of '), a(d.fullName.toUpperCase())] },
        { kind: 'heading', text: 'Article One: Declaration of Last Will and Testament' },
        {
          kind: 'para',
          runs: [
            t('I, '), a(d.fullName), t(', domiciled in '), a(d.parish ? `${d.parish} Parish` : ''),
            t(', Louisiana, and being of sound mind, do make this my Last Will and Testament ("Will"), '),
            t('hereby revoking all former wills, codicils or testamentary instruments made by me. '),
            t('All references made in this Will shall be construed as referring to this Last Will and Testament only.'),
          ],
        },
        { kind: 'heading', text: 'Article Two: My Family' },
        { kind: 'para', runs: family },
        {
          kind: 'para',
          runs: [
            t('All references in this Will to my children include the children named above and any child '),
            t('hereafter born to or adopted by me, and the descendants of any of them, as provided by Louisiana law.'),
          ],
        },
      ],
    },
    {
      number: 2,
      locked: true,
      lockedTitle: 'Payment of debts and taxes · Tangible personal property',
      blocks: [],
    },
    {
      number: 3,
      locked: false,
      blocks: [
        { kind: 'heading', text: 'Residuary Distribution' },
        {
          kind: 'para',
          runs: [
            t('I bequeath and devise the rest, residue and remainder of all property of which I die possessed, '),
            t('whether separate or community, movable or immovable, tangible or intangible, and wheresoever located '),
            t('unto my Residuary Legatees named hereinbelow and in the proportions allocated as set forth below.'),
          ],
        },
        { kind: 'table', head: ['Residuary Legatee', 'Relationship', 'Share'], rows: legateeRows },
        { kind: 'heading', text: 'Executor' },
        {
          kind: 'para',
          runs: [
            t('I hereby appoint '), a(executorName(d)),
            t(' as the Independent Executor (as that term is defined in La. C.C.P. Art. 3396) of my estate, '),
            t('with seizin and without the necessity of posting any bond or security whatsoever. '),
            ...(d.backupExecutorName.trim()
              ? [t('If, for any reason, my Independent Executor should fail to qualify or is unable or unwilling to serve, I appoint '),
                a(d.backupExecutorName), t(' as successor Independent Executor.')]
              : []),
          ],
        },
      ],
    },
    {
      number: 4,
      locked: true,
      lockedTitle: 'Allocation of assets · Executor powers · Tax elections',
      blocks: [],
    },
    {
      number: 5,
      locked: false,
      blocks: [
        ...(hasChildren
          ? ([
            { kind: 'heading', text: 'Tutorship' },
            {
              kind: 'para',
              runs: [
                t('If any Child of mine survives me and has not yet reached the age of majority at the time of my death, '),
                t('and I am predeceased by the parent of such Child, or I am otherwise permitted to name a tutor or tutrix '),
                t('for my Child or Children, then I name '), a(d.tutorName),
                t(' as Tutor for my Child or Children, without the necessity of posting any bond or security whatsoever, '),
                t('knowing that they will love and raise such Child or Children as their own.'),
              ],
            },
          ] as Block[])
          : []),
        { kind: 'heading', text: 'Signature' },
        {
          kind: 'para',
          runs: [
            // Attestation clause of a notarial testament, La. C.C. art. 1577.
            t('In our presence the testator has declared or signified that this instrument is the testator’s testament '),
            t('and has signed it at the end and on each other separate page, and in the presence of the testator and each '),
            t('other we have hereunto subscribed our names in '), a(d.parish ? `${d.parish} Parish` : ''), t(', Louisiana.'),
          ],
        },
        { kind: 'signature', label: d.fullName.trim() || 'Testator' },
        { kind: 'signature', label: 'Witness' },
        { kind: 'signature', label: 'Witness' },
        { kind: 'signature', label: 'Notary Public' },
      ],
    },
    {
      number: 6,
      locked: true,
      lockedTitle: 'Miscellaneous provisions · Definitions',
      blocks: [],
    },
  ];

  return disrupt(pages);
}

/**
 * Interval blanks: every third run of standard wording on an open page is
 * replaced with a bar of the same length. Counted across the whole document so
 * the pattern doesn't restart on each page.
 */
function disrupt(pages: WillPage[]): WillPage[] {
  let n = 0;
  const blankRun = (r: Run): Run => {
    if (r.answer || r.keep || r.text.trim().length < 12) return r;
    n += 1;
    return n % 3 === 0 ? { ...r, blank: true } : r;
  };
  return pages.map(page => ({
    ...page,
    blocks: page.blocks.map(b => (b.kind === 'para' ? { ...b, runs: b.runs.map(blankRun) } : b)),
  }));
}

/** The page each step of the questionnaire writes to, so the preview follows along. */
export const WILL_STEP_PAGES = [1, 1, 3, 3, 5];
