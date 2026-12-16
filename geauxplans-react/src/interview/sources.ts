/**
 * Named pieces the question lists refer to:
 * - VARS: {tokens} in wording, e.g. {client}, {ordinal}, {name:spouse_info}
 * - SOURCES: answer lists for `{ "from": ... }` choices, e.g. usStates, agentParties
 * - EFFECTS: named follow-ups after an answer is written (`onSet.run`)
 * - ROWS: display rows a `rows` block draws once each (e.g. review summary lines)
 */

import type { Env, Option } from './engine';
import { getAnswer, getAll, resolve, read, sumOf, flagsFor, setAnswer } from './engine';
import { SUFFIX_OPTIONS, RELATIONSHIP_OPTIONS, ENTITY_TYPE_OPTIONS, ENTITY_ROLE_OPTIONS, US_STATES, getCountiesForState } from './lists';
import { LA_CITIES } from '../data/louisianaCities';

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

type Named = { first_name?: string; middle_name?: string; surname?: string; suffix?: string } | undefined;

/** First, middle and last name, blanks left out. */
export const nameOf = (p: Named) => [p?.first_name, p?.middle_name, p?.surname].map((s) => (s || '').trim()).filter(Boolean).join(' ');
/** The name with its suffix. */
export const fullNameOf = (p: Named) =>
  [p?.first_name, p?.middle_name, p?.surname, p?.suffix].map((s) => (s || '').trim()).filter(Boolean).join(' ');

/** How a party is named in every dropdown (entities by name; people with suffix). */
export function partyDisplayName(party: any): string {
  if (party?.type_of_party === 'An entity') return party.entity_name || 'Unnamed Entity';
  return fullNameOf(party) || 'Unnamed Person';
}

export function ordinal(index: number): string {
  const ordinals = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
  return ordinals[index] || `${index + 1}th`;
}

const parties = (data: any): any[] => data?.people_or_entities_who_will_serve_as_agents?.parties || [];

/** Everyone who can be named an agent: every Other Parties entry, then every child. */
export function agentPartyNames(data: any): string[] {
  const kids = (data?.children || []).map((c: any) => partyDisplayName({ ...c, type_of_party: 'An individual person' }));
  return [...parties(data).map(partyDisplayName), ...kids];
}

/** Beneficiary pool: named parties and named children, no repeats. */
export function beneficiaryNames(data: any): string[] {
  const partyNames = parties(data).map(partyDisplayName).filter(Boolean);
  const childNames = (data?.children || []).map(fullNameOf).filter(Boolean);
  return Array.from(new Set([...partyNames, ...childNames]));
}

/** First, middle and last name as typed, blanks left out (no trimming; the old pages' way). */
const joinedName = (p: Named) => [p?.first_name, p?.middle_name, p?.surname].filter(Boolean).join(' ');

/**
 * Who can be an executor in a principal's will (`client` / `spouse`): the
 * other principal, then the beneficiary pool, no repeats.
 */
export function executorNames(data: any, principal: string | undefined): string[] {
  const other = principal === 'spouse' ? joinedName(data?.personal_info) : joinedName(data?.spouse_info);
  return Array.from(new Set([other, ...beneficiaryNames(data)].filter(Boolean)));
}

/** The client's name for the sole-executor answer: as {client} shows it. */
const clientName = (data: any) => joinedName(data?.personal_info) || 'Principal';
/** The second person's name, or "Second Person". */
const spouseName = (data: any) => joinedName(data?.spouse_info) || 'Second Person';

const asOptions = (values: string[]): Option[] => values.map((v) => ({ value: v, label: v }));

// ---------------------------------------------------------------------------
// {tokens}
// ---------------------------------------------------------------------------

type Var = (arg: string | undefined, env: Env) => string;

