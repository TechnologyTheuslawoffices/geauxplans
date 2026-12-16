import React from 'react';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA, createEmptyParty } from './formData';
import { buildDefaults, runChecks, setAnswer } from './engine';
import { PAGES } from './pages';
import { stepNumber } from './interview';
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

const party = (over: Record<string, unknown>) => ({ ...createEmptyParty(), id: `party_${JSON.stringify(over)}`, ...over });
const PERSON = { type_of_party: 'An individual person', first_name: 'Ann', middle_name: 'B', surname: 'Cole', suffix: 'Jr.', date_of_birth: '1990-01-02', gender: 'Female', relationship_with_person: 'Niece', last_4_ssn_digits: '1234' };
const ENTITY = { type_of_party: 'An entity', entity_name: 'ABC Company, LLC', entity_type: 'limited liability company', last_4_ein_digits: '5678' };
const ADDRESS = { street_address: '1 Main St', street_address_2: 'Apt 2', city: 'Austin', zip: '78701' };
/** Other Parties entries reaching every branch of the Other Parties page. */
const PARTIES = [
  party({ ...PERSON, same_address_as_person_granting_power_of_attorney: true }),
  party({ ...PERSON, ...ADDRESS, state: 'Texas', parish: 'Travis' }),
  party({ ...PERSON, first_name: '', middle_name: '', surname: '', suffix: '', ...ADDRESS, state: 'Louisiana', parish: 'Orleans' }),
  party({ ...ENTITY, state: 'Guam', parish: 'Hagatna' }),
  party({
    ...ENTITY,
    entity_name: '',
    same_address_as_person_granting_power_of_attorney: true,
    signers: [
      { first_name: 'Sam', middle_name: 'T', surname: 'Ross', suffix: 'II', title: 'Manager' },
      { first_name: '', middle_name: '', surname: '', suffix: '', title: '' },
    ],
  }),
  party({ state: '' }),
];
const child = (over: Record<string, unknown>) => ({
  first_name: 'Kid', middle_name: 'M', surname: 'Smith', suffix: '', date_of_birth: '2012-03-04', gender: 'female', parentage: 'Joint',
  same_address_as_parent: true, street_address: '', street_address_2: '', city: '', state: '', zip: '', parish: '', phone_number: '',
  last_4_ssn_digits: '', deceased: false, disinherit: false, ...over,
});
/** Children reaching every branch of the Children page. */
const CHILDREN = [
  child({ suffix: 'Jr.', parentage: 'Client', deceased: true, disinherit: true, phone_number: '(504) 555-1234', last_4_ssn_digits: '4321' }),
  child({ parentage: 'Spouse', same_address_as_parent: false, ...ADDRESS, state: 'Texas', parish: 'Travis', deceased: undefined, disinherit: undefined }),
  child({ first_name: '', middle_name: '', surname: '', same_address_as_parent: false, state: 'Louisiana', parish: 'Orleans', gender: 'non-binary' }),
  child({ same_address_as_parent: false, state: 'Guam', parish: 'Hagatna', deceased: false, disinherit: true }),
  child({ same_address_as_parent: false, state: '' }),
];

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
  agents: [
    ['other parties: Yes', (d) => d, { hasOtherParties: 'Yes' }],
    ['other parties: No', (d) => d, { hasOtherParties: 'No' }],
    ['every kind of party', set({ 'people_or_entities_who_will_serve_as_agents.parties': PARTIES }), { hasOtherParties: 'Yes' }],
    ['every kind of party, answered No', set({ 'people_or_entities_who_will_serve_as_agents.parties': PARTIES }), { hasOtherParties: 'No' }],
    ['no parties', set({ 'people_or_entities_who_will_serve_as_agents.parties': [] }), { hasOtherParties: 'Yes' }],
  ],
  children: [
    ['every kind of child', set({ children_as_agents: true, children: CHILDREN })],
    ['children answered No', set({ children_as_agents: false, children: CHILDREN })],
    ['children Yes, none listed', set({ children_as_agents: true, children: [] })],
    ['children with full names', set({ children_as_agents: true, children: CHILDREN, 'personal_info.suffix': 'Sr.', 'spouse_info.first_name': 'Jane', 'spouse_info.surname': 'Doe', 'spouse_info.suffix': 'III' })],
  ],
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

const step = stepNumber;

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
