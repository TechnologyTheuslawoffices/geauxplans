import React from 'react';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA } from './formData';
import { buildDefaults, runChecks, setAnswer } from './engine';
import { PAGES } from './pages';
import { ctxFor, drawLegacy, drawList } from './parity';
import { LegacyPage, legacyErrors } from './legacy/LegacyPages';

/**
 * Every page drawn from its question list must match the hand-written page it
 * replaced (legacy/LegacyPages.tsx), on every plan it appears in, for a spread
 * of answers — and its checks must raise the same errors, and its starting
 * answers must be the ones the interview always started with.
 */

/** A name, a change to the answers, and optional screen state (`ui.*`). */
type Variant = [name: string, change: (d: any) => any, ui?: { hasOtherParties?: string; collapsed?: Record<string, boolean> }];
const set = (pairs: Record<string, unknown>) => (d: any) =>
  Object.entries(pairs).reduce((acc, [k, v]) => setAnswer(acc, k, v), d);

/** Answer sets every page is drawn with (on top of the blank and the sample interview). */
const COMMON: Variant[] = [
  ['spouse lives elsewhere, out of state', set({ 'spouse_info.same_address_as_primary': false, 'spouse_info.state': 'Texas', 'personal_info.state': 'Texas' })],
  ['no state picked', set({ 'personal_info.state': '', 'spouse_info.state': '', 'spouse_info.same_address_as_primary': false })],
  ['state with no county list', set({ 'personal_info.state': 'Guam', 'spouse_info.state': 'Guam', 'spouse_info.same_address_as_primary': false })],
  ['Louisiana city with parish', set({ 'personal_info.parish': 'Orleans', 'personal_info.city': 'New Orleans' })],
  ['no names', set({ 'personal_info.first_name': '', 'personal_info.middle_name': '', 'personal_info.surname': '', 'spouse_info.first_name': '' })],
];

/** Extra answer sets for one page. */
const BY_PAGE: Record<string, Variant[]> = {
  personal_info: [['bad zip and ssn', set({ 'personal_info.zip': '7080', 'personal_info.last_4_ssn_digits': '12a' })]],
  rlt: [
    ...residuaryVariants('trust_info'),
    ['successor trustees yes, none named', set({ 'trust_info.has_successor_trustees': 'Yes', 'trust_info.trustees': [] })],
    [
      'two successor trustees with co-trustees',
      set({
        'trust_info.has_successor_trustees': 'Yes',
        'trust_info.trustees': [
          { trustee_to_serve: 'Robert James Smith', second_trustee_person_to_serve: 'Emily Rose Johnson' },
          { trustee_to_serve: '', second_trustee_person_to_serve: 'Emily Smith' },
        ],
      }),
    ],
    ['successor trustees no', set({ 'trust_info.has_successor_trustees': 'No', 'trust_info.trustees': [] })],
    ['tutor, no under-tutor', set({ 'trust_info.appoint_tutor': true, 'trust_info.tutor': 'Emily Smith', 'trust_info.under_tutor': '' })],
    ['tutor, successor tutors no', set({ 'trust_info.appoint_tutor': true, 'trust_info.has_successor_tutors': 'No' })],
    ['tutor, successor tutors yes, none', set({ 'trust_info.appoint_tutor': true, 'trust_info.has_successor_tutors': 'Yes', 'trust_info.successor_tutors': [] })],
    [
      'tutor, under-tutor and successor tutors',
      set({
        'trust_info.appoint_tutor': true,
        'trust_info.tutor': 'Robert James Smith',
        'trust_info.under_tutor': 'Emily Rose Johnson',
        'trust_info.has_successor_tutors': 'Yes',
        'trust_info.successor_tutors': [{ successor_tutor_to_serve: 'Emily Smith' }, { successor_tutor_to_serve: '' }],
      }),
    ],
    ['spouse named', set({ 'spouse_info.first_name': 'Jane', 'spouse_info.middle_name': 'Q', 'spouse_info.surname': 'Doe' })],
  ],
  will_distribution: residuaryVariants('will_info'),
  children_trusts: [
    [
      'age 30, other trustee, no education',
      set({ 'will_info.distribution_age': '30', 'will_info.children_trustee': 'Robert Smith', 'will_info.allow_education_distributions': false }),
    ],
    ['age blank', set({ 'will_info.distribution_age': '' })],
    ['age 18', set({ 'will_info.distribution_age': '18' })],
    ['age 21', set({ 'will_info.distribution_age': '21' })],
    ['age 35', set({ 'will_info.distribution_age': '35', 'will_info.children_trustee': 'First National Trust Company' })],
  ],
};

