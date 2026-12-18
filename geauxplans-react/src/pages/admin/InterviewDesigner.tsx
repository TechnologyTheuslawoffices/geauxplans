import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import QuestionPage from '../../interview/QuestionPage';
import { buildDefaults, mergeSaved, type InterviewContext, type PageDef } from '../../interview/engine';
import { SOURCES } from '../../interview/sources';
import { BUILT_IN, type InterviewContent } from '../../interview/live';
import { TEST_PREFILL_DATA } from '../../interview/formData';
import {
  CatalogProperty,
  DesignerApiError,
  DesignerCatalog,
  InterviewVersion,
  getCatalog,
  getVersion,
  listVersions,
  releaseVersion,
  saveDraft,
  switchToBuiltInLists,
} from '../../services/interviewDesignerService';
import DesignerAssistant from './DesignerAssistant';
import '../../styles/poa-form.css';
import '../../styles/interview-designer.css';

/**
 * Interview Designer (staff only): edit the client interview — every page's
 * question list and the plans' page order — without touching JSON by hand.
 *
 * Laid out like the GeauxCounsel Designer: navy header, tabs, numbered rows in the
 * middle and the selected row's editor on the right. Adds what that one lacks: a
 * catalog panel that turns a catalog property into a question in one click, and a
 * live preview of the page in the GeauxPlans look.
 *
 * Nothing saves by itself. "Save draft" stores a version; "Make live" (History)
 * switches every client interview to it; "Use built-in lists" goes back to the
 * lists shipped with the app. Backend: routes/interviewDesigner.js.
 */

type AnyBlock = any;
type Path = number[];
type Tab = 'pages' | 'plans' | 'catalog' | 'history';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

const FLAGS: Record<string, string> = {
  twoPerson: 'a two-person plan',
  isPOA: 'a Power of Attorney plan',
  isPOA2Person: 'the two-person POA plan',
  isTrust: 'a trust plan',
  isWill: 'a will plan',
  isWill2Person: 'the two-person will plan',
  isMinorChild: 'a minor-child plan',
};

const TYPES: Record<string, { icon: string; name: string; color: string }> = {
  heading: { icon: 'H', name: 'Heading', color: '#475569' },
  text: { icon: '¶', name: 'Text', color: '#475569' },
  divider: { icon: '—', name: 'Divider', color: '#94a3b8' },
  group: { icon: '▣', name: 'Group', color: '#64748b' },
  el: { icon: '</>', name: 'Element', color: '#64748b' },
  list: { icon: '•', name: 'Bullet list', color: '#475569' },
  card: { icon: '▭', name: 'Box', color: '#0f766e' },
  alert: { icon: '!', name: 'Notice', color: '#b45309' },
  button: { icon: '⏺', name: 'Button', color: '#2563eb' },
  error: { icon: '⚠', name: 'Error line', color: '#c2272d' },
  repeat: { icon: '↻', name: 'Repeating list', color: '#0891b2' },
  rows: { icon: '≡', name: 'Display lines', color: '#64748b' },
  input: { icon: 'A', name: 'Text box', color: '#2563eb' },
  textarea: { icon: '¶', name: 'Long text', color: '#2563eb' },
  select: { icon: '▾', name: 'Dropdown', color: '#dc2626' },
  county: { icon: '◎', name: 'Parish / county', color: '#dc2626' },
  radio: { icon: '⊙', name: 'Choice buttons', color: '#dc2626' },
  checkbox: { icon: '☑', name: 'Checkbox', color: '#7c3aed' },
  checkboxes: { icon: '☑', name: 'Checkboxes', color: '#7c3aed' },
};
const QUESTION_TYPES = ['input', 'textarea', 'select', 'county', 'radio', 'checkbox', 'checkboxes'];

/** New blocks the "Add" menu inserts. */
const TEMPLATES: Record<string, AnyBlock> = {
  heading: { type: 'heading', level: 4, className: 'mt-4 mb-3', text: 'New heading' },
  text: { type: 'text', className: 'text-muted', text: 'New text' },
  divider: { type: 'divider', className: 'my-4' },
  input: { type: 'input', field: 'catalog.NewAnswer', label: 'New question', className: 'mb-3', default: '' },
  textarea: { type: 'textarea', field: 'catalog.NewAnswer', label: 'New question', className: 'mb-3', rows: 3, default: '' },
  select: { type: 'select', field: 'catalog.NewAnswer', label: 'New question', className: 'mb-3', placeholder: 'Select...', options: [{ value: 'A', label: 'Option A' }], default: '' },
  radio: { type: 'radio', field: 'catalog.NewAnswer', label: 'New question', name: 'new_answer', inline: true, className: 'mb-3', options: [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }], default: '' },
  checkbox: { type: 'checkbox', field: 'catalog.NewAnswer', text: 'New checkbox', default: false },
  card: { type: 'card', header: 'New box', blocks: [] },
  alert: { type: 'alert', variant: 'info', className: 'mb-4', blocks: [{ type: 'text', className: 'mb-0', text: 'New notice' }] },
  group: { type: 'group', showIf: { flag: 'twoPerson' }, blocks: [] },
};

// ---------------------------------------------------------------------------
// Block tree helpers
// ---------------------------------------------------------------------------

const kids = (b: AnyBlock): AnyBlock[] | null => (Array.isArray(b?.blocks) ? b.blocks : null);

function getAt(blocks: AnyBlock[], path: Path): AnyBlock {
  let list = blocks;
  let b: AnyBlock;
  for (const i of path) {
    b = list[i];
    list = kids(b) || [];
  }
  return b;
}

function updateAt(blocks: AnyBlock[], path: Path, fn: (b: AnyBlock) => AnyBlock | null): AnyBlock[] {
  const [i, ...rest] = path;
  const next = [...blocks];
  if (!rest.length) {
    const r = fn(next[i]);
    if (r === null) next.splice(i, 1);
    else next[i] = r;
    return next;
  }
  next[i] = { ...next[i], blocks: updateAt(kids(next[i]) || [], rest, fn) };
  return next;
}

function insertAt(blocks: AnyBlock[], parent: Path, index: number, block: AnyBlock): AnyBlock[] {
  if (!parent.length) {
    const next = [...blocks];
    next.splice(index, 0, block);
    return next;
  }
  return updateAt(blocks, parent, (p) => {
    const list = [...(kids(p) || [])];
    list.splice(index, 0, block);
    return { ...p, blocks: list };
  });
}

/** Plain text of wording, for row summaries. */
function plain(v: any): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.replace(/\*+/g, '');
  if (Array.isArray(v)) return v.map(plain).join('');
  if (typeof v === 'object') return plain(v.text);
  return String(v);
}

