import React from 'react';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA, createEmptyParty } from './formData';
import { act, allBlocks, buildDefaults, dropRetiredChoices, mergeSaved, runChecks, setAnswer, write } from './engine';
import { PAGES } from './pages';
import { stepNumber } from './interview';
import { ctxFor, drawLegacy, drawList } from './parity';
import { LegacyPage, legacyErrors } from './legacy/LegacyPages';
import { LEGACY_INITIAL_FORM_DATA, legacyEmptyParty } from './legacy/startingAnswers';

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
  executors: [
    ['other principal as executor: Yes / Yes', set({ 'will_info.name_second_principal_as_executor': 'Yes', 'will_info.name_first_principal_as_executor': 'Yes' })],
    [
      'other principal as executor: No / No, three of each',
      set({
        'will_info.name_second_principal_as_executor': 'No',
        'will_info.name_first_principal_as_executor': 'No',
        'will_info.has_successor_executors': 'Yes',
        'will_info.spouse_has_successor_executors': 'Yes',
        'will_info.initial_executors': [
          { initial_executor: 'Robert James Smith', co_executor: 'Jane Marie Smith' },
          { initial_executor: '', co_executor: '' },
          { initial_executor: 'Emily Smith', co_executor: 'Not In List' },
        ],
        'will_info.successor_executors': [
          { successor_agent_to_serve: 'First National Trust Company', second_successor_coagent_to_serve: '' },
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: 'Michael Andrew Williams III' },
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: '' },
        ],
        'will_info.spouse_initial_executors': [
          { initial_executor: 'John Michael Smith', co_executor: '' },
          { initial_executor: 'Emily Rose Johnson', co_executor: 'Robert James Smith' },
          { initial_executor: '', co_executor: '' },
        ],
        'will_info.spouse_successor_executors': [
          { successor_agent_to_serve: 'Emily Smith', second_successor_coagent_to_serve: 'Michael Andrew Williams III' },
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: '' },
          { successor_agent_to_serve: 'Robert James Smith', second_successor_coagent_to_serve: '' },
        ],
      }),
    ],
    [
      'Yes / No, no executors, no successors',
      set({
        'will_info.name_second_principal_as_executor': 'Yes',
        'will_info.name_first_principal_as_executor': 'No',
        'will_info.initial_executors': [],
        'will_info.successor_executors': [],
        'will_info.has_successor_executors': 'No',
        'will_info.spouse_has_successor_executors': 'Yes',
      }),
    ],
    [
      'No / Yes, panels closed',
      set({
        'will_info.name_second_principal_as_executor': 'No',
        'will_info.name_first_principal_as_executor': 'Yes',
        'will_info.spouse_initial_executors': [{ initial_executor: 'John Michael Smith', co_executor: '' }],
      }),
      { collapsed: { 'exec-client': true, 'exec-spouse': true } },
    ],
    [
      'shortcut No, one each, spouse panel closed',
      set({
        'will_info.name_second_principal_as_executor': 'No',
        'will_info.name_first_principal_as_executor': 'No',
        'will_info.spouse_initial_executors': [{ initial_executor: 'Michael Andrew Williams III', co_executor: '' }],
        'will_info.spouse_successor_executors': [{ successor_agent_to_serve: 'Michael Andrew Williams III', second_successor_coagent_to_serve: '' }],
        'will_info.spouse_has_successor_executors': 'Yes',
      }),
      { collapsed: { 'exec-spouse': true } },
    ],
    ['no lists saved', set({ 'will_info.initial_executors': undefined, 'will_info.successor_executors': undefined, 'will_info.has_successor_executors': 'Yes' })],
    [
      'spouse named, no parties',
      set({
        'spouse_info.first_name': 'Jane',
        'spouse_info.surname': 'Doe',
        'people_or_entities_who_will_serve_as_agents.parties': [],
        'will_info.name_second_principal_as_executor': 'No',
      }),
    ],
  ],
  guardians: [
    ['both picked', set({ 'will_info.primary_guardian': 'Robert James Smith', 'will_info.backup_guardian': 'Emily Smith' })],
    ['same person twice, and one not offered', set({ 'will_info.primary_guardian': 'Gone Person', 'will_info.backup_guardian': 'Gone Person' })],
    ['guardians missing', set({ 'will_info.primary_guardian': undefined, 'will_info.backup_guardian': null })],
  ],
  dor: [
    ['no legal description', set({ 'dor.have_full_legal_description_for_home': 'No, I do not have a complete legal description', 'dor.parish_where_home_is_located': '' })],
    ['legal description blank', set({ 'dor.have_full_legal_description_for_home': 'Yes, I have the complete legal description', 'dor.full_legal_description': '   ' })],
    ['legal description missing', set({ 'dor.have_full_legal_description_for_home': 'Yes, I have the complete legal description', 'dor.full_legal_description': undefined })],
  ],
  review: [
    [
      'children of each kind',
      set({
        children_as_agents: true,
        children: [
          { first_name: 'Ann', surname: 'Lee', parentage: 'Joint', date_of_birth: '2012-01-01', deceased: true, disinherit: true },
          { first_name: 'Bo', surname: 'Lee', parentage: 'Client', date_of_birth: '' },
          { first_name: 'Cy', parentage: 'Spouse', disinherit: true },
          { first_name: 'Di', surname: 'Lee', parentage: '' },
        ],
      }),
    ],
    ['children but not as agents', set({ children_as_agents: false })],
    [
      'agents of every kind',
      set({
        'people_or_entities_who_will_serve_as_agents.parties': [
          { type_of_party: 'An entity', entity_name: 'Acme LLC', city: 'Lafayette', state: 'Louisiana', signers: [{ first_name: 'S', surname: 'T' }] },
          { type_of_party: '', first_name: 'No', surname: 'Type', relationship_with_person: '', city: '' },
          { type_of_party: 'An individual person', first_name: 'Al', surname: 'Bee', relationship_with_person: 'Friend', city: 'Houma', state: 'Louisiana' },
        ],
      }),
    ],
    [
      'trust: equal shares, in trust, tutor, co-trustees',
      set({
        'trust_info.trustees': [
          { trustee_to_serve: 'A', second_trustee_person_to_serve: 'B' },
          { trustee_to_serve: '', second_trustee_person_to_serve: '' },
          { trustee_to_serve: 'C', second_trustee_person_to_serve: '' },
        ],
        'trust_info.distributions_equal': true,
        'trust_info.residuary_distribution': [
          { recipient: '', share_percent: '', how_receive: 'In Trust', trust_until_age: '' },
          { recipient: 'X', share_percent: '40', how_receive: 'Outright', trust_until_age: '' },
        ],
        'trust_info.has_specific_bequests': false,
        'trust_info.appoint_tutor': true,
        'trust_info.tutor': 'T1',
        'trust_info.under_tutor': '',
        'trust_info.marital_trust_type': '',
      }),
    ],
    [
      'trust: unequal shares in trust',
      set({
        'trust_info.distributions_equal': false,
        'trust_info.residuary_distribution': [{ recipient: 'X', share_percent: '', how_receive: 'In Trust', trust_until_age: '30' }],
        'trust_info.has_specific_bequests': true,
        'trust_info.specific_bequests': undefined,
      }),
    ],
    [
      'will: equal shares, bequests, several executors',
      set({
        'will_info.distributions_equal': true,
        'will_info.residuary_distribution': [{ recipient: 'A' }, { recipient: '' }, { recipient: 'B' }],
        'will_info.has_specific_bequests': true,
        'will_info.specific_bequests': [{ recipient: 'A', description: 'Car' }, { recipient: '', description: '' }],
        'will_info.distribution_age': '',
        'will_info.children_trustee': '',
        'will_info.allow_education_distributions': false,
        'will_info.initial_executors': [
          { initial_executor: 'A', co_executor: 'B' },
          { initial_executor: '', co_executor: 'Z' },
          { initial_executor: 'C', co_executor: '' },
        ],
        'will_info.successor_executors': [{ successor_agent_to_serve: 'D', second_successor_coagent_to_serve: 'E' }],
        'will_info.spouse_initial_executors': [{ initial_executor: 'F', co_executor: '' }],
        'will_info.spouse_successor_executors': [
          { successor_agent_to_serve: 'G', second_successor_coagent_to_serve: '' },
          { successor_agent_to_serve: 'H', second_successor_coagent_to_serve: 'I' },
        ],
      }),
    ],
    [
      'will: unequal shares, no executors',
      set({
        'will_info.distributions_equal': false,
        'will_info.residuary_distribution': [{ recipient: '', share_percent: '' }, { recipient: 'Q', share_percent: '60' }],
        'will_info.has_specific_bequests': true,
        'will_info.specific_bequests': [],
        'will_info.initial_executors': [],
        'will_info.successor_executors': [{ successor_agent_to_serve: '', second_successor_coagent_to_serve: '' }],
        'will_info.spouse_successor_executors': [{ successor_agent_to_serve: 'S1', second_successor_coagent_to_serve: '' }],
      }),
    ],
    [
      'agents: co-agents, act together, donor answers',
      set({
        'fpoa.fpoa_initial_agents.second_coagent_person_to_serve': 'Co One',
        'fpoa.fpoa_initial_agents.agents_serve_alone': 'No',
        'spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve': 'Co Two',
        'spouse_fpoa.fpoa_initial_agents.agents_serve_alone': '',
        'hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve': 'Co Three',
        'hcpoa.wish_to_be_organ_donor': 'No',
        'hcpoa.wish_to_donate_body_to_science': 'Maybe',
        'spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve': 'Co Four',
        'spouse_hcpoa.wish_to_be_organ_donor': 'Yes',
        'spouse_hcpoa.wish_to_donate_body_to_science': '',
        'fpoa.successor_agents': [{ person_to_serve: 'X' }],
      }),
    ],
    ['directive choices', set({ 'hcd.life_support_option': 'ALL', 'spouse_hcd.life_support_option': 'CHOOSE', 'spouse_hcd.spouse_hcds': ['Vent', 'Hydr', 'CPR'] })],
    ['directive: only retired picks', set({ 'hcd.life_support_option': 'CHOOSE', 'hcd.client_hcds': ['Vent'], 'spouse_hcd.life_support_option': 'NONE' })],
    [
      'nothing missing',
      set({
        'fpoa.fpoa_initial_agents.person_to_serve': 'A',
        'hcpoa.hcpoa_initial_agents.person_to_serve': 'B',
        'hcpoa.successor_agents': [{ person_to_serve: 'C' }],
        'people_or_entities_who_will_serve_as_agents.parties': [{ type_of_party: 'An individual person', first_name: 'A', surname: 'Z' }],
        'personal_info.street_address': '1 St',
        'personal_info.city': 'Houma',
        'personal_info.zip': '70360',
      }),
    ],
    ['second person moved, address missing', set({ 'spouse_info.same_address_as_primary': false, 'spouse_info.street_address': '', 'spouse_info.city': 'X' })],
    [
      'second person moved, address given',
      set({
        'spouse_info.same_address_as_primary': false,
        'spouse_info.street_address': '9 Rd',
        'spouse_info.city': 'X',
        'spouse_info.state': 'Texas',
        'spouse_info.zip': '75001',
      }),
    ],
  ],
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

  it('the starting answers built from the lists are exactly the old hand-written ones', () => {
    expect(initialFormData).toEqual(LEGACY_INITIAL_FORM_DATA);
  });

  it('a new Other Parties entry is exactly the old blank party (with a fresh id)', () => {
    const { id, ...rest } = createEmptyParty() as any;
    const { id: oldId, ...oldRest } = legacyEmptyParty() as any;
    expect(rest).toEqual(oldRest);
    expect(id).toMatch(/^party_\d+$/);
    expect(oldId).toMatch(/^party_\d+$/);
  });

  it('loads saved answers the way the old deepMerge + HCD clean-up did', () => {
    const saved: any = {
      personal_info: { first_name: 'Ann', city: null },
      hcd: { client_hcds: ['Nutr', 'Vent', 'CPR'] },
      spouse_hcd: { spouse_hcds: ['Hydr'] },
      children: [{ first_name: 'Kid' }],
      extra_field: 'kept',
    };
    const loaded = dropRetiredChoices(mergeSaved(initialFormData, saved), Object.values(PAGES));
    expect(loaded.personal_info.first_name).toBe('Ann');
    expect(loaded.personal_info.city).toBe('');
    expect(loaded.personal_info.state).toBe('Louisiana');
    expect(loaded.hcd.client_hcds).toEqual(['Nutr']);
    expect(loaded.spouse_hcd.spouse_hcds).toEqual(['Hydr']);
    expect(loaded.hcd.hcd_days).toBe(7);
    expect(loaded.children).toEqual([{ first_name: 'Kid' }]);
    expect((loaded as any).extra_field).toBe('kept');
  });
});