/** Answer sets for a page with specific bequests and residuary rows (trust_info or will_info). */
function residuaryVariants(sec: string): Variant[] {
  const row = (over: Record<string, unknown>) => ({ recipient: '', share_percent: '', how_receive: 'Outright', trust_until_age: '', ...over });
  const rows = (list: unknown[], equal?: boolean) =>
    set({ [`${sec}.residuary_distribution`]: list, ...(equal === undefined ? {} : { [`${sec}.distributions_equal`]: equal }) });
  return [
    ['bequests on, none', set({ [`${sec}.has_specific_bequests`]: true, [`${sec}.specific_bequests`]: [] })],
    ['bequests off', set({ [`${sec}.has_specific_bequests`]: false })],
    [
      'bequests with multiple recipients and blanks',
      set({
        [`${sec}.has_specific_bequests`]: true,
        [`${sec}.specific_bequests`]: [
          { recipient: 'Robert James Smith', description: 'Car', multiple_recipients: 'Yes', second_recipient: 'Emily Smith' },
          { recipient: 'Emily Rose Johnson', description: '   ', multiple_recipients: 'No', second_recipient: '' },
          { recipient: '', description: 'Ring', multiple_recipients: '', second_recipient: '' },
          { recipient: 'Emily Smith', description: 'Desk', multiple_recipients: 'Yes', second_recipient: '' },
        ],
      }),
    ],
    [
      'bequests all complete',
      set({
        [`${sec}.has_specific_bequests`]: true,
        [`${sec}.specific_bequests`]: [{ recipient: 'Emily Smith', description: 'Desk', multiple_recipients: 'No', second_recipient: '' }],
      }),
    ],
    ['equal shares, no rows', rows([], true)],
    ['unequal shares, no rows', rows([], false)],
    ['equal shares, unnamed row', rows([row({ recipient: 'Emily Smith' }), row({})], true)],
    [
      'unequal shares totalling 100',
      rows([row({ recipient: 'Emily Smith', share_percent: '33.33' }), row({ recipient: 'Robert James Smith', share_percent: '66.67' })], false),
    ],
    [
      'unequal shares not totalling 100',
      rows([row({ recipient: 'Emily Smith', share_percent: '33.333' }), row({ recipient: 'Robert James Smith', share_percent: 'x' })], false),
    ],
    ['unequal shares, unnamed and not 100', rows([row({ share_percent: '40' })], false)],
    ['in trust, legacy single age', rows([row({ recipient: 'Emily Smith', how_receive: 'In Trust', trust_until_age: '30' })])],
    ['in trust, blank row, no recipient', rows([row({ how_receive: 'In Trust' })])],
    [
      'in trust, several ages and successor trustees',
      rows(
        [
          row({
            recipient: 'Emily Smith',
            share_percent: '60',
            how_receive: 'In Trust',
            trust_until_age: '25',
            distribution_ages: ['25', '30', ''],
            initial_trustee: 'Robert James Smith',
            initial_co_trustee: 'Emily Rose Johnson',
            has_successor_trustees: 'Yes',
            successor_trustees: [
              { person_to_serve: 'First National Trust Company', second_person_to_serve: '' },
              { person_to_serve: '', second_person_to_serve: 'Michael Andrew Williams III' },
            ],
            pay_for_education: 'Yes',
            include_trade_schools: 'Yes',
          }),
          row({
            recipient: 'Robert James Smith',
            share_percent: '40',
            how_receive: 'In Trust',
            distribution_ages: ['21'],
            has_successor_trustees: 'Yes',
            successor_trustees: [],
            pay_for_education: 'Yes',
            include_trade_schools: 'No',
          }),
          row({ recipient: 'Emily Rose Johnson', how_receive: 'In Trust', has_successor_trustees: 'No', pay_for_education: 'No', distribution_ages: [] }),
        ],
        false
      ),
    ],
  ];
}

function datasets(page: string): Variant[] {
  const base: Variant[] = [
    ['blank interview', (d) => d],
    ['sample interview', () => TEST_PREFILL_DATA],
  ];
  const extra = [...COMMON, ...(BY_PAGE[page] || [])];
  return [
    ...base,
    ...extra.map(([n, f, ui]) => [`${n} (blank)`, (d: any) => f(d), ui] as Variant),
    ...extra.map(([n, f, ui]) => [`${n} (sample)`, () => f(TEST_PREFILL_DATA), ui] as Variant),
  ];
}

const step = (formType: string, page: string) => {
  const key = page === 'children' || page === 'spouse_info' ? 'personal_info' : page;
  const numbered = FORM_TYPES[formType].pages.filter((p) => p !== 'spouse_info' && p !== 'children');
  return numbered.indexOf(key) + 1;
};

for (const [page, def] of Object.entries(PAGES)) {
  if (page === 'hcd') continue; // its own test keeps the old page inline
  describe(`${page} page from its question list`, () => {
    for (const formType of Object.keys(FORM_TYPES)) {
      const plan = FORM_TYPES[formType];
      if (!plan.pages.includes(page)) continue;
      for (const [name, make, uiState] of datasets(page)) {
        const data = make(initialFormData);
        const ui = { hasOtherParties: '', collapsed: {}, ...uiState };
        const props = {
          page,
          formData: data,
          formType,
          pages: plan.pages,
          formTitle: plan.title,
          hasOtherParties: ui.hasOtherParties,
          collapsedAgentPanels: ui.collapsed,
        };
        const errors = legacyErrors(props);

        it(`draws the same (${formType}, ${name})`, () => {
          const ctx = ctxFor(data, formType, { step: step(formType, page), ui, vars: { formTitle: plan.title } });
          expect(drawList(def, ctx)).toBe(drawLegacy(<LegacyPage {...props} />));
        });

        it(`draws the same with its errors showing (${formType}, ${name})`, () => {
          const ctx = ctxFor(data, formType, { step: step(formType, page), errors, ui, vars: { formTitle: plan.title } });
          expect(drawList(def, ctx)).toBe(drawLegacy(<LegacyPage {...props} errors={errors} />));
        });

        it(`raises the same errors (${formType}, ${name})`, () => {
          expect(runChecks(def, ctxFor(data, formType, { ui }))).toEqual(errors);
        });
      }
    }
  });
}

describe('starting answers', () => {
  it('the lists start every answer where the interview always started it', () => {
    expect(initialFormData).toMatchObject(buildDefaults(Object.values(PAGES)));
  });
});
