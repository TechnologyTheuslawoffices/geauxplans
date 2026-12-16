import React from 'react';

/**
 * Draws an interview page from its question list (src/interview/pages/*.json).
 *
 * The lists describe the GeauxPlans interview exactly — wording, order, sections,
 * when each question shows — and this turns them back into the same Bootstrap
 * markup the hand-written pages used, so a page moved to a list looks and
 * behaves the same. Answers are read and written at each question's `field`
 * path in the form data, the same paths the backend mapping reads.
 *
 * Text may use **bold** and *italic*, and the tokens {step}, {client} and
 * {spouse}, filled from the page context.
 */

export interface ShowIf {
  /** Show only when the answer at `field` equals this value. */
  field?: string;
  equals?: string | boolean | number;
  /** Show only on two-person (true) or one-person (false) plans. */
  twoPerson?: boolean;
}

interface Base {
  showIf?: ShowIf;
  className?: string;
}

export interface Option {
  value: string;
  label: string;
}

/** A question: where its answer is stored and which document fields it fills. */
interface Question extends Base {
  id: string;
  field: string;
  fills?: string[];
  label?: string;
  required?: boolean;
}

export type Block =
  | (Base & { type: 'heading'; level: 2 | 3 | 4 | 5; text: string })
  | (Base & { type: 'text'; text: string })
  | (Base & { type: 'divider' })
  | (Base & { type: 'group'; blocks: Block[] })
  | (Base & { type: 'card'; header: string; blocks: Block[] })
  | (Base & { type: 'alert'; variant: string; icon?: string; title?: string; blocks: Block[] })
  | (Question & { type: 'select'; placeholder?: string; options: Option[] })
  | (Question & { type: 'checkboxes'; options: Option[] });

export interface PageDef {
  page: string;
  title: string;
  blocks: Block[];
}

export interface PageContext {
  step: number;
  client: string;
  spouse: string;
  twoPerson: boolean;
}

interface Props {
  def: PageDef;
  data: unknown;
  context: PageContext;
  onChange: (field: string, value: unknown) => void;
}

/** The answer stored at a dotted path. */
export function getAnswer(data: unknown, field: string): unknown {
  return field.split('.').reduce<any>((at, key) => (at == null ? undefined : at[key]), data);
}

function shows(showIf: ShowIf | undefined, data: unknown, context: PageContext): boolean {
  if (!showIf) return true;
  if (showIf.twoPerson !== undefined && showIf.twoPerson !== context.twoPerson) return false;
  if (showIf.field !== undefined && getAnswer(data, showIf.field) !== showIf.equals) return false;
  return true;
}

const fill = (text: string, context: PageContext) =>
  text.replace(/\{(step|client|spouse)\}/g, (_, key: keyof PageContext) => String(context[key]));

/** **bold** and *italic* → <strong>/<em>; everything else is plain text. */
function rich(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter((p) => p !== '');
  const nodes = parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 1) return <em key={i}>{p.slice(1, -1)}</em>;
    return p;
  });
  return nodes.length === 1 ? nodes[0] : nodes;
}

const QuestionPage: React.FC<Props> = ({ def, data, context, onChange }) => {
  const text = (t: string) => rich(fill(t, context));

  const render = (blocks: Block[]): React.ReactNode =>
    blocks.map((b, i) => (shows(b.showIf, data, context) ? <React.Fragment key={i}>{block(b)}</React.Fragment> : null));

  const block = (b: Block): React.ReactNode => {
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
        return render(b.blocks);
      case 'card':
        return (
          <div className={b.className || 'card mb-3'}>
            <div className="card-header">{text(b.header)}</div>
            <div className="card-body">{render(b.blocks)}</div>
          </div>
        );
      case 'alert':
        return (
          <div className={['alert', `alert-${b.variant}`, b.className].filter(Boolean).join(' ')}>
            {b.title && (
              <h5>
                {b.icon && <i className={b.icon}></i>}
                {text(b.title)}
              </h5>
            )}
            {render(b.blocks)}
          </div>
        );
      case 'select':
        return (
          <div className={b.className || 'mb-3'}>
            {b.label && (
              <label className="form-label">
                {text(b.label)}
                {b.required && (
                  <>
                    {' '}
                    <span className="text-danger">*</span>
                  </>
                )}
              </label>
            )}
            <select
              className="form-select"
              value={String(getAnswer(data, b.field) ?? '')}
              onChange={(e) => onChange(b.field, e.target.value)}
            >
              {b.placeholder !== undefined && <option value="">{b.placeholder}</option>}
              {b.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        );
      case 'checkboxes': {
        const picked = (getAnswer(data, b.field) as string[] | undefined) || [];
        return b.options.map((o) => (
          <div key={o.value} className="form-check mb-2">
            <input
              type="checkbox"
              className="form-check-input"
              checked={picked.includes(o.value)}
              onChange={(e) =>
                onChange(b.field, e.target.checked ? [...picked, o.value] : picked.filter((v) => v !== o.value))
              }
            />
            <label className="form-check-label">{text(o.label)}</label>
          </div>
        ));
      }
      default:
        return null;
    }
  };

  return <div className="poa-page">{render(def.blocks)}</div>;
};

export default QuestionPage;