describe('executors list answers', () => {
  const env = (data: any) => {
    let current = data;
    const ctx = ctxFor(data, 'willBasedEstatePlan2Person', { update: (fn) => (current = fn(current)) });
    return { env: { ctx, scope: { path: '' }, page: PAGES.executors }, result: () => current };
  };
  const start = setAnswer(setAnswer(initialFormData, 'spouse_info.first_name', 'Jane'), 'personal_info.first_name', 'John');
  const shortcut = (field: string) =>
    allBlocks(PAGES.executors.blocks).find((b) => b.type === 'radio' && b.field === field) as any;

  it('naming the other principal fills the initial executor and keeps the single answers in step', () => {
    const q = shortcut('will_info.name_second_principal_as_executor');
    const { env: e, result } = env(start);
    write(e, q.field, 'Yes', q.onSet);
    expect(result().will_info.initial_executors).toEqual([{ initial_executor: 'Jane', co_executor: '' }]);
    expect(result().will_info.primary_executor).toBe('Jane');
    const { env: e2, result: r2 } = env(result());
    write(e2, q.field, 'No', q.onSet);
    expect(r2().will_info.initial_executors).toEqual([{ initial_executor: '', co_executor: '' }]);
    expect(r2().will_info.primary_executor).toBe('');
  });

  it("the second person's shortcut names the client", () => {
    const q = shortcut('will_info.name_first_principal_as_executor');
    const { env: e, result } = env(start);
    write(e, q.field, 'Yes', q.onSet);
    expect(result().will_info.spouse_initial_executors).toEqual([{ initial_executor: 'John', co_executor: '' }]);
    expect(result().will_info.spouse_primary_executor).toBe('John');
  });

  it('add buttons append the old blank entries', () => {
    const { env: e, result } = env(start);
    act(e, { add: 'will_info.successor_executors' });
    expect(result().will_info.successor_executors).toEqual([{ successor_agent_to_serve: '', second_successor_coagent_to_serve: '' }]);
    const { env: e2, result: r2 } = env(start);
    act(e2, { add: 'will_info.spouse_initial_executors' });
    expect(r2().will_info.spouse_initial_executors).toEqual([{ initial_executor: '', co_executor: '' }]);
  });
});
