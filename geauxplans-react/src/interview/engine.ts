/**
 * The rules behind the interview question lists (src/interview/pages/*.json):
 * what a list may say, and how answers are read, written, defaulted and checked.
 * QuestionPage.tsx draws a list; this file holds everything that is not drawing.
 *
 * Fields are dotted paths into the form data (`fpoa.successor_agents.0.x`).
 * Inside a repeating list `@.x` means "x of this entry" and `@@.x` the entry
 * one level up; `ui.x` is screen-only state that is never saved.
 */

import { VARS, SOURCES, EFFECTS } from './sources';

// ---------------------------------------------------------------------------
// The list format
// ---------------------------------------------------------------------------

/**
 * A condition. Name a subject — `field` (an answer), `count` (how many entries
 * a list has), `sum` (the total of `a.*.b`) or `flag` (a plan fact such as
 * isPOA) — and test it with any of the comparisons. Every part given must hold.
 */
export interface Cond {
  field?: string;
  count?: string;
  sum?: string;
  flag?: string;
  is?: boolean;
  equals?: unknown;
  notEquals?: unknown;
  in?: unknown[];
  empty?: boolean;
  truthy?: boolean;
  matches?: string;
  min?: number;
  max?: number;
  /** Shorthand for flag twoPerson. */
  twoPerson?: boolean;
  /** Some / every entry of the list at this path meets `where` (`@.` = the entry). */
  some?: string;
  every?: string;
  where?: Cond;
  all?: Cond[];
  any?: Cond[];
  not?: Cond;
}

/** Inline text: a string (with **bold**, *italic*, ***both*** and {tokens}), an element, or several. */
export type Inline = string | InlineNode | Inline[];
export interface InlineNode {
  /** Leave out to show `text` with no element around it (e.g. wording that only shows on some plans). */
  tag?: string;
  className?: string;
  style?: Record<string, string>;
  text?: Inline;
  showIf?: Cond;
}

export interface Option {
  value: string;
  label: string;
}
/** A fixed choice, or `from` to splice in a named list (see sources.ts). */
export type OptionDef =
  | { value: unknown; label: Inline; showIf?: Cond; attr?: string | null; id?: string }
  | { from: string; arg?: string };

/** What a button does. */
export type Action =
  | { add: string }
  | { remove: true }
  | { goTo: string }
  | { set: string; value: unknown }
  | { toggle: string }
  /** Apply a named effect (sources.ts) to the answers; `args` are paths (`@.x` allowed). */
  | { run: string; args?: Record<string, string> };

/** Run after an answer is written: copy answers in, or a named effect (sources.ts). */
export interface OnSet {
  when?: unknown;
  copy?: Record<string, string>;
  run?: string;
  args?: Record<string, string>;
}

interface Base {
  showIf?: Cond;
  className?: string;
}

interface QuestionBase extends Base {
  /** A name for the question itself (stable even if its wording changes). */
  key?: string;
  field: string;
  /** Catalog (document) fields this answer fills. */
  fills?: string[];
  label?: Inline;
  labelClassName?: string;
  required?: boolean;
  /** Starting answer for a new interview. */
  default?: unknown;
  /** The answer shown (select / radio) while the stored one is blank (missing or ''). */
  blankAs?: unknown;
  /** Draw the control with no wrapping div. */
  bare?: boolean;
  /** The control's HTML id (tokens allowed), which its label points at. */
  id?: string;
  onSet?: OnSet[];
}

