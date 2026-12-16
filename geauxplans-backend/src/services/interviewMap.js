/**
 * Interview map: which GeauxPlans interview question fills which catalog field,
 * and which templates use it.
 *
 * The interview is hand-written React (pages/POAForm.tsx) and its answers reach
 * the catalog only through knacklyMapping.transformFormDataToKnackly. Nothing
 * declares the link, so it is measured: a sample submission that answers every
 * question is mapped once, then each answer is changed on its own and the
 * catalog fields that change with it are recorded. That stays right when the
 * mapping changes, with no list to keep up by hand.
 *
 * A template field is then one of:
 *   interview  a question fills it (for the plans that use the template)
 *   rule       the catalog works it out (formula, text template, table lookup)
 *   missing    a catalog question GeauxPlans never asks: prints blank
 *   unknown    not a name the catalog knows at all: prints blank
 *
 * GeauxCounsel builds its interview from the same catalog, so exportMap() also
 * writes each plan's questions as a GeauxCounsel layout (rows of question cells
 * naming catalog properties) for porting.
 */

const fs = require('fs');
const path = require('path');
const { transformFormDataToKnackly, FORM_TYPE_TO_APP } = require('./knacklyMapping');

const DATA_DIR = process.env.DOCGEN_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const CATALOGS = ['EstatePlanning', 'EstateAdmin', 'BusinessPlanning'];

// ─── A submission that answers everything ─────────────────────────────────────

const ROBERT = 'Robert James Smith';
const EMILY = 'Emily Rose Johnson';
const ACME = 'Acme Trust Company';

const person = (first, middle, last, extra = {}) => ({
  first_name: first, middle_name: middle, surname: last, suffix: 'Jr.',
  date_of_birth: '1985-04-12', gender: 'Male', last_4_ssn_digits: '4321',
  phone_number: '(225) 555-0100',
  street_address: '55 Oak Lane', street_address_2: 'Apt 2', city: 'Baton Rouge',
  state: 'Louisiana', zip: '70802', parish: 'East Baton Rouge',
  ...extra,
});

const agents = (first) => ({ person_to_serve: first, second_coagent_person_to_serve: EMILY, agents_serve_alone: 'No' });
const successors = () => [{ successor_agent_to_serve: EMILY, second_successor_coagent_to_serve: ROBERT, agents_serve_alone: 'No' }];

const poa = (first) => ({
  springing_poa: 'No', revoke_prior_poa: 'Yes',
  fpoa_initial_agents: agents(first),
  has_appointer_successor_agents: 'Yes',
  successor_agents: successors(),
});
const hcpoa = (first) => ({
  springing_poa: 'Yes', revoke_prior_poa: 'Yes',
  wish_to_be_organ_donor: 'Yes', wish_to_donate_body_to_science: 'No', no_blood_transfusion: 'No',
  hcpoa_initial_agents: agents(first),
  has_appointed_successor_agents: 'Yes',
  successor_agents: successors(),
});
const hcd = (key) => ({ life_support_option: 'CHOOSE', [key]: ['Nutr', 'Hydr'], extend_hcd: 'Yes', hcd_days: 14, hcd_sooner_longer: 'longer' });

const residuary = () => [
  { id: 'rd_1', recipient: ROBERT, share_percent: '60', how_receive: 'Outright', trust_until_age: '' },
  {
    id: 'rd_2', recipient: EMILY, share_percent: '40', how_receive: 'In Trust', trust_until_age: '30',
    distribution_ages: ['25', '30'], initial_trustee: ROBERT, initial_co_trustee: ACME,
    has_successor_trustees: 'Yes', successor_trustees: [{ person_to_serve: ACME, second_person_to_serve: ROBERT }],
    pay_for_education: 'Yes', include_trade_schools: 'Yes',
  },
];
const bequests = () => [{ id: 'sb_1', recipient: EMILY, description: 'my jewelry collection', multiple_recipients: 'Yes', second_recipient: ROBERT }];

