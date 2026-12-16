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

/** Parties and children for the agent dropdowns: suffix, entities, and blank names. */
const PEOPLE = {
  'people_or_entities_who_will_serve_as_agents.parties': [
    { id: 'p1', type_of_party: 'An individual person', first_name: 'Alice', middle_name: 'A', surname: 'Doe', suffix: 'Jr.' },
    { id: 'p2', type_of_party: 'An entity', entity_name: 'Big Bank LLC' },
    { id: 'p3', type_of_party: 'An individual person', first_name: '', surname: '' },
    { id: 'p4', type_of_party: 'An entity', entity_name: '' },
    { id: 'p5', type_of_party: 'An individual person', first_name: 'Carl', surname: 'Roe' },
  ],
  children: [{ first_name: 'Kid', middle_name: '', surname: 'Doe', suffix: '' }],
};

/** Answer sets for the FPOA and HCPOA pages (`kind` = fpoa | hcpoa). */
function agentVariants(kind: 'fpoa' | 'hcpoa'): Variant[] {
  const has = kind === 'fpoa' ? 'has_appointer_successor_agents' : 'has_appointed_successor_agents';
  const c = kind;
  const s = `spouse_${kind}`;
  const ci = `${c}.${kind}_initial_agents`;
  const si = `${s}.${kind}_initial_agents`;
  const allCollapsed = { [`${kind}-client`]: true, [`${kind}-spouse`]: true };
  return [
    ['people, nothing picked', set({ ...PEOPLE })],
    [
      'agents, co-agents, three successors, names taken',
      set({
        ...PEOPLE,
        [`${ci}.person_to_serve`]: 'spouse',
        [`${ci}.second_coagent_person_to_serve`]: 'Alice A Doe Jr.',
        [`${ci}.agents_serve_alone`]: 'No',
        [`${c}.${has}`]: 'Yes',
        [`${c}.successor_agents`]: [
          { successor_agent_to_serve: 'Big Bank LLC', second_successor_coagent_to_serve: '', agents_serve_alone: '' },
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: 'Kid Doe', agents_serve_alone: '' },
          {},
        ],
        [`${si}.person_to_serve`]: 'client',
        [`${si}.second_coagent_person_to_serve`]: 'Unnamed Person',
        [`${si}.agents_serve_alone`]: 'Yes',
        [`${s}.${has}`]: 'Yes',
        [`${s}.successor_agents`]: [{ successor_agent_to_serve: 'client', second_successor_coagent_to_serve: 'Alice A Doe Jr.', agents_serve_alone: '' }],
      }),
    ],
    [
      'co-agent with serve-alone unset',
      set({ ...PEOPLE, [`${ci}.second_coagent_person_to_serve`]: 'Carl Roe', [`${ci}.agents_serve_alone`]: '', [`${si}.second_coagent_person_to_serve`]: 'Big Bank LLC', [`${si}.agents_serve_alone`]: 'No' }),
    ],
    ['successors yes, none added', set({ ...PEOPLE, [`${c}.${has}`]: 'Yes', [`${s}.${has}`]: 'Yes', [`${c}.successor_agents`]: [], [`${s}.successor_agents`]: [] })],
    [
      'successors no, entries kept',
      set({
        ...PEOPLE,
        [`${c}.${has}`]: 'No',
        [`${s}.${has}`]: 'No',
        [`${c}.successor_agents`]: [{ successor_agent_to_serve: 'Carl Roe', second_successor_coagent_to_serve: '', agents_serve_alone: '' }],
        [`${s}.successor_agents`]: [{ successor_agent_to_serve: 'client', second_successor_coagent_to_serve: '', agents_serve_alone: '' }],
      }),
    ],
    [
      'other principal taken only as successor, no names',
      set({
        ...PEOPLE,
        'personal_info.first_name': '',
        'spouse_info.first_name': '',
        [`${ci}.person_to_serve`]: '',
        [`${ci}.second_coagent_person_to_serve`]: '',
        [`${c}.${has}`]: 'Yes',
        [`${c}.successor_agents`]: [{ successor_agent_to_serve: 'Kid Doe', second_successor_coagent_to_serve: 'Carl Roe', agents_serve_alone: '' }],
        [`${si}.person_to_serve`]: '',
        [`${s}.${has}`]: 'Yes',
        [`${s}.successor_agents`]: [
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: '', agents_serve_alone: '' },
          { successor_agent_to_serve: 'client', second_successor_coagent_to_serve: '', agents_serve_alone: '' },
        ],
      }),
    ],
    ['spouse picked as co-agent value', set({ ...PEOPLE, [`${ci}.second_coagent_person_to_serve`]: 'spouse' })],
    ['all panels closed', set({ ...PEOPLE, [`${ci}.second_coagent_person_to_serve`]: 'Carl Roe' }), { collapsed: allCollapsed }],
    ['second panel closed', (d) => d, { collapsed: { [`${kind}-spouse`]: true, [`${kind}-client`]: false } }],
    ...(kind === 'hcpoa'
      ? ([
          [
            'donor answers one way',
            set({ 'hcpoa.wish_to_be_organ_donor': 'No', 'hcpoa.wish_to_donate_body_to_science': 'Yes', 'spouse_hcpoa.wish_to_be_organ_donor': 'Yes', 'spouse_hcpoa.wish_to_donate_body_to_science': 'No' }),
          ],
          [
            'donor answers the other way',
            set({ 'hcpoa.wish_to_be_organ_donor': 'Yes', 'hcpoa.wish_to_donate_body_to_science': 'No', 'spouse_hcpoa.wish_to_be_organ_donor': 'No', 'spouse_hcpoa.wish_to_donate_body_to_science': 'Yes' }),
          ],
          ['donor answers blank', set({ 'hcpoa.wish_to_be_organ_donor': '', 'hcpoa.wish_to_donate_body_to_science': '', 'spouse_hcpoa.wish_to_be_organ_donor': '', 'spouse_hcpoa.wish_to_donate_body_to_science': '' })],
        ] as Variant[])
      : []),
  ];
}

/** Extra answer sets for one page. */
const BY_PAGE: Record<string, Variant[]> = {
  personal_info: [['bad zip and ssn', set({ 'personal_info.zip': '7080', 'personal_info.last_4_ssn_digits': '12a' })]],
  fpoa: agentVariants('fpoa'),
  hcpoa: agentVariants('hcpoa'),
};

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