export type Block =
  | (Base & { type: 'heading'; level: 2 | 3 | 4 | 5 | 6; text: Inline })
  | (Base & { type: 'text'; text: Inline })
  | (Base & { type: 'divider' })
  | (Base & { type: 'group'; blocks: Block[] })
  | (Base & {
      type: 'el';
      tag: string;
      style?: Record<string, string>;
      id?: string;
      /** Other fixed HTML attributes (e.g. a read-only input's value, readOnly, disabled). */
      attrs?: Record<string, unknown>;
      text?: Inline;
      blocks?: Block[];
    })
  | (Base & { type: 'list'; style?: Record<string, string>; ordered?: boolean; items: (Inline | { text: Inline; showIf?: Cond })[] })
  | (Base & {
      type: 'card';
      header?: Inline | Block[];
      headerClassName?: string;
      bodyClassName?: string;
      /** Header click shows/hides the body; the open/closed state is ui.collapsed.<key>. */
      collapse?: string;
      blocks: Block[];
    })
  | (Base & { type: 'alert'; variant: string; icon?: string; title?: Inline; blocks: Block[] })
  | (Base & { type: 'button'; text: Inline; icon?: string; action: Action })
  | (Base & { type: 'error'; field: string })
  | (Base & {
      type: 'repeat';
      field: string;
      blocks: Block[];
      /** The blank entry an "add" button appends. `{now}` becomes the time in ms. */
      newItem?: Record<string, unknown>;
      default?: unknown[];
    })
  | (Base & {
      type: 'rows';
      /** A named list of display rows (ROWS in sources.ts); the blocks are drawn once per row, `@.x` reading the row. */
      from: string;
      arg?: string;
      blocks: Block[];
    })
  | (QuestionBase & {
      type: 'input';
      inputType?: string;
      placeholder?: Inline;
      maxLength?: number;
      controlClassName?: string;
      /** phone: (504) 555-1234; digits: numbers only; number: store a number. */
      format?: 'phone' | 'digits' | 'number';
      autoComplete?: string;
      min?: number;
      max?: number;
      datalist?: { id: string; from: string; arg?: string; showIf?: Cond };
    })
  | (QuestionBase & { type: 'textarea'; rows?: number; placeholder?: Inline; controlClassName?: string })
  | (QuestionBase & {
      type: 'select';
      placeholder?: Inline;
      options: OptionDef[];
      controlClassName?: string;
      controlStyle?: Record<string, string>;
      /** false: never mark this dropdown invalid (its error shows elsewhere, e.g. an `error` block). */
      inlineError?: boolean;
      /** Hide a choice already picked in any of these fields (a.*.b allowed), unless it is this one's. */
      unique?: string[];
    })
  | (QuestionBase & {
      type: 'county';
      stateField: string;
      selectPlaceholder?: Inline;
      inputPlaceholder?: Inline;
      noStatePlaceholder?: Inline;
    })
  | (QuestionBase & {
      type: 'radio';
      name: string;
      inline?: boolean;
      /** Put the choices in their own div (default true). */
      group?: boolean;
      options: OptionDef[];
    })
  | (QuestionBase & { type: 'checkbox'; text: Inline; wrapClassName?: string })
  | (QuestionBase & { type: 'checkboxes'; options: OptionDef[] });

/** A check run when the client tries to leave the page: `when` true → show `message` at `error`. */
export interface Check {
  error: string;
  when: Cond;
  message: string;
}