export const VARS: Record<string, Var> = {
  /** This page's step number. */
  step: (_, { ctx }) => String(ctx.step),
  /** The client's name, or "Principal". */
  client: (_, { ctx }) => [ctx.data.personal_info?.first_name, ctx.data.personal_info?.middle_name, ctx.data.personal_info?.surname].filter(Boolean).join(' ') || 'Principal',
  /** "Second Principal" on POA plans, "Second Person" otherwise. */
  secondLabel: (_, { ctx }) => (flagsFor(ctx.formType).isPOA ? 'Second Principal' : 'Second Person'),
  /** The second person's first name, or the second label. */
  spouse: (_, env) => env.ctx.data.spouse_info?.first_name || VARS.secondLabel(undefined, env),
  /** "First Principal" on POA plans, "First Person" otherwise. */
  firstLabel: (_, { ctx }) => (flagsFor(ctx.formType).isPOA ? 'First Principal' : 'First Person'),
  /** Name (no suffix) of the person at the path. */
  name: (arg, env) => nameOf(read(env, arg || '@')),
  /** Name with suffix of the person at the path. */
  fullName: (arg, env) => fullNameOf(read(env, arg || '@')),
  /** Dropdown name of the party at the path. */
  partyName: (arg, env) => partyDisplayName(read(env, arg || '@')),
  /** This entry's position: 0-based, 1-based, or First/Second... */
  index: (_, { scope }) => String(scope.index ?? 0),
  number: (_, { scope }) => String((scope.index ?? 0) + 1),
  ordinal: (_, { scope }) => ordinal(scope.index ?? 0),
  /** Ordinal for the next entry of the list at the path. */
  ordinalOf: (arg, env) => ordinal(((read(env, arg || '@') as unknown[]) || []).length),
  /** "Parish" when the state at the path is Louisiana, else "County". */
  parishWord: (arg, env) => (read(env, arg || '@') === 'Louisiana' ? 'Parish' : 'County'),
  /** "+" when the panel is closed, "−" when open. */
  toggle: (arg, { ctx }) => (getAnswer(ctx.ui, `collapsed.${arg}`) ? '+' : '−'),
  /** First, middle and last name of the person at the path, as typed (no suffix); blank when none. */
  joined: (arg, env) => joinedName(read(env, arg || '@')),
  /** "Yes" when the answer at the path is set (true / non-blank), else "No". */
  yesNo: (arg, env) => (read(env, arg || '@') ? 'Yes' : 'No'),
  /** How many entries the list at the path has. */
  count: (arg, env) => String(((read(env, arg || '@') as unknown[]) || []).length),
  /** Successor trustees at the path (a list of trustee entries): "A & B; C", or "None named". */
  trusteeList: (arg, env) =>
    ((read(env, arg || '@') as any[]) || [])
      .map((t) => [t.trustee_to_serve, t.second_trustee_person_to_serve].filter(Boolean).join(' & '))
      .filter(Boolean)
      .join('; ') || 'None named',
  /** The trust's residuary beneficiaries (section at the path, e.g. trust_info): name, share, in-trust age. */
  trustShares: (arg, env) => {
    const info = read(env, arg || '@');
    return (
      ((info?.residuary_distribution as any[]) || [])
        .map(
          (d) =>
            `${d.recipient || '(unnamed)'}${info?.distributions_equal ? '' : ` (${d.share_percent || 0}%)`}${
              d.how_receive === 'In Trust' ? ` in trust to age ${d.trust_until_age || '?'}` : ''
            }`
        )
        .join('; ') || 'None named'
    );
  },
  /** The will's residuary distribution (section at the path, e.g. will_info), or "Not specified". */
  willShares: (arg, env) => {
    const info = read(env, arg || '@');
    const dist = (info?.residuary_distribution as any[]) || [];
    if (dist.length === 0) return 'Not specified';
    if (info?.distributions_equal) return `Equally among ${dist.map((d) => d.recipient).filter(Boolean).join(', ')}`;
    return dist.map((d) => `${d.recipient || '—'} (${d.share_percent || '0'}%)`).join(', ');
  },
  /** Specific bequests at the path: "description → recipient; ...". */
  bequestList: (arg, env) =>
    ((read(env, arg || '@') as any[]) || []).map((b) => `${b.description || '—'} → ${b.recipient || '—'}`).join('; '),
  /** Life support choice at the path in words. */
  lifeSupport: (arg, env) =>
    ({ ALL: 'Use all life-sustaining measures', NONE: 'Withhold all life-sustaining measures', CHOOSE: 'Selectively withhold specific measures' } as Record<string, string>)[
      read(env, arg || '@')
    ] || 'Not selected',
  /** Treatments kept (Nutr / Hydr codes at the path) in words; retired codes left out. */
  hcdChoices: (arg, env) => {
    const labels: Record<string, string> = { Nutr: 'Nutrition/Feeding Tube', Hydr: 'Hydration' };
    return ((read(env, arg || '@') as string[]) || []).filter((c) => c in labels).map((c) => labels[c]).join(', ') || 'None selected';
  },
  /** Total of a.*.b, rounded to 2 places. */
  sumOf: (arg, env) => String(Math.round(sumOf(env, arg || '') * 100) / 100),
};

// ---------------------------------------------------------------------------
// Answer lists
// ---------------------------------------------------------------------------

type Source = (arg: string | undefined, env: Env) => Option[];

export const SOURCES: Record<string, Source> = {
  suffixes: () => asOptions(SUFFIX_OPTIONS),
  relationships: () => asOptions(RELATIONSHIP_OPTIONS),
  entityTypes: () => ENTITY_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  entityRoles: () => asOptions(ENTITY_ROLE_OPTIONS),
  usStates: () => US_STATES.map((s) => ({ value: s.value, label: s.value })),
  /** Parishes (Louisiana) or counties of the state answered at the path. */
  counties: (arg, env) => asOptions(getCountiesForState(read(env, arg || '') || '')),
  /** Louisiana cities, narrowed to the parish answered at the path when there is one. */
  laCities: (arg, env) => {
    const parish = arg ? read(env, arg) : '';
    return LA_CITIES.filter(([, ps]) => !parish || ps.includes(parish)).map(([city]) => ({ value: city, label: '' }));
  },
  /** Every Other Parties entry and every child, by dropdown name. */
  agentParties: (_, { ctx }) => asOptions(agentPartyNames(ctx.data)),
  /** Named parties and children, no repeats. */
  beneficiaries: (_, { ctx }) => asOptions(beneficiaryNames(ctx.data)),
  /** Who can be an executor in a principal's will (arg `client` or `spouse`). */
  executors: (arg, { ctx }) => asOptions(executorNames(ctx.data, arg)),
  /**
   * Children's trust trustee choices: every Other Parties entry, valued "first surname"
   * (or the entity name when that is blank) and labelled by entity name for entities.
   */
  childrenTrustees: (_, { ctx }) =>
    parties(ctx.data).map((p: any) => {
      const person = `${p.first_name} ${p.surname}`.trim();
      return { value: person || p.entity_name, label: p.type_of_party === 'An entity' ? p.entity_name : person };
    }),
  /** The names of the entries of the list at the path (`a.*.b` allowed). */
  answers: (arg, env) => asOptions(getAll(env.ctx.data, resolve(arg || '', env.scope)).filter(Boolean)),
};