function condText(c: any): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.twoPerson !== undefined) parts.push(c.twoPerson ? 'two-person plan' : 'one-person plan');
  if (c.flag) parts.push(`${c.is === false ? 'not ' : ''}${FLAGS[c.flag] || c.flag}`);
  const subject = c.field ?? (c.count ? `number of ${c.count}` : c.sum ? `total of ${c.sum}` : c.some ? `any of ${c.some}` : c.every ? `all of ${c.every}` : null);
  if (subject) {
    if ('equals' in c) parts.push(`${subject} = ${JSON.stringify(c.equals)}`);
    else if ('notEquals' in c) parts.push(`${subject} ≠ ${JSON.stringify(c.notEquals)}`);
    else if (c.truthy !== undefined) parts.push(`${subject} is ${c.truthy ? 'filled / yes' : 'blank / no'}`);
    else if (c.empty !== undefined) parts.push(`${subject} is ${c.empty ? 'empty' : 'not empty'}`);
    else if (c.in) parts.push(`${subject} in ${JSON.stringify(c.in)}`);
    else if (c.where) parts.push(`${subject} where ${condText(c.where)}`);
    else parts.push(subject);
  }
  if (c.all) parts.push(c.all.map(condText).join(' and '));
  if (c.any) parts.push(`(${c.any.map(condText).join(' or ')})`);
  if (c.not) parts.push(`not (${condText(c.not)})`);
  return parts.join(' and ');
}

/** Catalog names filled by questions in the working interview, with their pages. */
function designerFills(content: InterviewContent): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (blocks: AnyBlock[], page: string) => {
    for (const b of blocks || []) {
      for (const f of b.fills || []) out.set(f, Array.from(new Set([...(out.get(f) || []), page])));
      if (typeof b.field === 'string' && b.field.startsWith('catalog.')) {
        const name = b.field.split('.').pop() as string;
        out.set(name, Array.from(new Set([...(out.get(name) || []), page])));
      }
      if (kids(b)) walk(kids(b) as AnyBlock[], page);
    }
  };
  for (const [key, page] of Object.entries(content.pages)) walk(page.blocks as AnyBlock[], key);
  return out;
}

/** A question block for a catalog property, or null when the type needs a list/person question. */
function questionFor(p: CatalogProperty): AnyBlock | null {
  const base = { key: p.name, field: `catalog.${p.name}`, fills: [p.name], label: p.label || p.name, className: 'mb-3' };
  switch (p.type) {
    case 'text':
      return { type: 'input', ...base, default: '' };
    case 'number':
      return { type: 'input', ...base, inputType: 'number', format: 'number', default: '' };
    case 'date':
      return { type: 'input', ...base, inputType: 'date', default: '' };
    case 'true/false':
      return { type: 'radio', ...base, name: `catalog_${p.name}`, inline: true, options: [{ value: true, label: 'Yes', attr: 'yes' }, { value: false, label: 'No', attr: 'no' }] };
    case 'selection':
      return {
        type: 'select',
        ...base,
        placeholder: 'Select...',
        options: p.options.length ? p.options : [{ value: 'A', label: 'Option A' }],
        default: '',
      };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

class PreviewBoundary extends React.Component<{ children: React.ReactNode; resetKey: string }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (this.state.error) return <div className="idz-warn">This page can&rsquo;t be drawn: {this.state.error}</div>;
    return this.props.children;
  }
}

function stepIn(content: InterviewContent, formType: string, page: string) {
  const pages = content.interview.plans[formType]?.pages || [];
  const shared = content.interview.stepSharedWith || {};
  const numbered = pages.filter((p) => !(p in shared));
  const idx = numbered.indexOf(shared[page] || page);
  return idx >= 0 ? idx + 1 : 0;
}

const Preview: React.FC<{ content: InterviewContent; pageKey: string; formType: string; sample: boolean; highlight: Path | null }> = ({
  content,
  pageKey,
  formType,
  sample,
  highlight,
}) => {
  const box = useRef<HTMLDivElement>(null);
  const mark = highlight ? highlight.join('.') : '';
  // Bring the selected row into view in the preview.
  useEffect(() => {
    if (!mark) return;
    const el = box.current?.querySelector('.qp-highlight');
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [mark, pageKey, content]);
  const start = useMemo(() => {
    const defaults = buildDefaults(Object.values(content.pages));
    return sample ? mergeSaved(defaults, TEST_PREFILL_DATA) : defaults;
  }, [content, sample]);
  const [data, setData] = useState<any>(start);
  const [ui, setUi] = useState<Record<string, any>>({ hasOtherParties: sample ? 'Yes' : '', collapsed: {} });
  useEffect(() => setData(start), [start]);
  const def = content.pages[pageKey];
  const ctx: InterviewContext = {
    data,
    formType,
    step: stepIn(content, formType, pageKey),
    errors: {},
    ui,
    setUi,
    update: setData,
    vars: { formTitle: content.interview.plans[formType]?.title || '' },
  };
  if (!def) return null;
  return (
    <div className="idz-preview poa-form-container" ref={box}>
      <PreviewBoundary resetKey={JSON.stringify(def).length + pageKey}>
        <QuestionPage def={def} ctx={ctx} highlight={highlight} />
      </PreviewBoundary>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="idz-label">{children}</div>;

/** JSON text box that applies on blur when valid. */
const JsonField: React.FC<{ value: unknown; onChange: (v: any) => void; rows?: number; allowUndefined?: boolean }> = ({ value, onChange, rows = 2, allowUndefined }) => {
  const text = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState(text);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(text);
    setBad(false);
  }, [text]);
  return (
    <textarea
      className={`form-control form-control-sm idz-mono ${bad ? 'is-invalid' : ''}`}
      rows={rows}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() === '' && allowUndefined) return onChange(undefined);
        try {
          onChange(JSON.parse(draft));
          setBad(false);
        } catch {
          setBad(true);
        }
      }}
    />
  );
};

/** Wording: a plain text box when it is plain text, otherwise its JSON. */
const WordingField: React.FC<{ value: any; onChange: (v: any) => void }> = ({ value, onChange }) =>
  value === undefined || typeof value === 'string' ? (
    <>
      <textarea className="form-control form-control-sm" rows={3} value={value || ''} onChange={(e) => onChange(e.target.value)} />
      <div className="idz-hint">**bold**, *italic*, and tokens like {'{client}'}, {'{spouse}'}, {'{step}'}, {'{=personal_info.first_name}'}.</div>
    </>
  ) : (
    <>
      <div className="idz-hint">This wording changes by plan or answer; edit its parts:</div>
      <JsonField value={value} onChange={onChange} rows={5} />
    </>
  );

type ShowMode = 'always' | 'plan' | 'answer' | 'custom';
function showMode(c: any): ShowMode {
  if (!c) return 'always';
  const keys = Object.keys(c);
  if (keys.length <= 2 && c.flag && keys.every((k) => k === 'flag' || k === 'is')) return 'plan';
  if (c.field && keys.length === 2 && ('equals' in c || 'notEquals' in c || 'truthy' in c)) return 'answer';
  return 'custom';
}