export interface PageDef {
  page: string;
  title: string;
  /** Answers with no question on screen, set when an interview starts. */
  answers?: Record<string, unknown>;
  /** Answers kept equal to another answer (`from`), or `default` when that is empty. */
  derived?: { field: string; from: string; default?: unknown }[];
  checks?: Check[];
  blocks: Block[];
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface InterviewContext {
  data: any;
  formType: string;
  /** This page's step number. */
  step: number;
  errors: Record<string, string>;
  ui: Record<string, any>;
  setUi: (fn: (prev: Record<string, any>) => Record<string, any>) => void;
  update: (fn: (prev: any) => any) => void;
  clearError?: (key: string) => void;
  goTo?: (page: string) => void;
  /** Extra values for {tokens}, e.g. formTitle. */
  vars?: Record<string, string>;
}

/** Where a block sits: inside list entry `item` at `path`, or at the top (path ''). */
export interface Scope {
  path: string;
  item?: any;
  index?: number;
  parent?: Scope;
  /** A display row (a `rows` block): `@.x` reads the row itself, not the answers. */
  row?: boolean;
}

export const TOP: Scope = { path: '' };

export interface Env {
  ctx: InterviewContext;
  scope: Scope;
  page?: PageDef;
  /** Where the block being drawn sits in the page's block tree (Designer highlight). */
  at?: number[];
  /** The block path to highlight, joined with '.' (Designer only). */
  mark?: string;
}

/** Plan facts conditions can test with `flag`. */
export function flagsFor(formType: string): Record<string, boolean> {
  const isPOA = formType.includes('powerOfAttorney');
  return {
    twoPerson: formType.includes('2Person'),
    isPOA,
    isPOA2Person: formType === 'powerOfAttorneyForm2Person',
    isTrust: formType.includes('trustBased'),
    isWill: formType.includes('willBased'),
    isWill2Person: formType === 'willBasedEstatePlan2Person',
    isMinorChild: formType.includes('minorChild'),
  };
}

// ---------------------------------------------------------------------------
// Paths and answers
// ---------------------------------------------------------------------------

/** Turn `@.x`, `@@.x`, `@` into a full path. */
export function resolve(field: string, scope: Scope): string {
  if (field === '@') return scope.path;
  if (field.startsWith('@@.')) return resolve('@.' + field.slice(3), scope.parent || TOP);
  if (field.startsWith('@.')) return scope.path ? `${scope.path}.${field.slice(2)}` : field.slice(2);
  return field;
}

/** The answer stored at a dotted path. */
export function getAnswer(data: unknown, field: string): any {
  if (!field) return data;
  return field.split('.').reduce<any>((at, key) => (at == null ? undefined : at[key]), data);
}

/** Every value matched by a path with `*` steps (a.*.b). */
export function getAll(data: unknown, field: string): any[] {
  const parts = field.split('.');
  let at: any[] = [data];
  for (const p of parts) {
    const next: any[] = [];
    for (const v of at) {
      if (v == null) continue;
      if (p === '*') {
        if (Array.isArray(v)) next.push(...v);
      } else next.push(v[p]);
    }
    at = next;
  }
  return at;
}

/** A copy of `data` with `value` at `path`; missing steps are made (arrays for number steps). */
export function setAnswer(data: any, path: string, value: unknown): any {
  const [head, ...rest] = path.split('.');
  const container = data ?? (/^\d+$/.test(head) ? [] : {});
  const copy: any = Array.isArray(container) ? [...container] : { ...container };
  copy[head] = rest.length ? setAnswer(copy[head], rest.join('.'), value) : value;
  return copy;
}

/** Read an answer in the page's environment (`ui.` reads screen state). */
export function read(env: Env, field: string): any {
  if (env.scope.row && (field === '@' || field.startsWith('@.'))) return getAnswer(env.scope.item, field.slice(2));
  const path = resolve(field, env.scope);
  if (path.startsWith('ui.')) return getAnswer(env.ctx.ui, path.slice(3));
  return getAnswer(env.ctx.data, path);
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

const isEmpty = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

export function test(cond: Cond | undefined, env: Env): boolean {
  if (!cond) return true;
  const flags = flagsFor(env.ctx.formType);
  if (cond.twoPerson !== undefined && flags.twoPerson !== cond.twoPerson) return false;
  if (cond.flag !== undefined && Boolean(flags[cond.flag]) !== (cond.is ?? true)) return false;
  if (cond.all && !cond.all.every((c) => test(c, env))) return false;
  if (cond.any && !cond.any.some((c) => test(c, env))) return false;
  if (cond.not && test(cond.not, env)) return false;

  const each = (path: string) =>
    ((read(env, path) as any[]) || []).map((item, index) => ({
      ...env,
      scope: { path: `${resolve(path, env.scope)}.${index}`, item, index, parent: env.scope },
    }));
  if (cond.some !== undefined && !each(cond.some).some((e) => test(cond.where, e))) return false;
  if (cond.every !== undefined && !each(cond.every).every((e) => test(cond.where, e))) return false;

  let subject: unknown;
  let numeric = false;
  if (cond.field !== undefined) subject = read(env, cond.field);
  else if (cond.count !== undefined) {
    subject = ((read(env, cond.count) as unknown[]) || []).length;
    numeric = true;
  } else if (cond.sum !== undefined) {
    subject = sumOf(env, cond.sum);
    numeric = true;
  } else return true;

  const same = (a: unknown, b: unknown) =>
    numeric && typeof b === 'number' ? Math.abs((a as number) - b) <= 0.01 : a === b;
  if ('equals' in cond && !same(subject, cond.equals)) return false;
  if ('notEquals' in cond && same(subject, cond.notEquals)) return false;
  if (cond.in && !cond.in.includes(subject)) return false;
  if (cond.empty !== undefined && isEmpty(subject) !== cond.empty) return false;
  if (cond.truthy !== undefined && Boolean(subject) !== cond.truthy) return false;
  if (cond.matches !== undefined && !new RegExp(cond.matches).test(String(subject ?? ''))) return false;
  if (cond.min !== undefined && !((subject as number) >= cond.min)) return false;
  if (cond.max !== undefined && !((subject as number) <= cond.max)) return false;
  return true;
}

/** Total of the numbers at a path with `*` (blank or non-numbers count as 0). */
export function sumOf(env: Env, path: string): number {
  return getAll(env.ctx.data, resolve(path, env.scope)).reduce((t, v) => t + (parseFloat(v) || 0), 0);
}

// ---------------------------------------------------------------------------
// {tokens}
// ---------------------------------------------------------------------------

/**
 * Fill {tokens}: `{name}`, `{name:arg}`, `{=path}` (an answer), each with an
 * optional `|fallback` used when the value is blank. Fallbacks may hold tokens.
 */
export function fill(text: string, env: Env): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, open);
    let depth = 0;
    let close = open;
    for (; close < text.length; close++) {
      if (text[close] === '{') depth++;
      else if (text[close] === '}' && --depth === 0) break;
    }
    if (close >= text.length) {
      out += text.slice(open);
      break;
    }
    out += token(text.slice(open + 1, close), env);
    i = close + 1;
  }
  return out;
}