// ---------------------------------------------------------------------------
// Display rows (a `rows` block draws its blocks once per row; `@.x` reads the row)
// ---------------------------------------------------------------------------

type Rows = (arg: string | undefined, env: Env) => Record<string, unknown>[];

export const ROWS: Record<string, Rows> = {
  /**
   * The review lines for a principal's executors (arg `client` or `spouse`):
   * each named initial executor (or "Not selected"), then each named successor,
   * numbered when there is more than one. Row: { label, value, last }.
   */
  executorLines: (arg, { ctx }) => {
    const wi = ctx.data?.will_info;
    const pre = arg === 'spouse' ? 'spouse_' : '';
    const inits = ((wi?.[`${pre}initial_executors`] as any[]) || []).filter((e) => e.initial_executor);
    const succs = ((wi?.[`${pre}successor_executors`] as any[]) || []).filter((e) => e.successor_agent_to_serve);
    const lines: { label: string; value: string; last?: boolean }[] = [];
    if (inits.length) {
      inits.forEach((e, i) =>
        lines.push({
          label: `Initial Executor${inits.length > 1 ? ` ${i + 1}` : ''}`,
          value: e.co_executor ? `${e.initial_executor} (with ${e.co_executor})` : e.initial_executor,
        })
      );
    } else lines.push({ label: 'Initial Executor', value: 'Not selected' });
    succs.forEach((e, i) =>
      lines.push({
        label: `Successor Executor${succs.length > 1 ? ` ${i + 1}` : ''}`,
        value: e.second_successor_coagent_to_serve
          ? `${e.successor_agent_to_serve} (with ${e.second_successor_coagent_to_serve})`
          : e.successor_agent_to_serve,
      })
    );
    return lines.map((l, i) => ({ ...l, last: i === lines.length - 1 }));
  },
};

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

type Effect = (data: any, args: Record<string, string>) => any;

export const EFFECTS: Record<string, Effect> = {
  /**
   * Picking a Louisiana city that lies in one parish fills the parish in.
   * args: city, state, parish (paths).
   */
  cityParish: (data, { city, state, parish }) => {
    const name = String(getAnswer(data, city) || '');
    const parishes = LA_CITIES.find(([c]) => c.toLowerCase() === name.trim().toLowerCase())?.[1];
    if (getAnswer(data, state) === 'Louisiana' && parishes?.length === 1 && getAnswer(data, parish) !== parishes[0]) {
      return setAnswer(data, parish, parishes[0]);
    }
    return data;
  },
  /**
   * The "name the other principal as sole executor" answer. Yes makes the other
   * principal the only initial executor; No clears them from the initial list.
   * args: answer (the Yes/No path), list (the initial executors), other (`client` or `spouse`).
   */
  soleExecutor: (data, { answer, list, other }) => {
    const name = other === 'client' ? clientName(data) : spouseName(data);
    const choice = getAnswer(data, answer);
    if (choice === 'Yes') return setAnswer(data, list, [{ initial_executor: name, co_executor: '' }]);
    if (choice === 'No') {
      const rows = (getAnswer(data, list) as any[]) || [];
      return setAnswer(data, list, rows.map((r) => (r.initial_executor === name ? { ...r, initial_executor: '' } : r)));
    }
    return data;
  },
  /** Empty the list at `field` (e.g. answering "No" drops the entries). */
  clearList: (data, { field }) => setAnswer(data, field, []),
  /**
   * "+ Add another age" on an In Trust row: a blank age after the ages, or after
   * the single legacy age (`first`) when there is no age list yet.
   */
  addAge: (data, { ages, first }) => {
    const list = getAnswer(data, ages);
    const base = Array.isArray(list) && list.length ? [...list] : [getAnswer(data, first) || ''];
    return setAnswer(data, ages, [...base, '']);
  },
  /** Remove the age at `at` and keep the single legacy age (`first`) equal to the new first age. */
  removeAge: (data, { at, first }) => {
    const cut = at.lastIndexOf('.');
    const listPath = at.slice(0, cut);
    const index = Number(at.slice(cut + 1));
    const next = ((getAnswer(data, listPath) as unknown[]) || []).filter((_, i) => i !== index);
    return setAnswer(setAnswer(data, listPath, next), first, next[0] || '');
  },
};