const ShowIfEditor: React.FC<{ value: any; onChange: (v: any) => void; answerPaths: string[] }> = ({ value, onChange, answerPaths }) => {
  const mode = showMode(value);
  const op = value?.truthy !== undefined ? (value.truthy ? 'filled' : 'blank') : 'notEquals' in (value || {}) ? 'not' : 'is';
  const opValue = value?.equals ?? value?.notEquals;
  const setAnswer = (field: string, o: string, v: unknown) =>
    onChange(o === 'filled' ? { field, truthy: true } : o === 'blank' ? { field, truthy: false } : o === 'not' ? { field, notEquals: v } : { field, equals: v });
  return (
    <div>
      <select
        className="form-select form-select-sm mb-1"
        value={mode}
        onChange={(e) => {
          const m = e.target.value as ShowMode;
          onChange(m === 'always' ? undefined : m === 'plan' ? { flag: 'twoPerson' } : m === 'answer' ? { field: '', equals: 'Yes' } : value || { flag: 'twoPerson' });
        }}
      >
        <option value="always">Always</option>
        <option value="plan">Only on some plans</option>
        <option value="answer">Only when an answer is…</option>
        <option value="custom">Custom rule</option>
      </select>
      {mode === 'plan' && (
        <div className="d-flex gap-1">
          <select className="form-select form-select-sm" value={value.is === false ? 'no' : 'yes'} onChange={(e) => onChange({ flag: value.flag, ...(e.target.value === 'no' ? { is: false } : {}) })}>
            <option value="yes">on</option>
            <option value="no">not on</option>
          </select>
          <select className="form-select form-select-sm" value={value.flag} onChange={(e) => onChange({ ...value, flag: e.target.value })}>
            {Object.entries(FLAGS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      )}
      {mode === 'answer' && (
        <>
          <input className="form-control form-control-sm mb-1 idz-mono" list="idz-answer-paths" placeholder="answer path, e.g. hcd.life_support_option" value={value.field} onChange={(e) => setAnswer(e.target.value, op, opValue)} />
          <div className="d-flex gap-1">
            <select className="form-select form-select-sm" value={op} onChange={(e) => setAnswer(value.field, e.target.value, opValue ?? '')}>
              <option value="is">is</option>
              <option value="not">is not</option>
              <option value="filled">is filled / yes</option>
              <option value="blank">is blank / no</option>
            </select>
            {(op === 'is' || op === 'not') && (
              <input
                className="form-control form-control-sm"
                value={typeof opValue === 'string' ? opValue : JSON.stringify(opValue)}
                onChange={(e) => {
                  const raw = e.target.value;
                  const v = raw === 'true' ? true : raw === 'false' ? false : raw;
                  setAnswer(value.field, op, v);
                }}
              />
            )}
          </div>
        </>
      )}
      {mode === 'custom' && <JsonField value={value} onChange={onChange} rows={4} allowUndefined />}
      {value && <div className="idz-hint">Shows when: {condText(value) || '—'}</div>}
      <datalist id="idz-answer-paths">
        {answerPaths.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </div>
  );
};

const OptionsEditor: React.FC<{ value: AnyBlock[]; onChange: (v: AnyBlock[]) => void }> = ({ value, onChange }) => {
  const set = (i: number, o: AnyBlock | null) => {
    const next = [...value];
    if (o === null) next.splice(i, 1);
    else next[i] = o;
    onChange(next);
  };
  return (
    <div>
      {value.map((o, i) =>
        'from' in o ? (
          <div key={i} className="d-flex gap-1 mb-1 align-items-center">
            <span className="idz-chip">from list</span>
            <select className="form-select form-select-sm" value={o.from} onChange={(e) => set(i, { ...o, from: e.target.value })}>
              {Object.keys(SOURCES).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm btn-link text-danger" onClick={() => set(i, null)}>
              ×
            </button>
          </div>
        ) : (
          <div key={i} className="d-flex gap-1 mb-1">
            <input className="form-control form-control-sm idz-mono" style={{ maxWidth: 110 }} title="Stored value" value={typeof o.value === 'string' ? o.value : JSON.stringify(o.value)} onChange={(e) => set(i, { ...o, value: e.target.value === 'true' ? true : e.target.value === 'false' ? false : e.target.value })} />
            {typeof o.label === 'string' ? (
              <input className="form-control form-control-sm" title="What the client sees" value={o.label} onChange={(e) => set(i, { ...o, label: e.target.value })} />
            ) : (
              <span className="idz-hint flex-grow-1">{plain(o.label)} (edit in JSON)</span>
            )}
            <button type="button" className="btn btn-sm btn-link text-danger" onClick={() => set(i, null)}>
              ×
            </button>
          </div>
        )
      )}
      <div className="d-flex gap-2">
        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => onChange([...value, { value: '', label: '' }])}>
          + Add choice
        </button>
        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => onChange([...value, { from: 'beneficiaries' }])}>
          + Add a list of people
        </button>
      </div>
    </div>
  );
};

const CellEditor: React.FC<{
  block: AnyBlock;
  onChange: (b: AnyBlock) => void;
  onDelete: () => void;
  answerPaths: string[];
  catalogNames: string[];
}> = ({ block: b, onChange, onDelete, answerPaths, catalogNames }) => {
  const set = (key: string, v: unknown) => {
    const next = { ...b };
    if (v === undefined || v === '') delete next[key];
    else next[key] = v;
    onChange(next);
  };
  const isQ = QUESTION_TYPES.includes(b.type);
  const wordingKey = b.type === 'card' ? 'header' : b.type === 'alert' ? 'title' : b.type === 'checkbox' || b.type === 'button' || b.type === 'heading' || b.type === 'text' ? 'text' : isQ ? 'label' : null;
  const [fillDraft, setFillDraft] = useState('');
  const t = TYPES[b.type] || { icon: '?', name: b.type, color: '#64748b' };
  return (
    <div className="idz-editor">
      <div className="idz-editor-head">
        <span className="idz-type" style={{ color: t.color }}>
          {t.icon}
        </span>{' '}
        <strong>{t.name}</strong>
        {b.key && <span className="idz-mono ms-2 text-muted">{b.key}</span>}
      </div>

      {wordingKey && !(b.type === 'card' && Array.isArray(b.header) && b.header.every((h: any) => h?.type)) && (
        <>
          <Label>{isQ && b.type !== 'checkbox' ? 'Question' : 'Wording'}</Label>
          <WordingField value={b[wordingKey]} onChange={(v) => set(wordingKey, v)} />
        </>
      )}

      {b.type === 'heading' && (
        <>
          <Label>Size</Label>
          <select className="form-select form-select-sm" value={b.level} onChange={(e) => set('level', Number(e.target.value))}>
            {[2, 3, 4, 5, 6].map((l) => (
              <option key={l} value={l}>
                H{l}
              </option>
            ))}
          </select>
        </>
      )}

      {'field' in b && (
        <>
          <Label>Answer stored at</Label>
          <input className="form-control form-control-sm idz-mono" list="idz-answer-paths" value={b.field} onChange={(e) => set('field', e.target.value)} />
          {String(b.field).startsWith('catalog.') && <div className="idz-hint">Goes straight to catalog property {String(b.field).slice(8)}.</div>}
        </>
      )}

      {isQ && (
        <div className="d-flex gap-3 mt-2">
          {b.type !== 'checkbox' && (
            <label className="idz-check">
              <input type="checkbox" checked={Boolean(b.required)} onChange={(e) => set('required', e.target.checked || undefined)} /> Required star
            </label>
          )}
        </div>
      )}

      {b.type === 'input' && (
        <>
          <Label>Kind of answer</Label>
          <select className="form-select form-select-sm" value={b.format === 'phone' ? 'phone' : b.format === 'digits' ? 'digits' : b.inputType || 'text'} onChange={(e) => {
            const v = e.target.value;
            const next = { ...b };
            delete next.format;
            delete next.inputType;
            if (v === 'date' || v === 'number' || v === 'email') next.inputType = v;
            if (v === 'number') next.format = 'number';
            if (v === 'phone') Object.assign(next, { inputType: 'tel', format: 'phone' });
            if (v === 'digits') next.format = 'digits';
            onChange(next);
          }}>
            <option value="text">Text</option>
            <option value="date">Date</option>
            <option value="number">Number</option>
            <option value="phone">Phone number</option>
            <option value="digits">Digits only</option>
            <option value="email">Email</option>
          </select>
        </>
      )}

      {(b.type === 'input' || b.type === 'textarea' || b.type === 'select') && (
        <>
          <Label>{b.type === 'select' ? 'Empty choice text' : 'Placeholder'}</Label>
          <input className="form-control form-control-sm" value={typeof b.placeholder === 'string' ? b.placeholder : ''} onChange={(e) => set('placeholder', e.target.value)} />
        </>
      )}

      {(b.type === 'select' || b.type === 'radio' || b.type === 'checkboxes') && (
        <>
          <Label>Choices</Label>
          <OptionsEditor value={b.options || []} onChange={(v) => set('options', v)} />
          {b.type === 'radio' && (
            <label className="idz-check mt-1">
              <input type="checkbox" checked={Boolean(b.inline)} onChange={(e) => set('inline', e.target.checked || undefined)} /> Side by side
            </label>
          )}
        </>
      )}

      {(isQ || b.type === 'repeat') && (
        <>
          <Label>Starting answer</Label>
          <JsonField value={b.default} onChange={(v) => set('default', v)} allowUndefined />
          <div className="idz-hint">What a new interview starts with (e.g. "" , "Yes", true, []).</div>
        </>
      )}

      {b.type === 'repeat' && (
        <>
          <Label>Blank entry "Add" creates</Label>
          <JsonField value={b.newItem} onChange={(v) => set('newItem', v)} rows={4} allowUndefined />
        </>
      )}

      <Label>Show</Label>
      <ShowIfEditor value={b.showIf} onChange={(v) => set('showIf', v)} answerPaths={answerPaths} />

      {isQ && (
        <>
          <Label>Fills catalog fields</Label>
          <div className="d-flex flex-wrap gap-1 mb-1">
            {(b.fills || []).map((f: string) => (
              <span key={f} className="idz-chip">
                {f}{' '}
                <button type="button" className="idz-x" onClick={() => set('fills', (b.fills || []).filter((x: string) => x !== f))}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="d-flex gap-1">
            <input className="form-control form-control-sm idz-mono" list="idz-catalog-names" placeholder="catalog field" value={fillDraft} onChange={(e) => setFillDraft(e.target.value)} />
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={!fillDraft.trim()}
              onClick={() => {
                set('fills', Array.from(new Set([...(b.fills || []), fillDraft.trim()])));
                setFillDraft('');
              }}
            >
              Add
            </button>
          </div>
          <datalist id="idz-catalog-names">
            {catalogNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </>
      )}

      <Label>Spacing / style classes</Label>
      <input className="form-control form-control-sm idz-mono" value={b.className || ''} onChange={(e) => set('className', e.target.value)} />

      <details className="mt-3">
        <summary className="idz-label" style={{ cursor: 'pointer' }}>
          Everything (JSON)
        </summary>
        <JsonField value={b} onChange={(v) => v && onChange(v)} rows={12} />
      </details>

      <button type="button" className="btn btn-sm btn-outline-danger mt-3" onClick={onDelete}>
        Delete this row
      </button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const Rows: React.FC<{
  blocks: AnyBlock[];
  parent: Path;
  selected: Path | null;
  onSelect: (p: Path) => void;
  onMove: (from: Path, to: Path) => void;
  search: string;
  depth?: number;
  counter: { n: number };
}> = ({ blocks, parent, selected, onSelect, onMove, search, depth = 0, counter }) => (
  <>
    {blocks.map((b, i) => {
      const path = [...parent, i];
      const t = TYPES[b.type] || { icon: '?', name: b.type, color: '#64748b' };
      const words = plain(b.label ?? b.text ?? b.header ?? b.title ?? (b.type === 'list' ? b.items?.map(plain).join(' · ') : ''));
      const isSel = selected && selected.join('.') === path.join('.');
      const hit = search && (words + ' ' + (b.field || '') + ' ' + (b.fills || []).join(' ')).toLowerCase().includes(search.toLowerCase());
      const n = ++counter.n;
      return (
        <React.Fragment key={path.join('.')}>
          <div
            className={`idz-row ${isSel ? 'is-selected' : ''} ${hit ? 'is-hit' : ''} ${QUESTION_TYPES.includes(b.type) ? 'is-question' : ''}`}
            style={{ marginLeft: depth * 22 }}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/idz-path', path.join('.'))}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const from = e.dataTransfer.getData('text/idz-path');
              if (from) onMove(from.split('.').map(Number), path);
            }}
            onClick={() => onSelect(path)}
          >
            <div className="idz-handle" title="Drag to move">
              <span>{n}</span>
              <span>⠿</span>
            </div>
            <div className="idz-row-body">
              <div className="idz-row-top">
                <span className="idz-type" style={{ color: t.color }}>
                  {t.icon}
                </span>
                <span className="idz-row-kind">{t.name}</span>
                {QUESTION_TYPES.includes(b.type) && <span className="idz-q">?</span>}
                <span className="idz-row-words">{words || <em className="text-muted">{b.type === 'repeat' ? `each entry of ${b.field}` : ''}</em>}</span>
              </div>
              {(b.field || b.showIf || b.fills?.length) && (
                <div className="idz-row-meta">
                  {b.field && <span className="idz-mono">{b.field}</span>}
                  {b.fills?.length > 0 && <span className="idz-fills">fills {b.fills.join(', ')}</span>}
                  {b.showIf && <span className="idz-when">Shown when: {condText(b.showIf)}</span>}
                </div>
              )}
            </div>
          </div>
          {kids(b) && <Rows blocks={kids(b) as AnyBlock[]} parent={path} selected={selected} onSelect={onSelect} onMove={onMove} search={search} depth={depth + 1} counter={counter} />}
        </React.Fragment>
      );
    })}
  </>
);

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const NotFound: React.FC = () => (
  <main className="not-found-page">
    <div className="container" style={{ padding: '80px 0', textAlign: 'center' }}>
      <h1>We couldn&rsquo;t find that page</h1>
      <Link to="/" className="btn btn-solid">
        Go to the homepage
      </Link>
    </div>
  </main>
);

const InterviewDesigner: React.FC = () => {
  // Nothing is drawn until the server confirms a staff account.
  const [access, setAccess] = useState<'checking' | 'ok' | 'denied' | 'error'>('checking');
  const [catalog, setCatalog] = useState<DesignerCatalog | null>(null);
  const [versions, setVersions] = useState<InterviewVersion[]>([]);
  const [content, setContentNow] = useState<InterviewContent>(() => clone(BUILT_IN));
  // Undo / redo: every change keeps the version before it (up to 100).
  const past = useRef<InterviewContent[]>([]);
  const future = useRef<InterviewContent[]>([]);
  const current = useRef(content);
  current.current = content;
  const setContent = useCallback((next: InterviewContent | ((prev: InterviewContent) => InterviewContent)) => {
    const prev = current.current;
    const value = typeof next === 'function' ? next(prev) : next;
    if (value === prev) return;
    past.current.push(prev);
    if (past.current.length > 100) past.current.shift();
    future.current = [];
    current.current = value;
    setContentNow(value);
  }, []);
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(current.current);
    current.current = prev;
    setContentNow(prev);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(current.current);
    current.current = next;
    setContentNow(next);
  };
  const [base, setBase] = useState<{ json: string; label: string }>(() => ({ json: JSON.stringify(BUILT_IN), label: 'Built-in lists' }));
  const [tab, setTab] = useState<Tab>('pages');
  const [pageKey, setPageKey] = useState('start');
  const [selected, setSelected] = useState<Path | null>(null);
  const [view, setView] = useState<'rows' | 'preview' | 'both'>('both');
  const [formType, setFormType] = useState('willBasedEstatePlan2Person');
  const [sample, setSample] = useState(true);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<InterviewVersion | null>(null);
  // Per plan: the step a new page goes after (unset = just before Review).
  const [addAfter, setAddAfter] = useState<Record<string, number>>({});
  const [addOpen, setAddOpen] = useState(false);
  // catalog tab
  const [cq, setCq] = useState('');
  const [cType, setCType] = useState('');
  const [cStatus, setCStatus] = useState<'all' | 'asked' | 'designer' | 'not'>('not');
  const [cTarget, setCTarget] = useState('');
  const loadedLive = useRef(false);

  const dirty = JSON.stringify(content) !== base.json;
  const page = content.pages[pageKey] as PageDef | undefined;
  const block = page && selected ? getAt(page.blocks as AnyBlock[], selected) : null;

  const refreshVersions = useCallback(() => listVersions().then((v) => setVersions(Array.isArray(v) ? v : [])), []);

  useEffect(() => {
    getCatalog()
      .then((c) => {
        setCatalog(c && Array.isArray(c.properties) ? c : null);
        setAccess('ok');
        refreshVersions().catch(() => undefined);
      })
      .catch((e) => {
        if (e instanceof DesignerApiError && (e.status === 404 || e.status === 401 || e.status === 403)) setAccess('denied');
        else {
          setAccess('error');
          setMessage({ kind: 'bad', text: e.message });
        }
      });
  }, [refreshVersions]);

  // Start from the live version when there is one.
  useEffect(() => {
    if (loadedLive.current) return;
    const live = versions.find((v) => v.status === 'released');
    if (!live) return;
    loadedLive.current = true;
    getVersion(live.id).then((v) => {
      setContent(clone(v.content));
      setBase({ json: JSON.stringify(v.content), label: `Version ${v.version} (live)` });
    });
  }, [versions, setContent]);

  const setPage = (fn: (p: PageDef) => PageDef) => setContent((c) => ({ ...c, pages: { ...c.pages, [pageKey]: fn(c.pages[pageKey]) } }));
  const setBlocks = (fn: (blocks: AnyBlock[]) => AnyBlock[]) => setPage((p) => ({ ...p, blocks: fn(p.blocks as AnyBlock[]) as any }));

  const answerPaths = useMemo(() => {
    const out = new Set<string>();
    const walk = (blocks: AnyBlock[]) =>
      (blocks || []).forEach((b) => {
        if (typeof b.field === 'string') out.add(b.field);
        if (kids(b)) walk(kids(b) as AnyBlock[]);
      });
    Object.values(content.pages).forEach((p) => walk(p.blocks as AnyBlock[]));
    return Array.from(out).sort();
  }, [content]);

  const fills = useMemo(() => designerFills(content), [content]);
  const builtInFills = useMemo(() => designerFills(BUILT_IN), []);

  const move = (from: Path, to: Path) => {
    if (from.slice(0, -1).join('.') !== to.slice(0, -1).join('.')) return setMessage({ kind: 'bad', text: 'Rows move within their own box; use the JSON to move between boxes.' });
    const parent = from.slice(0, -1);
    const a = from[from.length - 1];
    const b = to[to.length - 1];
    const siblings = parent.length ? kids(getAt(page!.blocks as AnyBlock[], parent)) || [] : (page!.blocks as AnyBlock[]);
    if (b < 0 || b >= siblings.length || a === b) return;
    setBlocks((blocks) => {
      const moved = getAt(blocks, from);
      const without = updateAt(blocks, from, () => null);
      return insertAt(without, parent, b, moved);
    });
    setSelected([...parent, b]);
  };

  const addBlock = (tpl: AnyBlock, inside = false) => {
    setAddOpen(false);
    if (!page) return;
    const blocks = page.blocks as AnyBlock[];
    let parent: Path = [];
    let index = blocks.length;
    if (selected) {
      const sel = getAt(blocks, selected);
      if (inside && kids(sel)) {
        parent = selected;
        index = kids(sel)!.length;
      } else {
        parent = selected.slice(0, -1);
        index = selected[selected.length - 1] + 1;
      }
    }
    setBlocks((bs) => insertAt(bs, parent, index, clone(tpl)));
    setSelected([...parent, index]);
  };

  const deleteSelected = () => {
    if (!selected || !page) return;
    const at = selected;
    setBlocks((bs) => updateAt(bs, at, () => null));
    // Select the row that took its place (or the one before), so Delete can repeat.
    const parentPath = at.slice(0, -1);
    const siblings = parentPath.length ? kids(getAt(page.blocks as AnyBlock[], parentPath)) || [] : (page.blocks as AnyBlock[]);
    const i = at[at.length - 1];
    if (siblings.length > 1) setSelected([...parentPath, Math.min(i, siblings.length - 2)]);
    else setSelected(parentPath.length ? parentPath : null);
    setMessage({ kind: 'ok', text: 'Row deleted. Ctrl+Z puts it back.' });
  };

  // Every row's path in screen order, for the up / down arrow keys.
  const order = useMemo(() => {
    const out: Path[] = [];
    const walk = (blocks: AnyBlock[], parent: Path) =>
      (blocks || []).forEach((b, i) => {
        out.push([...parent, i]);
        if (kids(b)) walk(kids(b) as AnyBlock[], [...parent, i]);
      });
    if (page) walk(page.blocks as AnyBlock[], []);
    return out;
  }, [page]);

  // Keyboard shortcuts (Pages tab). The handler is refreshed every render so it
  // always sees the current selection; the listener itself is added once.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const el = e.target as HTMLElement;
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (dirty && !busy) save();
      return;
    }
    if (typing || tab !== 'pages') return;
    const key = e.key;
    if (mod && key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (mod && (key.toLowerCase() === 'y' || (key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (mod && key.toLowerCase() === 'd' && selected && page) {
      e.preventDefault();
      addBlock(getAt(page.blocks as AnyBlock[], selected));
    } else if ((key === 'Delete' || key === 'Backspace') && selected) {
      e.preventDefault();
      deleteSelected();
    } else if (key === 'Escape') {
      setSelected(null);
      setAddOpen(false);
    } else if ((key === 'ArrowUp' || key === 'ArrowDown') && e.altKey && selected) {
      e.preventDefault();
      const i = selected[selected.length - 1];
      move(selected, [...selected.slice(0, -1), key === 'ArrowUp' ? i - 1 : i + 1]);
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (!order.length) return;
      e.preventDefault();
      const at = selected ? order.findIndex((p) => p.join('.') === selected.join('.')) : -1;
      const next = key === 'ArrowDown' ? Math.min(at + 1, order.length - 1) : Math.max(at - 1, 0);
      setSelected(order[next]);
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const v = await saveDraft(content, note);
      setBase({ json: JSON.stringify(content), label: `Version ${v.version} (draft)` });
      setNote('');
      setLastSaved(v);
      setMessage({ kind: 'ok', text: `Saved as draft version ${v.version}. Clients don't see it until you make it live.` });
      await refreshVersions();
    } catch (e: any) {
      setMessage({ kind: 'bad', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    if (confirm !== key) return setConfirm(key);
    setConfirm(null);
    setBusy(true);
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      await refreshVersions();
    } catch (e: any) {
      setMessage({ kind: 'bad', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const catalogRows = useMemo(() => {
    if (!catalog) return { list: [] as CatalogProperty[], total: 0 };
    const q = cq.trim().toLowerCase();
    const all = catalog.properties.filter((p) => {
      if (cType && p.type !== cType) return false;
      const asked = Object.keys(p.filledBy).length > 0 || builtInFills.has(p.name);
      const designer = fills.has(p.name) && !builtInFills.has(p.name);
      if (cStatus === 'asked' && !asked) return false;
      if (cStatus === 'designer' && !designer) return false;
      if (cStatus === 'not' && (asked || designer)) return false;
      return !q || p.name.toLowerCase().includes(q) || p.label.toLowerCase().includes(q) || p.model.toLowerCase().includes(q);
    });
    return { list: all.slice(0, 200), total: all.length };
  }, [catalog, cq, cType, cStatus, fills, builtInFills]);

  if (access === 'denied') return <NotFound />;
  if (access !== 'ok') {
    return (
      <div className="idz-root">
        <div className="container py-5 text-center text-muted">
          {access === 'checking' ? 'Loading…' : `Couldn’t open the Designer: ${message?.text || 'try again.'}`}
        </div>
      </div>
    );
  }

  const pageKeys = Object.keys(content.pages);
  const planList = Object.entries(content.interview.plans);
  const pagesUsing = (key: string) => planList.filter(([, p]) => p.pages.includes(key)).length;
  // The preview always uses a plan that shows the open page: the chosen one if it does,
  // otherwise the first plan that does.
  const showsPage = (plan: string, key: string) => !!content.interview.plans[plan]?.pages.includes(key);
  const previewPlan = showsPage(formType, pageKey) ? formType : planList.find(([k]) => showsPage(k, pageKey))?.[0] || formType;

  return (
    <div className="idz-root">
      <header className="idz-header">
        <div>
          <div className="idz-title">DESIGNER — GeauxPlans Interview</div>
          <div className="idz-status">
            Editing: {base.label} · {dirty ? 'Unsaved changes — nothing is written until you click Save draft' : 'No unsaved changes'} · Clients only see a version after Make live
          </div>
        </div>
        <div className="idz-actions">
          <input className="form-control form-control-sm" style={{ width: 220 }} placeholder="Note for this version (optional)" value={note} onChange={(e) => setNote(e.target.value)} disabled={!dirty} />
          <button type="button" className="btn btn-sm btn-light" disabled={busy || !dirty} onClick={save} title={dirty ? '' : 'No changes to save'}>
            <i className="fas fa-save me-1"></i>Save draft
          </button>
          <button type="button" className="btn btn-sm btn-outline-light" disabled={!dirty} onClick={() => setContent(JSON.parse(base.json))}>
            Revert
          </button>
          {lastSaved && !dirty && lastSaved.status !== 'released' && (
            <button
              type="button"
              className={`btn btn-sm ${confirm === lastSaved.id ? 'btn-warning' : 'btn-success'}`}
              disabled={busy}
              onClick={() =>
                run(lastSaved.id, () => releaseVersion(lastSaved.id), `Version ${lastSaved.version} is live. New client interviews use it within a minute.`).then(() =>
                  setLastSaved((v) => (v && confirm === v.id ? { ...v, status: 'released' } : v))
                )
              }
            >
              {confirm === lastSaved.id ? 'Click again: clients get this version' : `Make version ${lastSaved.version} live`}
            </button>
          )}
          <Link to="/admin/templates" className="btn btn-sm btn-outline-light">
            Word templates
          </Link>
        </div>
      </header>

      <nav className="idz-tabs">
        {(
          [
            ['pages', `PAGES (${pageKeys.length})`],
            ['plans', `PLANS (${planList.length})`],
            ['catalog', `CATALOG${catalog ? ` (${catalog.properties.length})` : ''}`],
            ['history', `HISTORY (${versions.length})`],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} type="button" className={`idz-tab ${tab === k ? 'is-active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </nav>

      {message && (
        <div className={`idz-msg ${message.kind === 'bad' ? 'is-bad' : ''}`} onClick={() => setMessage(null)}>
          {message.text}
        </div>
      )}

      {tab === 'pages' && (
        <div className="idz-grid">
          <aside className="idz-left">
            <div className="idz-label">Pages</div>
            {pageKeys.map((k) => (
              <button
                key={k}
                type="button"
                className={`idz-page ${k === pageKey ? 'is-active' : ''} ${showsPage(previewPlan, k) ? '' : 'is-off'}`}
                title={showsPage(previewPlan, k) ? undefined : `${content.interview.plans[previewPlan]?.title || previewPlan} doesn’t show this page — the preview switches to a plan that does.`}
                onClick={() => {
                  setPageKey(k);
                  setSelected(null);
                }}
              >
                <span>{content.interview.pageNames[k] || k}</span>
                <small>
                  {k} · {pagesUsing(k)} plan{pagesUsing(k) === 1 ? '' : 's'}
                </small>
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm btn-link mt-2"
              onClick={() => {
                const key = `page_${pageKeys.length + 1}`;
                setContent((c) => ({
                  ...c,
                  pages: { ...c.pages, [key]: { page: key, title: 'New page', blocks: [{ type: 'heading', level: 2, text: '{step}. New page' }] } as any },
                  interview: { ...c.interview, pageNames: { ...c.interview.pageNames, [key]: 'New page' } },
                }));
                setPageKey(key);
                setSelected(null);
              }}
            >
              + New page
            </button>
            <div className="idz-hint mt-2">Add a new page to a plan on the PLANS tab.</div>
          </aside>

          <section className="idz-center">
            <div className="idz-toolbar">
              <input className="form-control form-control-sm" style={{ maxWidth: 200 }} value={page?.title || ''} title="Page title" onChange={(e) => setPage((p) => ({ ...p, title: e.target.value }))} />
              <input className="form-control form-control-sm" style={{ maxWidth: 180 }} placeholder="Search this page" value={search} onChange={(e) => setSearch(e.target.value)} />
              <div className="position-relative">
                <button type="button" className="idz-add" onClick={() => setAddOpen((o) => !o)}>
                  ＋ Add row
                </button>
                {addOpen && (
                  <div className="idz-menu">
                    {Object.entries(TEMPLATES).map(([k, tpl]) => (
                      <button key={k} type="button" onClick={() => addBlock(tpl)}>
                        <span style={{ color: TYPES[k].color }}>{TYPES[k].icon}</span> {TYPES[k].name}
                      </button>
                    ))}
                    {block && kids(block) && (
                      <>
                        <hr />
                        <div className="idz-hint px-2">Inside the selected box:</div>
                        {['text', 'input', 'select', 'radio'].map((k) => (
                          <button key={k} type="button" onClick={() => addBlock(TEMPLATES[k], true)}>
                            <span style={{ color: TYPES[k].color }}>{TYPES[k].icon}</span> {TYPES[k].name}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
              {selected && (
                <>
                  <button type="button" className="btn btn-sm btn-outline-secondary" title="Move up" disabled={selected[selected.length - 1] === 0} onClick={() => move(selected, [...selected.slice(0, -1), selected[selected.length - 1] - 1])}>
                    ↑
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" title="Move down" onClick={() => move(selected, [...selected.slice(0, -1), selected[selected.length - 1] + 1])}>
                    ↓
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" title="Duplicate" onClick={() => addBlock(getAt(page!.blocks as AnyBlock[], selected))}>
                    ⧉
                  </button>
                </>
              )}
              <span
                className="idz-hint ms-2"
                title={'Delete: delete row\nUp / Down: select previous / next row\nAlt+Up / Alt+Down: move row\nCtrl+D: duplicate row\nCtrl+Z / Ctrl+Y: undo / redo\nCtrl+S: save draft\nEsc: deselect'}
                style={{ cursor: 'help' }}
              >
                ⌨ Shortcuts
              </span>
              <button type="button" className="btn btn-sm btn-outline-secondary" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo}>
                ↶
              </button>
              <button type="button" className="btn btn-sm btn-outline-secondary" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}>
                ↷
              </button>
              <div className="ms-auto d-flex gap-1">
                {(['rows', 'both', 'preview'] as const).map((v) => (
                  <button key={v} type="button" className={`btn btn-sm ${view === v ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setView(v)}>
                    {v === 'rows' ? 'Rows' : v === 'both' ? 'Rows + preview' : 'Preview'}
                  </button>
                ))}
              </div>
            </div>

            <div className={`idz-work ${view}`}>
              {view !== 'preview' && page && (
                <div className="idz-rows">
                  <Rows blocks={page.blocks as AnyBlock[]} parent={[]} selected={selected} onSelect={setSelected} onMove={move} search={search} counter={{ n: 0 }} />
                </div>
              )}
              {view !== 'rows' && page && (
                <div className="idz-preview-wrap">
                  <div className="idz-preview-bar">
                    <select className="form-select form-select-sm" value={previewPlan} onChange={(e) => setFormType(e.target.value)}>
                      {planList.map(([k, p]) => (
                        <option key={k} value={k} disabled={!showsPage(k, pageKey)}>
                          {p.title}
                          {showsPage(k, pageKey) ? '' : ' — doesn’t show this page'}
                        </option>
                      ))}
                    </select>
                    <label className="idz-check">
                      <input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} /> Sample answers
                    </label>
                  </div>
                  {!showsPage(previewPlan, pageKey) && <div className="idz-warn">No plan shows this page yet. Add it to a plan on the PLANS tab.</div>}
                  <Preview content={content} pageKey={pageKey} formType={previewPlan} sample={sample} highlight={selected} />
                </div>
              )}
            </div>
          </section>

          <aside className="idz-right">
            {block ? (
              <CellEditor
                key={`${pageKey}:${selected!.join('.')}`}
                block={block}
                answerPaths={answerPaths}
                catalogNames={catalog?.properties.map((p) => p.name) || []}
                onChange={(b) => setBlocks((bs) => updateAt(bs, selected!, () => b))}
                onDelete={deleteSelected}
              />
            ) : (
              <div className="idz-empty">
                <p>Click a row to edit it.</p>
                <p className="idz-hint">Questions show a dark right edge. Drag a row by its number to move it within its box.</p>
                {page && (
                  <>
                    <div className="idz-label">Page checks</div>
                    {(page.checks || []).length === 0 && <div className="idz-hint">None.</div>}
                    {(page.checks || []).map((c, i) => (
                      <div key={i} className="idz-check-row">
                        <strong>{c.message}</strong>
                        <div className="idz-hint">
                          on {c.error} when {condText(c.when)}
                        </div>
                      </div>
                    ))}
                    <details className="mt-2">
                      <summary className="idz-label" style={{ cursor: 'pointer' }}>
                        Edit checks, hidden answers, derived answers (JSON)
                      </summary>
                      <div className="idz-label">Checks</div>
                      <JsonField value={page.checks} rows={6} allowUndefined onChange={(v) => setPage((p) => ({ ...p, checks: v }))} />
                      <div className="idz-label">Hidden answers</div>
                      <JsonField value={page.answers} rows={4} allowUndefined onChange={(v) => setPage((p) => ({ ...p, answers: v }))} />
                      <div className="idz-label">Derived answers</div>
                      <JsonField value={page.derived} rows={4} allowUndefined onChange={(v) => setPage((p) => ({ ...p, derived: v }))} />
                    </details>
                  </>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {tab === 'pages' && (
        <DesignerAssistant
          pageKey={pageKey}
          page={page}
          pageName={content.interview.pageNames[pageKey] || pageKey}
          selected={selected}
          plans={planList.filter(([, pl]) => pl.pages.includes(pageKey)).map(([k]) => k)}
          onApply={(next, focus) => {
            setContent((c) => ({ ...c, pages: { ...c.pages, [pageKey]: next } }));
            setSelected(focus);
            setMessage({ kind: 'ok', text: 'Assistant changes applied — not saved yet. Ctrl+Z undoes them.' });
          }}
        />
      )}

      {tab === 'plans' && (
        <div className="idz-pane">
          <p className="idz-hint">Each plan&rsquo;s title and the pages it shows, in order. Progress-bar names are per page.</p>
          <div className="idz-plans">
            {planList.map(([k, p]) => (
              <div key={k} className="idz-plan">
                <div className="idz-label">{k}</div>
                <input
                  className="form-control form-control-sm mb-2"
                  value={p.title}
                  onChange={(e) => setContent((c) => ({ ...c, interview: { ...c.interview, plans: { ...c.interview.plans, [k]: { ...p, title: e.target.value } } } }))}
                />
                {p.pages.map((pg, i) => {
                  const setPages = (pages: string[]) => setContent((c) => ({ ...c, interview: { ...c.interview, plans: { ...c.interview.plans, [k]: { ...p, pages } } } }));
                  return (
                    <div key={pg + i} className={`idz-plan-page ${addAfter[k] === i ? 'is-insert' : ''}`}>
                      <span>
                        {i + 1}. {content.interview.pageNames[pg] || pg}
                      </span>
                      <span>
                        <button
                          type="button"
                          className="idz-x"
                          title="Add the next page after this one"
                          onClick={() => setAddAfter((a) => ({ ...a, [k]: a[k] === i ? -2 : i }))}
                        >
                          ＋
                        </button>
                        <button type="button" className="idz-x" disabled={i === 0} onClick={() => setPages(p.pages.map((x, j) => (j === i - 1 ? pg : j === i ? p.pages[i - 1] : x)))}>
                          ↑
                        </button>
                        <button type="button" className="idz-x" disabled={i === p.pages.length - 1} onClick={() => setPages(p.pages.map((x, j) => (j === i + 1 ? pg : j === i ? p.pages[i + 1] : x)))}>
                          ↓
                        </button>
                        <button type="button" className="idz-x text-danger" onClick={() => setPages(p.pages.filter((_, j) => j !== i))}>
                          ×
                        </button>
                      </span>
                    </div>
                  );
                })}
                <select
                  className="form-select form-select-sm mt-1"
                  value=""
                  onChange={(e) => {
                    const pg = e.target.value;
                    if (!pg) return;
                    const pages = [...p.pages];
                    const after = addAfter[k];
                    const review = pages.indexOf('review');
                    const at = after !== undefined && after >= 0 ? after + 1 : review >= 0 ? review : pages.length;
                    pages.splice(at, 0, pg);
                    setAddAfter((a) => ({ ...a, [k]: at }));
                    setContent((c) => ({ ...c, interview: { ...c.interview, plans: { ...c.interview.plans, [k]: { ...p, pages } } } }));
                  }}
                >
                  <option value="">
                    {addAfter[k] !== undefined && addAfter[k] >= 0 && p.pages[addAfter[k]]
                      ? `+ Add a page after ${addAfter[k] + 1}. ${content.interview.pageNames[p.pages[addAfter[k]]] || p.pages[addAfter[k]]}…`
                      : p.pages.includes('review')
                        ? '+ Add a page just before Review…'
                        : '+ Add a page at the end…'}
                  </option>
                  {pageKeys
                    .filter((x) => !p.pages.includes(x))
                    .map((x) => (
                      <option key={x} value={x}>
                        {content.interview.pageNames[x] || x}
                      </option>
                    ))}
                </select>
              </div>
            ))}
          </div>
          <div className="idz-label mt-3">Progress-bar names</div>
          <div className="idz-names">
            {pageKeys.map((k) => (
              <label key={k}>
                <span className="idz-mono">{k}</span>
                <input
                  className="form-control form-control-sm"
                  value={content.interview.pageNames[k] || ''}
                  onChange={(e) => setContent((c) => ({ ...c, interview: { ...c.interview, pageNames: { ...c.interview.pageNames, [k]: e.target.value } } }))}
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="idz-pane">
          <div className="idz-toolbar">
            <input className="form-control form-control-sm" style={{ maxWidth: 240 }} placeholder="Search catalog" value={cq} onChange={(e) => setCq(e.target.value)} />
            <select className="form-select form-select-sm" style={{ maxWidth: 170 }} value={cType} onChange={(e) => setCType(e.target.value)}>
              <option value="">All types</option>
              {['text', 'number', 'date', 'true/false', 'selection', 'object'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select className="form-select form-select-sm" style={{ maxWidth: 230 }} value={cStatus} onChange={(e) => setCStatus(e.target.value as any)}>
              <option value="not">Not asked by GeauxPlans</option>
              <option value="asked">Asked by the built-in interview</option>
              <option value="designer">Added in the Designer</option>
              <option value="all">All</option>
            </select>
            <span className="idz-hint">Add questions to</span>
            <select className="form-select form-select-sm" style={{ maxWidth: 200 }} value={cTarget || pageKey} onChange={(e) => setCTarget(e.target.value)}>
              {pageKeys.map((k) => (
                <option key={k} value={k}>
                  {content.interview.pageNames[k] || k}
                </option>
              ))}
            </select>
            <span className="ms-auto idz-hint">
              Showing {catalogRows.list.length} of {catalogRows.total}
            </span>
          </div>
          {!catalog && <div className="idz-hint p-3">Loading the catalog…</div>}
          <div className="idz-catalog">
            {catalogRows.list.map((p) => {
              const q = questionFor(p);
              const plans = Object.keys(p.filledBy);
              const onPages = fills.get(p.name) || [];
              return (
                <div key={`${p.model}.${p.name}`} className="idz-cat-row">
                  <span className="idz-type">{TYPES[q?.type || '']?.icon || '◎'}</span>
                  <div className="idz-cat-main">
                    <div>
                      <strong className="idz-mono">{p.name}</strong> <span className="idz-chip">{p.type}{p.isList ? ' list' : ''}</span> <span className="idz-hint">{p.model}</span>
                    </div>
                    <div className="idz-cat-label">{p.label}</div>
                    {(plans.length > 0 || onPages.length > 0) && (
                      <div className="idz-hint">
                        {plans.length > 0 && <>Asked on {plans.length} plan{plans.length === 1 ? '' : 's'} ({(Object.values(p.filledBy)[0] || [])[0]?.label})</>}
                        {onPages.length > 0 && <> · on page{onPages.length === 1 ? '' : 's'} {onPages.join(', ')}</>}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    disabled={!q}
                    title={q ? '' : 'Lists and people need a repeating-list question; add one from the JSON'}
                    onClick={() => {
                      const target = cTarget || pageKey;
                      setContent((c) => {
                        const pg = c.pages[target];
                        const reviewAlert = (pg.blocks as AnyBlock[]).findIndex((b) => b.type === 'alert' && plain(b.title).startsWith('Review'));
                        const at = reviewAlert >= 0 ? reviewAlert : pg.blocks.length;
                        return { ...c, pages: { ...c.pages, [target]: { ...pg, blocks: insertAt(pg.blocks as AnyBlock[], [], at, q) as any } } };
                      });
                      setPageKey(target);
                      setTab('pages');
                      const pg = content.pages[target];
                      const reviewAlert = (pg.blocks as AnyBlock[]).findIndex((b) => b.type === 'alert' && plain(b.title).startsWith('Review'));
                      setSelected([reviewAlert >= 0 ? reviewAlert : pg.blocks.length]);
                      setMessage({ kind: 'ok', text: `Added a question for ${p.name} to ${target}. Its answer goes straight to that catalog field.` });
                    }}
                  >
                    Add question
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="idz-pane">
          <div className="d-flex gap-2 mb-3">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => {
                setContent(clone(BUILT_IN));
                setBase({ json: JSON.stringify(BUILT_IN), label: 'Built-in lists' });
              }}
            >
              Open the built-in lists
            </button>
            <button type="button" className={`btn btn-sm ${confirm === 'builtin' ? 'btn-danger' : 'btn-outline-danger'}`} disabled={busy} onClick={() => run('builtin', switchToBuiltInLists, 'Clients now get the built-in lists.')}>
              {confirm === 'builtin' ? 'Click again: clients get the built-in lists' : 'Use built-in lists for clients'}
            </button>
          </div>
          {versions.length === 0 && <p className="idz-hint">No saved versions yet. Clients get the built-in lists.</p>}
          <table className="table table-sm idz-table">
            <thead>
              <tr>
                <th>Version</th>
                <th>Status</th>
                <th>Note</th>
                <th>Saved</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id}>
                  <td>{v.version}</td>
                  <td>
                    <span className={`idz-chip ${v.status === 'released' ? 'is-live' : ''}`}>{v.status === 'released' ? 'LIVE' : v.status}</span>
                    {v.released_at && <div className="idz-hint">{when(v.released_at)} by {v.released_by}</div>}
                  </td>
                  <td>{v.note}</td>
                  <td>
                    {when(v.created_at)}
                    <div className="idz-hint">{v.created_by}</div>
                  </td>
                  <td className="text-end">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary me-1"
                      onClick={() =>
                        getVersion(v.id).then((full) => {
                          setContent(clone(full.content));
                          setBase({ json: JSON.stringify(full.content), label: `Version ${v.version} (${v.status === 'released' ? 'live' : v.status})` });
                          setTab('pages');
                        })
                      }
                    >
                      Open
                    </button>
                    {v.status !== 'released' && (
                      <button type="button" className={`btn btn-sm ${confirm === v.id ? 'btn-success' : 'btn-outline-success'}`} disabled={busy} onClick={() => run(v.id, () => releaseVersion(v.id), `Version ${v.version} is live. New client interviews use it within a minute.`)}>
                        {confirm === v.id ? 'Click again to make live' : 'Make live'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default InterviewDesigner;
