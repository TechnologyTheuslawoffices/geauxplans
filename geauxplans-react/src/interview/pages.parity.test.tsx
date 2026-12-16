import React from 'react';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA } from './formData';
import { act, allBlocks, buildDefaults, runChecks, setAnswer, write } from './engine';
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