function token(body: string, env: Env): string {
  // split at the first top-level '|'
  let depth = 0;
  let bar = -1;
  for (let k = 0; k < body.length; k++) {
    if (body[k] === '{') depth++;
    else if (body[k] === '}') depth--;
    else if (body[k] === '|' && depth === 0) {
      bar = k;
      break;
    }
  }
  const head = bar < 0 ? body : body.slice(0, bar);
  const fallback = bar < 0 ? undefined : body.slice(bar + 1);
  let value: string;
  if (head.startsWith('=')) {
    const v = read(env, head.slice(1));
    value = v == null ? '' : String(v);
  } else {
    const colon = head.indexOf(':');
    const name = colon < 0 ? head : head.slice(0, colon);
    const arg = colon < 0 ? undefined : head.slice(colon + 1);
    if (env.ctx.vars && name in env.ctx.vars) value = env.ctx.vars[name];
    else if (VARS[name]) value = VARS[name](arg, env);
    else return `{${body}}`;
  }
  return value === '' && fallback !== undefined ? fill(fallback, env) : value;
}

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

export interface Choice {
  value: unknown;
  label: Inline;
  attr?: string | null;
  id?: string;
}

/** The choices a question offers right now, after showIf and `unique`. */
export function choices(options: OptionDef[], env: Env, unique?: string[], current?: unknown): Choice[] {
  const list: Choice[] = [];
  for (const o of options) {
    if ('from' in o) {
      const source = SOURCES[o.from];
      if (!source) throw new Error(`Unknown option list "${o.from}"`);
      for (const opt of source(o.arg, env)) list.push({ value: opt.value, label: opt.label });
    } else if (test(o.showIf, env)) {
      list.push({ value: o.value, label: o.label, attr: o.attr, id: o.id });
    }
  }
  if (!unique) return list;
  const taken = new Set(unique.flatMap((u) => getAll(env.ctx.data, resolve(u, env.scope))).filter(Boolean));
  return list.filter((c) => c.value === current || !taken.has(c.value));
}

