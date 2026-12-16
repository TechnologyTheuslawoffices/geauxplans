import React from 'react';
import {
  Block,
  Env,
  Inline,
  InterviewContext,
  OptionDef,
  PageDef,
  Scope,
  TOP,
  act,
  choices,
  fill,
  read,
  resolve,
  shown,
  test,
  write,
} from './engine';
import { SOURCES, ROWS } from './sources';
import { handlePhoneChange } from './lists';

/**
 * Draws an interview page from its question list (src/interview/pages/*.json).
 *
 * The lists describe the GeauxPlans interview exactly — wording, order, sections,
 * when each question shows, starting answers — and this turns them back into
 * the same Bootstrap markup the hand-written pages used, so a page moved to a
 * list looks and behaves the same. The list format and the answer rules are in
 * engine.ts; named lists, wording tokens and effects in sources.ts.
 */

export type { Block, PageDef, InterviewContext } from './engine';
export { getAnswer } from './engine';

interface Props {
  def: PageDef;
  ctx: InterviewContext;
  /** Interview Designer: outline the block at this path (indexes into blocks). */
  highlight?: number[] | null;
}

/** **bold**, *italic*, ***both*** → <strong>/<em>; everything else is plain text. */
function rich(text: string): React.ReactNode {
  const parts = text.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*)/g).filter((p) => p !== '');
  const nodes = parts.map((p, i) => {
    if (p.startsWith('***') && p.endsWith('***') && p.length > 6)
      return (
        <strong key={i}>
          <em>{p.slice(3, -3)}</em>
        </strong>
      );
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
    return p;
  });
  return nodes.length === 1 ? nodes[0] : nodes;
}

function inline(value: Inline | undefined, env: Env): React.ReactNode {
  if (value === undefined) return null;
  if (typeof value === 'string') return rich(fill(value, env));
  if (Array.isArray(value)) return value.map((v, i) => <React.Fragment key={i}>{inline(v, env)}</React.Fragment>);
  if (!test(value.showIf, env)) return null;
  if (!value.tag) return <>{inline(value.text, env)}</>;
  return React.createElement(value.tag, { className: value.className, style: value.style }, inline(value.text, env));
}

const isBlocks = (h: unknown): h is Block[] => Array.isArray(h) && h.every((x) => x && typeof x === 'object' && 'type' in x);

const QuestionPage: React.FC<Props> = ({ def, ctx, highlight }) => {
  const top: Env = { ctx, scope: TOP, page: def, at: [], mark: highlight ? highlight.join('.') : undefined };
  return <div className="poa-page">{render(def.blocks, top)}</div>;
};

function render(blocks: Block[], env: Env): React.ReactNode {
  return blocks.map((b, i) => {
    if (!test(b.showIf, env)) return null;
    const at = [...(env.at || []), i];
    const drawn = block(b, { ...env, at });
    // The Designer's selected row; clients never get a highlight.
    if (env.mark !== undefined && env.mark === at.join('.')) {
      return (
        <div key={i} className="qp-highlight">
          {drawn}
        </div>
      );
    }
    return <React.Fragment key={i}>{drawn}</React.Fragment>;
  });
}

function errorOf(env: Env, field: string): string | undefined {
  return env.ctx.errors[resolve(field, env.scope)];
}

/** "Label *" — the label with the red required star. */
function label(b: { label?: Inline; required?: boolean; labelClassName?: string; id?: string }, env: Env, htmlFor?: string) {
  if (b.label === undefined) return null;
  return (
    <label className={b.labelClassName ?? 'form-label'} htmlFor={htmlFor}>
      {inline(b.label, env)}
      {b.required && (
        <>
          {' '}
          <span className="text-danger">*</span>
        </>
      )}
    </label>
  );
}

const feedback = (err: string | undefined) => (err ? <div className="invalid-feedback">{err}</div> : null);
const withError = (base: string, err: string | undefined) => (err ? `${base} is-invalid` : base);

/** The question with its wrapping div (unless `bare`). */
function wrap(b: { bare?: boolean; className?: string }, children: React.ReactNode, fallback = 'mb-3') {
  return b.bare ? <>{children}</> : <div className={b.className ?? fallback}>{children}</div>;
}

