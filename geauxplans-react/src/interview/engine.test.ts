import { act, applyDerived, buildDefaults, dropRetiredChoices, fill, getAll, mergeSaved, setAnswer, test as holds, write } from './engine';
import type { Env, InterviewContext, PageDef } from './engine';

/** A context whose writes land in `state` so tests can read them back. */
function harness(data: any, formType = 'willBasedEstatePlan2Person', page?: PageDef) {
  const state = { data, ui: {} as Record<string, any>, cleared: [] as string[] };
  const ctx: InterviewContext = {
    data,
    formType,
    step: 3,
    errors: {},
    ui: state.ui,
    setUi: (fn) => (state.ui = fn(state.ui)),
    update: (fn) => (state.data = fn(state.data)),
    clearError: (k) => state.cleared.push(k),
  };
  const env = (scope = { path: '' } as any): Env => ({ ctx: { ...ctx, data: state.data, ui: state.ui }, scope, page });
  return { state, env };
}

describe('answers', () => {
  it('writes copy the answers and make missing steps', () => {
    const before = { a: { b: 1 } };
    const after = setAnswer(before, 'a.list.0.name', 'x');
    expect(after).toEqual({ a: { b: 1, list: [{ name: 'x' }] } });
    expect(before).toEqual({ a: { b: 1 } });
  });

  it('reads a.*.b across a list', () => {
    expect(getAll({ l: [{ n: 1 }, { n: 2 }, {}] }, 'l.*.n')).toEqual([1, 2, undefined]);
  });

  it('writes relative to a list entry and clears that error', () => {
    const { state, env } = harness({ children: [{ first_name: '' }, { first_name: '' }] });
    write(env({ path: 'children.1', index: 1 }), '@.first_name', 'Ann');
    expect(state.data.children[1].first_name).toBe('Ann');
    expect(state.cleared).toEqual(['children.1.first_name']);
  });

  it('ui.* goes to screen state, not the answers', () => {
    const { state, env } = harness({});
    write(env(), 'ui.hasOtherParties', 'Yes');
    expect(state.ui).toEqual({ hasOtherParties: 'Yes' });
    expect(state.data).toEqual({});
  });
});

describe('after an answer', () => {
  it('a Louisiana city in one parish fills the parish in', () => {
    const { state, env } = harness({ personal_info: { city: '', state: 'Louisiana', parish: '' } });
    write(env(), 'personal_info.city', 'Metairie', [
      { run: 'cityParish', args: { city: 'personal_info.city', state: 'personal_info.state', parish: 'personal_info.parish' } },
    ]);
    expect(state.data.personal_info).toEqual({ city: 'Metairie', state: 'Louisiana', parish: 'Jefferson' });
  });

  it('copies answers in only for the matching value', () => {
    const data = { personal_info: { city: 'Baton Rouge' }, children: [{ same: false, city: 'X' }] };
    const onSet = [{ when: true, copy: { '@.city': 'personal_info.city' } }];
    const { state, env } = harness(data);
    write(env({ path: 'children.0', index: 0 }), '@.same', true, onSet);
    expect(state.data.children[0]).toEqual({ same: true, city: 'Baton Rouge' });
    const again = harness(data);
    write(again.env({ path: 'children.0', index: 0 }), '@.same', false, onSet);
    expect(again.state.data.children[0]).toEqual({ same: false, city: 'X' });
  });

  it('keeps derived answers in step', () => {
    const page: PageDef = { page: 'p', title: 'p', blocks: [], derived: [{ field: 'w.primary', from: 'w.list.0.name', default: '' }] };
    expect(applyDerived({ w: { list: [{ name: 'Ann' }], primary: '' } }, page).w.primary).toBe('Ann');
    expect(applyDerived({ w: { list: [], primary: 'Ann' } }, page).w.primary).toBe('');
  });
});