// ---------------------------------------------------------------------------
// Writing answers
// ---------------------------------------------------------------------------

/** Every block in a page, nested ones included, as a list. */
export function allBlocks(blocks: Block[]): Block[] {
  const out: Block[] = [];
  walk(blocks, (b) => out.push(b));
  return out;
}

/** Visit every block in a page, nested ones included. */
export function walk(blocks: Block[], visit: (b: Block) => void) {
  for (const b of blocks) {
    visit(b);
    if ('blocks' in b && Array.isArray(b.blocks)) walk(b.blocks, visit);
    if (b.type === 'card' && Array.isArray(b.header)) walk(b.header as Block[], visit);
  }
}

/** Keep `derived` answers in step with their sources. */
export function applyDerived(data: any, page: PageDef | undefined): any {
  let next = data;
  for (const d of page?.derived || []) {
    const v = getAnswer(next, d.from);
    const want = v === undefined || v === null || v === '' ? d.default ?? '' : v;
    if (getAnswer(next, d.field) !== want) next = setAnswer(next, d.field, want);
  }
  return next;
}

/** Write one answer, then its onSet effects and the page's derived answers. */
export function write(env: Env, field: string, value: unknown, onSet?: OnSet[]) {
  const path = resolve(field, env.scope);
  if (path.startsWith('ui.')) {
    env.ctx.setUi((prev) => setAnswer(prev, path.slice(3), value));
    return;
  }
  env.ctx.update((prev) => {
    let next = setAnswer(prev, path, value);
    for (const effect of onSet || []) {
      if ('when' in effect && effect.when !== value) continue;
      const here: Env = { ...env, ctx: { ...env.ctx, data: next } };
      if (effect.copy) {
        for (const [to, from] of Object.entries(effect.copy)) {
          next = setAnswer(next, resolve(to, env.scope), read(here, from));
        }
      }
      if (effect.run) {
        const fn = EFFECTS[effect.run];
        if (!fn) throw new Error(`Unknown effect "${effect.run}"`);
        const args: Record<string, string> = {};
        for (const [k, v] of Object.entries(effect.args || {})) args[k] = resolve(v, env.scope);
        next = fn(next, args);
      }
    }
    return applyDerived(next, env.page);
  });
  env.ctx.clearError?.(path);
}

/** Replace {now} in a new entry's text with the time, so each entry gets its own id. */
function stamp(item: unknown): unknown {
  if (typeof item === 'string') return item.replace('{now}', String(Date.now()));
  if (Array.isArray(item)) return item.map(stamp);
  if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, stamp(v)]));
  return item;
}

/** The blank entry for the list whose field (as written in the page) is `field`. */
export function newItemFor(page: PageDef, field: string): Record<string, unknown> {
  let found: Record<string, unknown> | undefined;
  walk(page.blocks, (b) => {
    if (b.type === 'repeat' && b.field === field) found = b.newItem;
  });
  if (!found) throw new Error(`No list "${field}" in page ${page.page}`);
  return stamp(found) as Record<string, unknown>;
}