function block(b: Block, env: Env): React.ReactNode {
  const { ctx } = env;
  const text = (t: Inline | undefined) => inline(t, env);
  const tokens = (t: string | undefined) => (t === undefined ? undefined : fill(t, env));

  switch (b.type) {
    case 'heading': {
      const Tag = `h${b.level}` as 'h2';
      return <Tag className={b.className}>{text(b.text)}</Tag>;
    }
    case 'text':
      return <p className={b.className}>{text(b.text)}</p>;
    case 'divider':
      return <hr className={b.className} />;
    case 'group':
      return render(b.blocks, env);
    case 'el':
      return React.createElement(
        b.tag,
        { ...b.attrs, className: b.className, style: b.style, id: b.id },
        b.blocks ? render(b.blocks, env) : text(b.text)
      );
    case 'list': {
      const items = b.items.map((item, i) => {
        const entry = typeof item === 'object' && !Array.isArray(item) && 'text' in item && !('tag' in item) ? item : { text: item as Inline };
        return test(entry.showIf, env) ? <li key={i}>{text(entry.text)}</li> : null;
      });
      return React.createElement(b.ordered ? 'ol' : 'ul', { className: b.className, style: b.style }, items);
    }
    case 'card': {
      const collapsed = b.collapse ? Boolean(ctx.ui?.collapsed?.[b.collapse]) : false;
      return (
        <div className={b.className ?? 'card mb-3'}>
          {b.header !== undefined && (
            <div
              className={b.headerClassName ?? 'card-header'}
              style={b.collapse ? { cursor: 'pointer' } : undefined}
              onClick={b.collapse ? () => act(env, { toggle: b.collapse as string }) : undefined}
            >
              {isBlocks(b.header) ? render(b.header, env) : text(b.header as Inline)}
            </div>
          )}
          <div className={[b.bodyClassName ?? 'card-body', collapsed ? 'd-none' : ''].filter(Boolean).join(' ')}>
            {render(b.blocks, env)}
          </div>
        </div>
      );
    }
    case 'alert':
      return (
        <div className={['alert', `alert-${b.variant}`, b.className].filter(Boolean).join(' ')}>
          {b.title !== undefined && (
            <h5>
              {b.icon && <i className={b.icon}></i>}
              {text(b.title)}
            </h5>
          )}
          {render(b.blocks, env)}
        </div>
      );
    case 'button':
      return (
        <button type="button" className={b.className} onClick={() => act(env, b.action)}>
          {b.icon && <i className={b.icon}></i>}
          {text(b.text)}
        </button>
      );
    case 'error': {
      const err = errorOf(env, b.field);
      return err ? <div className={b.className ?? 'text-danger small mb-3'}>{err}</div> : null;
    }
    case 'repeat': {
      const items = (read(env, b.field) as any[]) || [];
      const base = resolve(b.field, env.scope);
      return items.map((item, index) => {
        const scope: Scope = { path: `${base}.${index}`, item, index, parent: env.scope };
        return <React.Fragment key={item?.id ?? index}>{render(b.blocks, { ...env, scope })}</React.Fragment>;
      });
    }
    case 'rows':
      return ROWS[b.from](b.arg, env).map((item, index) => {
        const scope: Scope = { path: '', item, index, parent: env.scope, row: true };
        return <React.Fragment key={index}>{render(b.blocks, { ...env, scope })}</React.Fragment>;
      });
    case 'input': {
      const err = errorOf(env, b.field);
      const value = read(env, b.field);
      const listOn = b.datalist && test(b.datalist.showIf, env);
      const onChange = (raw: string) => {
        let v: unknown = raw;
        if (b.format === 'phone') v = handlePhoneChange(raw);
        else if (b.format === 'digits') v = raw.replace(/\D/g, '');
        else if (b.format === 'number') v = raw === '' ? '' : Number(raw);
        write(env, b.field, v, b.onSet);
      };
      return wrap(
        b,
        <>
          {label(b, env, tokens(b.id))}
          <input
            type={b.inputType ?? 'text'}
            className={withError(b.controlClassName ?? 'form-control', err)}
            id={tokens(b.id)}
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            placeholder={typeof b.placeholder === 'string' ? tokens(b.placeholder) : undefined}
            maxLength={b.maxLength}
            min={b.min}
            max={b.max}
            list={listOn ? b.datalist!.id : undefined}
            autoComplete={b.autoComplete}
          />
          {b.datalist && (
            <datalist id={b.datalist.id}>
              {SOURCES[b.datalist.from](b.datalist.arg, env).map((o) => (
                <option key={o.value} value={o.value} />
              ))}
            </datalist>
          )}
          {feedback(err)}
        </>
      );
    }
    case 'textarea': {
      const err = errorOf(env, b.field);
      return wrap(
        b,
        <>
          {label(b, env, tokens(b.id))}
          <textarea
            className={withError(b.controlClassName ?? 'form-control', err)}
            id={tokens(b.id)}
            rows={b.rows}
            value={read(env, b.field) ?? ''}
            onChange={(e) => write(env, b.field, e.target.value, b.onSet)}
            placeholder={typeof b.placeholder === 'string' ? tokens(b.placeholder) : undefined}
          />
          {feedback(err)}
        </>
      );
    }
    case 'select': {
      const err = b.inlineError === false ? undefined : errorOf(env, b.field);
      const value = shown(b, read(env, b.field));
      return wrap(
        b,
        <>
          {label(b, env, tokens(b.id))}
          <select
            className={withError(b.controlClassName ?? 'form-select', err)}
            style={b.controlStyle}
            id={tokens(b.id)}
            value={value == null ? '' : String(value)}
            onChange={(e) => write(env, b.field, e.target.value, b.onSet)}
          >
            {b.placeholder !== undefined && <option value="">{text(b.placeholder)}</option>}
            {choices(b.options, env, b.unique, value).map((c) => (
              <option key={String(c.value)} value={String(c.value)}>
                {text(c.label)}
              </option>
            ))}
          </select>
          {feedback(err)}
        </>
      );
    }
    case 'county': {
      const err = errorOf(env, b.field);
      const value = read(env, b.field) ?? '';
      const state = read(env, b.stateField);
      const counties = SOURCES.counties(b.stateField, env);
      return wrap(
        b,
        <>
          {label(b, env)}
          {counties.length > 0 ? (
            <select className={withError('form-select', err)} value={value} onChange={(e) => write(env, b.field, e.target.value, b.onSet)}>
              <option value="">{text(b.selectPlaceholder ?? `Select {parishWord:${b.stateField}}...`)}</option>
              {counties.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              className={withError('form-control', err)}
              value={value}
              onChange={(e) => write(env, b.field, e.target.value, b.onSet)}
              placeholder={fill(state ? (b.inputPlaceholder as string) ?? 'Enter county' : (b.noStatePlaceholder as string) ?? 'Select state first', env)}
            />
          )}
          {feedback(err)}
        </>
      );
    }
    case 'radio': {
      const err = errorOf(env, b.field);
      const value = shown(b, read(env, b.field));
      const name = fill(b.name, env);
      const opts = choices(b.options, env).map((c, i) => {
        const id = c.id === undefined ? undefined : fill(c.id, env);
        return (
          <div key={i} className={b.inline ? 'form-check form-check-inline' : 'form-check'}>
            <input
              type="radio"
              className="form-check-input"
              name={name}
              id={id}
              value={c.attr === null ? undefined : c.attr ?? String(c.value)}
              checked={value === c.value}
              onChange={() => write(env, b.field, c.value, b.onSet)}
            />
            <label className="form-check-label" htmlFor={id}>
              {text(c.label)}
            </label>
          </div>
        );
      });
      return wrap(
        b,
        <>
          {label(b, env)}
          {b.group === false ? opts : <div>{opts}</div>}
          {feedback(err)}
        </>
      );
    }
    case 'checkbox': {
      const id = tokens(b.id);
      return wrap(
        b,
        <div className={b.wrapClassName ?? 'form-check'}>
          <input
            type="checkbox"
            className="form-check-input"
            id={id}
            checked={Boolean(read(env, b.field))}
            onChange={(e) => write(env, b.field, e.target.checked, b.onSet)}
          />
          <label className="form-check-label" htmlFor={id}>
            {text(b.text)}
          </label>
        </div>
      );
    }
    case 'checkboxes': {
      const picked = (read(env, b.field) as unknown[] | undefined) || [];
      const opts = choices(b.options as OptionDef[], env);
      return opts.map((o, i) => (
        <div key={i} className="form-check mb-2">
          <input
            type="checkbox"
            className="form-check-input"
            checked={picked.includes(o.value)}
            onChange={(e) =>
              write(env, b.field, e.target.checked ? [...picked, o.value] : picked.filter((v) => v !== o.value), b.onSet)
            }
          />
          <label className="form-check-label">{text(o.label)}</label>
        </div>
      ));
    }
    default:
      return null;
  }
}

export default QuestionPage;