describe('add / remove entries', () => {
  const page: PageDef = {
    page: 'p',
    title: 'p',
    derived: [{ field: 'first', from: 'people.0.name', default: '' }],
    blocks: [{ type: 'repeat', field: 'people', newItem: { id: 'p_{now}', name: '' }, blocks: [] }],
  };

  it('add appends the list’s blank entry with a fresh id', () => {
    const { state, env } = harness({ people: [{ id: 'a', name: 'Ann' }] }, 'x', page);
    act(env(), { add: 'people' });
    expect(state.data.people).toHaveLength(2);
    expect(state.data.people[1].name).toBe('');
    expect(state.data.people[1].id).toMatch(/^p_\d+$/);
    expect(state.data.first).toBe('Ann');
  });

  it('remove drops this entry and updates derived answers', () => {
    const { state, env } = harness({ people: [{ name: 'Ann' }, { name: 'Bo' }], first: 'Ann' }, 'x', page);
    act(env({ path: 'people.0', index: 0 }), { remove: true });
    expect(state.data.people).toEqual([{ name: 'Bo' }]);
    expect(state.data.first).toBe('Bo');
  });

  it('toggle opens and closes a panel', () => {
    const { state, env } = harness({});
    act(env(), { toggle: 'fpoa-client' });
    expect(state.ui.collapsed['fpoa-client']).toBe(true);
    act(env(), { toggle: 'fpoa-client' });
    expect(state.ui.collapsed['fpoa-client']).toBe(false);
  });
});

describe('conditions and wording', () => {
  const { env } = harness({
    personal_info: { first_name: 'John', middle_name: '', surname: 'Smith' },
    spouse_info: { first_name: '' },
    list: [{ pct: '60' }, { pct: '40.004' }],
  });

  it('flags, answers, counts and sums', () => {
    expect(holds({ flag: 'twoPerson' }, env())).toBe(true);
    expect(holds({ flag: 'isPOA' }, env())).toBe(false);
    expect(holds({ field: 'spouse_info.first_name', truthy: false }, env())).toBe(true);
    expect(holds({ count: 'list', equals: 2 }, env())).toBe(true);
    expect(holds({ sum: 'list.*.pct', equals: 100 }, env())).toBe(true);
    expect(holds({ some: 'list', where: { field: '@.pct', equals: '60' } }, env())).toBe(true);
    expect(holds({ not: { any: [{ flag: 'isPOA' }, { flag: 'isTrust' }] } }, env())).toBe(true);
  });

  it('fills tokens with fallbacks, nested', () => {
    expect(fill('{client} and {spouse}', env())).toBe('John Smith and Second Person');
    expect(fill('{=spouse_info.first_name|{secondLabel}}!', env())).toBe('Second Person!');
    expect(fill('Total {sumOf:list.*.pct}%', env())).toBe('Total 100%');
  });
});

describe('starting and saved answers', () => {
  const page: PageDef = {
    page: 'p',
    title: 'p',
    answers: { 'x.hidden': 'No' },
    blocks: [
      { type: 'input', field: 'x.name', default: '' },
      { type: 'repeat', field: 'x.list', default: [], blocks: [{ type: 'input', field: '@.n', default: 'ignored' }] },
      { type: 'checkboxes', field: 'x.picks', default: [], options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }] },
    ],
  };

  it('builds starting answers from the lists (entry fields are not top-level answers)', () => {
    expect(buildDefaults([page])).toEqual({ x: { hidden: 'No', name: '', list: [], picks: [] } });
  });

  it('lays saved answers over the defaults', () => {
    const defaults = buildDefaults([page]);
    expect(mergeSaved(defaults, { x: { name: 'Ann', list: [{ n: 1 }], hidden: null }, extra: 1 })).toEqual({
      x: { hidden: 'No', name: 'Ann', list: [{ n: 1 }], picks: [] },
      extra: 1,
    });
  });

  it('drops checkbox picks no longer offered', () => {
    expect(dropRetiredChoices({ x: { picks: ['A', 'Vent', 'B'] } }, [page])).toEqual({ x: { picks: ['A', 'B'] } });
  });
});