export function act(env: Env, action: Action) {
  const { ctx, scope, page } = env;
  if ('add' in action) {
    const path = resolve(action.add, scope);
    const item = page ? newItemFor(page, action.add) : {};
    ctx.update((prev) => applyDerived(setAnswer(prev, path, [...((getAnswer(prev, path) as unknown[]) || []), item]), page));
  } else if ('remove' in action) {
    const parent = scope.path.slice(0, scope.path.lastIndexOf('.'));
    const index = scope.index ?? -1;
    ctx.update((prev) =>
      applyDerived(setAnswer(prev, parent, ((getAnswer(prev, parent) as unknown[]) || []).filter((_, i) => i !== index)), page)
    );
  } else if ('goTo' in action) ctx.goTo?.(action.goTo);
  else if ('set' in action) write(env, action.set, action.value);
  else if ('toggle' in action) {
    const key = action.toggle;
    ctx.setUi((prev) => setAnswer(prev, `collapsed.${key}`, !getAnswer(prev, `collapsed.${key}`)));
  } else if ('run' in action) {
    const fn = EFFECTS[action.run];
    if (!fn) throw new Error(`Unknown effect "${action.run}"`);
    const args: Record<string, string> = {};
    for (const [k, v] of Object.entries(action.args || {})) args[k] = resolve(v, scope);
    ctx.update((prev) => applyDerived(fn(prev, args), page));
  }
}

/** The answer a select / radio shows: its `blankAs` while the stored answer is blank. */
export function shown(b: { blankAs?: unknown }, value: unknown): unknown {
  return (value === undefined || value === null || value === '') && b.blankAs !== undefined ? b.blankAs : value;
}

// ---------------------------------------------------------------------------
// Defaults, loading and checks
// ---------------------------------------------------------------------------

/** The starting answers the given pages describe (question defaults, list defaults, hidden answers). */
export function buildDefaults(pages: PageDef[]): any {
  let data: any = {};
  for (const page of pages) {
    for (const [field, value] of Object.entries(page.answers || {})) data = setAnswer(data, field, value);
    for (const b of allBlocks(page.blocks)) {
      if (!('field' in b) || !('default' in b) || b.default === undefined) continue;
      if (b.field.startsWith('@') || b.field.startsWith('ui.')) continue;
      data = setAnswer(data, b.field, b.default);
    }
  }
  return data;
}

/**
 * Saved answers laid over the defaults: objects merge field by field, lists and
 * plain answers replace, and a missing or null saved answer keeps the default.
 */
export function mergeSaved<T>(defaults: T, saved: any): T {
  const result: any = { ...defaults };
  for (const key in saved) {
    const s = saved[key];
    if (s === undefined || s === null) continue;
    const d = (defaults as any)[key];
    const bothObjects = typeof s === 'object' && !Array.isArray(s) && typeof d === 'object' && d !== null && !Array.isArray(d);
    result[key] = bothObjects ? mergeSaved(d, s) : s;
  }
  return result;
}

/** Drop picks a checkbox list no longer offers (e.g. retired treatment codes). */
export function dropRetiredChoices(data: any, pages: PageDef[]): any {
  let next = data;
  for (const b of pages.flatMap((page) => allBlocks(page.blocks))) {
    if (b.type !== 'checkboxes' || b.field.startsWith('@')) continue;
    const offered = b.options.filter((o): o is { value: unknown; label: Inline } => 'value' in o).map((o) => o.value);
    const picks = getAnswer(next, b.field);
    if (Array.isArray(picks) && picks.some((p) => !offered.includes(p))) {
      next = setAnswer(next, b.field, picks.filter((p) => offered.includes(p)));
    }
  }
  return next;
}

/** Run a page's checks; later checks on the same error replace earlier ones. */
export function runChecks(page: PageDef, ctx: InterviewContext): Record<string, string> {
  const errors: Record<string, string> = {};
  const env: Env = { ctx, scope: TOP, page };
  for (const c of page.checks || []) {
    if (test(c.when, env)) errors[c.error] = fill(c.message, env);
  }
  return errors;
}