function sampleForm(formType) {
  const married = /2Person$/.test(formType);
  const trust = /^trust/.test(formType);
  const data = {
    esign: true,
    governing_law: 'Louisiana',
    children_as_agents: 'Yes',
    children: [person('Lily', 'Anne', 'Smith', { parentage: 'Joint', same_address_as_parent: false, deceased: false, disinherit: false })],
    personal_info: person('John', 'Michael', 'Smith'),
    people_or_entities_who_will_serve_as_agents: {
      parties: [
        { id: 'party_1', type_of_party: 'An individual person', relationship_with_person: 'Son', same_address_as_person_granting_power_of_attorney: false, ...person('Robert', 'James', 'Smith', { suffix: '' }) },
        { id: 'party_2', type_of_party: 'An individual person', relationship_with_person: 'Daughter', same_address_as_person_granting_power_of_attorney: false, ...person('Emily', 'Rose', 'Johnson', { suffix: '' }) },
        {
          id: 'party_3', type_of_party: 'An entity', entity_name: ACME, entity_type: 'Corporation', last_4_ein_digits: '9876',
          street_address: '1 Bank Plaza', street_address_2: '', city: 'New Orleans', state: 'Louisiana', zip: '70112', parish: 'Orleans',
          signers: [{ first_name: 'Sam', middle_name: 'T', surname: 'Banks', suffix: '', title: 'Trust Officer' }],
        },
      ],
    },
    fpoa: poa(ROBERT),
    hcpoa: hcpoa(ROBERT),
    hcd: hcd('client_hcds'),
    will_info: {
      initial_executors: [{ initial_executor: ROBERT, co_executor: EMILY }],
      successor_executors: [{ successor_agent_to_serve: EMILY, second_successor_coagent_to_serve: ROBERT, agents_serve_alone: 'No' }],
      spouse_initial_executors: [{ initial_executor: EMILY, co_executor: ROBERT }],
      spouse_successor_executors: [{ successor_agent_to_serve: ROBERT, second_successor_coagent_to_serve: '', agents_serve_alone: 'Yes' }],
      primary_guardian: EMILY,
      backup_guardian: ROBERT,
      distribution_age: '25',
      has_specific_bequests: true,
      specific_bequests: bequests(),
      residuary_distribution: residuary(),
      distributions_equal: false,
    },
  };
  if (married) {
    data.spouse_info = person('Mary', 'Anne', 'Smith', { gender: 'Female', same_address_as_primary: false });
    data.spouse_fpoa = poa(EMILY);
    data.spouse_hcpoa = hcpoa(EMILY);
    data.spouse_hcd = hcd('spouse_hcds');
  }
  if (trust) {
    data.trust_info = {
      settlor_as_trustee: true,
      trustees: [{ trustee_to_serve: ROBERT, second_trustee_person_to_serve: EMILY }],
      marital_trust_type: married ? 'AB' : 'NoMarital',
      appoint_tutor: true, tutor: EMILY, under_tutor: ROBERT,
      has_successor_tutors: 'Yes', successor_tutors: [{ successor_tutor_to_serve: ROBERT }],
      has_specific_bequests: true,
      specific_bequests: bequests(),
      residuary_distribution: residuary(),
      distributions_equal: false,
    };
    data.dor = { parish_where_home_is_located: 'East Baton Rouge', have_full_legal_description_for_home: 'Yes', full_legal_description: 'Lot 5, Square 2, Oak Subdivision' };
  }
  return data;
}

// ─── Measuring the mapping ────────────────────────────────────────────────────

const clone = (v) => JSON.parse(JSON.stringify(v));

/** Every answer in a submission, as [path segments], walking into lists. */
function leaves(value, at = [], out = []) {
  if (Array.isArray(value)) value.forEach((v, i) => leaves(v, [...at, i], out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (k !== 'id') leaves(v, [...at, k], out);
  } else out.push(at);
  return out;
}

/** Every value in a record, keyed by its path with list positions. */
function flatten(value, at = '', out = new Map()) {
  if (Array.isArray(value)) value.forEach((v, i) => flatten(v, `${at}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (k !== 'id$') flatten(v, at ? `${at}.${k}` : k, out);
  } else out.set(at, value);
  return out;
}

const general = (p) => p.replace(/\[\d+\]/g, '[]');
const formPath = (segs) => segs.map((s) => (typeof s === 'number' ? '[]' : s)).join('.').replace(/\.\[\]/g, '[]');

const PARTY_NAMES = [ROBERT, EMILY, ACME];

/** A different answer to the same question. */
function changed(value, marker) {
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') return value + 1;
  const s = String(value);
  const party = PARTY_NAMES.indexOf(s);
  if (party >= 0) return PARTY_NAMES[(party + 1) % PARTY_NAMES.length];
  if (s === 'Yes') return 'No';
  if (s === 'No') return 'Yes';
  return marker;
}

/** The name the form's person pickers store for a party. */
const displayName = (p) =>
  p.type_of_party === 'An entity' ? p.entity_name : [p.first_name, p.middle_name, p.surname].filter(Boolean).join(' ');

/**
 * Renaming a person also changes the answer every person picker stored, as it
 * does in the form; otherwise the pickers stop matching and the mapping refuses.
 */
function followRenames(base, data) {
  const before = base.people_or_entities_who_will_serve_as_agents.parties.map(displayName);
  const after = data.people_or_entities_who_will_serve_as_agents.parties.map(displayName);
  const renames = new Map(before.map((n, i) => [n, after[i]]).filter(([a, b]) => a !== b));
  if (!renames.size) return;
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'string' && renames.has(x) ? (v[i] = renames.get(x)) : walk(x)));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && renames.has(x)) v[k] = renames.get(x);
        else walk(x);
      }
    }
  };
  walk(data);
}

/**
 * For one form type: each question's path and the record fields it fills.
 * An answer copied straight through is found by its marker; one that only
 * steers the mapping (a yes/no gate, a person picked from a list) by what changed.
 */
function measure(formType) {
  const base = sampleForm(formType);
  const before = flatten(transformFormDataToKnackly(base, formType));
  const questions = new Map();
  for (const segs of leaves(base)) {
    const marker = `qz${segs.join('').replace(/\W/g, '').toLowerCase()}qz`;
    const data = clone(base);
    let at = data;
    for (const s of segs.slice(0, -1)) at = at[s];
    const last = segs[segs.length - 1];
    at[last] = changed(at[last], marker);
    followRenames(base, data);
    let after;
    try {
      after = flatten(transformFormDataToKnackly(data, formType));
    } catch {
      continue;
    }

    const direct = [...after].filter(([, v]) => typeof v === 'string' && v.includes(marker)).map(([k]) => k);
    let fills = direct;
    if (!fills.length) {
      const keys = new Set([...before.keys(), ...after.keys()]);
      fills = [...keys].filter((k) => before.get(k) !== after.get(k));
    }
    if (!fills.length) continue;
    const key = formPath(segs);
    if (!questions.has(key)) questions.set(key, new Set());
    fills.forEach((f) => questions.get(key).add(general(f)));
  }
  return { questions, written: [...before.keys()].map(general) };
}

// ─── Labels ───────────────────────────────────────────────────────────────────

const SECTIONS = {
  personal_info: 'You',
  spouse_info: 'Spouse',
  'people_or_entities_who_will_serve_as_agents.parties[]': 'People & entities',
  children: 'Children',
  fpoa: 'Financial POA',
  spouse_fpoa: 'Spouse’s financial POA',
  hcpoa: 'Healthcare POA',
  spouse_hcpoa: 'Spouse’s healthcare POA',
  hcd: 'Healthcare directive',
  spouse_hcd: 'Spouse’s healthcare directive',
  will_info: 'Will',
  trust_info: 'Trust',
  dor: 'Home donation',
};

const WORDS = {
  surname: 'last name',
  last_4_ssn_digits: 'last 4 of SSN',
  last_4_ein_digits: 'last 4 of EIN',
  hcds: 'treatments to continue',
  client_hcds: 'treatments to continue',
  spouse_hcds: 'treatments to continue',
  fpoa_initial_agents: 'agents',
  hcpoa_initial_agents: 'agents',
  person_to_serve: 'agent',
  second_coagent_person_to_serve: 'co-agent',
  successor_agent_to_serve: 'successor',
  second_successor_coagent_to_serve: 'successor’s co-agent',
  children_as_agents: 'has children',
  esign: 'signs electronically',
  governing_law: 'governing law',
  primary_guardian: 'tutor',
  backup_guardian: 'undertutor',
  springing_poa: 'starts only on incapacity',
  revoke_prior_poa: 'revokes earlier ones',
  extend_hcd: 'extend',
  hcd_days: 'days',
  hcd_sooner_longer: 'sooner or longer',
  has_appointer_successor_agents: 'has successor agents',
  has_appointed_successor_agents: 'has successor agents',
};

function labelOf(key) {
  let section = '';
  let rest = key;
  for (const s of Object.keys(SECTIONS).sort((a, b) => b.length - a.length)) {
    if (key === s || key.startsWith(`${s}.`) || key.startsWith(`${s}[]`)) {
      section = SECTIONS[s];
      rest = key.slice(s.length).replace(/^\[\]/, '').replace(/^\./, '');
      break;
    }
  }
  const words = rest
    .split(/\.|\[\]/)
    .filter(Boolean)
    .map((w) => WORDS[w] || w.replace(/_/g, ' '));
  const text = words.join(' › ');
  const nice = text ? text[0].toUpperCase() + text.slice(1) : '';
  return [section, nice].filter(Boolean).join(' › ') || key;
}

// ─── The catalog ──────────────────────────────────────────────────────────────

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Property labels can hold engine fields; keep the words only. */
const plainLabel = (s) =>
  String(s || '')
    .replace(/\{\[[\s\S]*?\]\}/g, '…')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

let catalogIndex = null;

/** Every name the catalog knows: questions (with their wording) and rules. */
function getCatalog() {
  if (catalogIndex) return catalogIndex;
  const questions = new Map();
  const rules = new Set();
  const addModel = (m) => {
    if (!m) return;
    rules.add(m.name);
    for (const p of m.properties || []) if (!questions.has(p.name)) questions.set(p.name, { label: plainLabel(p.label), type: p.type, model: m.name, isList: Boolean(p.isList), options: p.options });
    for (const f of m.formulas || []) rules.add(f.name);
    for (const t of m.templates || []) rules.add(t.name);
    for (const a of m.apps || []) rules.add(a.name);
  };
  for (const name of CATALOGS) addModel(readJson(path.join(DATA_DIR, 'catalogs', name, `${name}.json`)));
  for (const f of safeReaddir(path.join(DATA_DIR, 'models'))) addModel(readJson(path.join(DATA_DIR, 'models', f)));
  for (const f of safeReaddir(path.join(DATA_DIR, 'tables'))) {
    const raw = readJson(path.join(DATA_DIR, 'tables', f));
    const rows = Array.isArray(raw) ? raw : raw?.data || [];
    rules.add(f.replace(/\.json$/, ''));
    for (const row of rows.slice(0, 5)) Object.keys(row || {}).forEach((k) => rules.add(k));
  }
  // A property the mapping fills is a question even when a model also defines a
  // formula of that name; the reverse (a rule with no property) stays a rule.
  for (const q of questions.keys()) rules.delete(q);
  catalogIndex = { questions, rules };
  return catalogIndex;
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
}

// ─── The map ──────────────────────────────────────────────────────────────────

let built = null;

/**
 * Per form type: the questions and the catalog names they fill.
 * `byName` is catalog name → [{ key, label }] of the questions that fill it.
 */
function getMap() {
  if (built) return built;
  const forms = {};
  for (const formType of Object.keys(FORM_TYPE_TO_APP)) {
    const { questions: measured, written } = measure(formType);
    const questions = [...measured].map(([key, fills]) => ({ key, label: labelOf(key), fills: [...fills].sort() }));
    const byName = new Map();
    for (const q of questions) {
      for (const f of q.fills) {
        for (const part of f.split(/\.|\[\]/).filter(Boolean)) {
          if (!byName.has(part)) byName.set(part, []);
          if (!byName.get(part).some((x) => x.key === q.key)) byName.get(part).push({ key: q.key, label: q.label });
        }
      }
    }
    // Written for every submission of this plan, whatever the answers (MarriedTF
    // follows the plan type, for one): filled, though no single question drives it.
    for (const f of written) {
      for (const part of f.split(/\.|\[\]/).filter(Boolean)) {
        if (!byName.has(part)) byName.set(part, [{ key: '(plan)', label: 'Set from the plan the client bought' }]);
      }
    }
    forms[formType] = { app: FORM_TYPE_TO_APP[formType], questions, byName };
  }
  built = { forms };
  return built;
}

/** Form types whose plan uses a template; every form type when no plan lists it. */
function formTypesFor(plans) {
  const all = Object.keys(FORM_TYPE_TO_APP);
  if (!plans || !plans.length) return all;
  const picked = all.filter((ft) => plans.includes(FORM_TYPE_TO_APP[ft].replace(/ Solo Documents$/, '')));
  return picked.length ? picked : all;
}

/**
 * Status of each catalog name for a template's plans.
 * @returns {(name: string) => { status, questions, label }}
 */
function classifier(plans) {
  const { forms } = getMap();
  const { questions: catalogQuestions, rules } = getCatalog();
  const types = formTypesFor(plans);
  return (name) => {
    const asked = [];
    for (const ft of types) {
      for (const q of forms[ft].byName.get(name) || []) if (!asked.some((x) => x.key === q.key)) asked.push(q);
    }
    const label = catalogQuestions.get(name)?.label || '';
    if (asked.length) return { status: 'interview', questions: asked, label };
    if (rules.has(name)) return { status: 'rule', questions: [], label };
    if (catalogQuestions.has(name)) return { status: 'missing', questions: [], label };
    return { status: 'unknown', questions: [], label };
  };
}

const BLANK = new Set(['missing', 'unknown']);

/**
 * Every name a template's fields use, with its status.
 * @param {string[]} plans  the template's plans (docTemplates library entry)
 * @param {Set<string>} names  from docTemplates.readFields
 */
function classifyNames(plans, names) {
  const classify = classifier(plans);
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, ...classify(name) }));
}

/** Names that would print blank (no question or rule fills them). */
function blankNames(plans, names) {
  const classify = classifier(plans);
  return [...names].filter((n) => BLANK.has(classify(n).status)).sort();
}

/**
 * The interview-filled catalog paths, for the AI: what it may put in a new field.
 * @returns {{ path: string, question: string }[]}
 */
function fillablePaths(plans) {
  const { forms } = getMap();
  const out = new Map();
  for (const ft of formTypesFor(plans)) {
    for (const q of forms[ft].questions) {
      for (const f of q.fills) {
        const p = f.replace(/\[\]/g, '');
        if (!out.has(p)) out.set(p, q.label);
      }
    }
  }
  return [...out].map(([p, question]) => ({ path: p, question })).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * The whole map, ready to import into GeauxCounsel.
 * `layouts` are GeauxEngineLayout-shaped: one per plan, a row per question,
 * each cell naming the catalog property it fills.
 *
 * @param {{name:string,title:string,plans:string[],names:Set<string>}[]} templates
 */
function exportMap(templates) {
  const { forms } = getMap();
  const layouts = Object.entries(forms).map(([formType, f]) => ({
    name: `GeauxPlans – ${f.app}`,
    formType,
    app: f.app,
    columnCount: 1,
    rows: f.questions.map((q) => [
      {
        class: 'question',
        content: q.fills[0].split('[]').join('').split('.').pop(),
        expr: '',
        list: [],
        span: 1,
        geauxplans: { key: q.key, label: q.label, fills: q.fills },
      },
    ]),
  }));
  return {
    format: 'geauxplans-interview-map/1',
    generatedAt: new Date().toISOString(),
    catalog: 'EstatePlanning',
    note: 'layouts follow GeauxCounsel’s GeauxEngineLayout shape; each cell names the catalog property a GeauxPlans question fills (geauxplans.fills has the full paths).',
    layouts,
    templates: templates.map((t) => ({
      name: t.name,
      title: t.title,
      plans: t.plans,
      fields: classifyNames(t.plans, t.names).map(({ name, status, questions }) => ({
        name,
        status,
        questions: questions.map((q) => q.key),
      })),
    })),
  };
}

/**
 * The catalog for the Interview Designer: every catalog property with its label
 * and type, and per plan the GeauxPlans questions that fill it ('(plan)' when the
 * plan itself sets it); plus the names worked out by rules.
 */
function designerCatalog() {
  const { questions, rules } = getCatalog();
  const { forms } = getMap();
  const properties = [...questions.entries()]
    .map(([name, q]) => {
      const filledBy = {};
      for (const [formType, f] of Object.entries(forms)) {
        const hits = f.byName.get(name);
        if (hits && hits.length) filledBy[formType] = hits;
      }
      let options = [];
      try {
        const raw = typeof q.options === 'string' ? JSON.parse(q.options) : q.options;
        if (Array.isArray(raw)) options = raw.map((o) => ({ value: String(o.Name ?? o.name ?? ''), label: String(o.Description ?? o.Name ?? '') })).filter((o) => o.value);
      } catch {
        options = [];
      }
      return { name, label: q.label, type: q.type, model: q.model, isList: q.isList, options, filledBy };
    })
    .sort((a, b) => a.model.localeCompare(b.model) || a.name.localeCompare(b.name));
  return { properties, rules: [...rules].sort() };
}

module.exports = {
  designerCatalog,
  getMap,
  classifyNames,
  blankNames,
  fillablePaths,
  exportMap,
  BLANK,
  _internal: { sampleForm, measure, labelOf, formTypesFor },
};
