import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  ChatMessage,
  CheckReport,
  CompareRow,
  DocBlock,
  EditorView,
  InterviewField,
  LawEdit,
  ParagraphBlock,
  Run,
  TemplateApiError,
  addLaw,
  approveEdits,
  clearChat,
  compareVersions,
  decideEdit,
  downloadInterviewMap,
  downloadRedline,
  editorView,
  lawMe,
  promptEdit,
  removeLaw,
  runLawCheck,
  sendChat,
  setLawUrl,
} from '../../services/docTemplateService';
import { diffWords } from './editorDiff';
import '../../styles/template-editor.css';

/**
 * Full-screen template editor (staff only) — /admin/template-editor/:name.
 *
 * Left: the live template drawn like the Word page, with every proposed change on it:
 *   red    — raised by the daily Louisiana law check
 *   yellow — asked for by a person (chat, or a prompt on one change)
 * Old words struck through, new words highlighted. A "Compare versions" tab diffs any two versions.
 * Right: the AI chat (whole document, or the selected paragraph) and the list of changes to accept
 * or reject. An @theuslawoffices.com approver makes the accepted changes live, through the template
 * manager's own check → release path; anyone can download them as a Word redline.
 *
 * Backend: services/lawWatch.js, services/docxModel.js.
 */

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

const FIELD = /\{\[[\s\S]*?\]\}/g;

/** A paragraph's runs, split further so merge fields ({[...]}) can show as chips. */
function segments(block: ParagraphBlock): { run: Run; text: string; field: boolean }[] {
  const ranges: [number, number][] = [];
  let m: RegExpExecArray | null;
  FIELD.lastIndex = 0;
  while ((m = FIELD.exec(block.text))) ranges.push([m.index, m.index + m[0].length]);
  const inField = (pos: number) => ranges.some(([s, e]) => pos >= s && pos < e);
  const out: { run: Run; text: string; field: boolean }[] = [];
  let pos = 0;
  for (const run of block.runs) {
    let start = 0;
    for (let k = 1; k <= run.text.length; k++) {
      const boundary = k === run.text.length || inField(pos + k) !== inField(pos + k - 1);
      if (boundary) {
        out.push({ run, text: run.text.slice(start, k), field: inField(pos + start) });
        start = k;
      }
    }
    pos += run.text.length;
  }
  return out;
}

function runStyle(run: Run): React.CSSProperties {
  return {
    fontWeight: run.b ? 700 : undefined,
    fontStyle: run.i ? 'italic' : undefined,
    textDecoration: [run.u ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    textTransform: run.caps ? 'uppercase' : undefined,
    fontVariant: run.smallCaps ? 'small-caps' : undefined,
    fontSize: run.size && run.size !== 12 ? `${Math.max(8, Math.min(run.size, 28)) / 12}em` : undefined,
  };
}

function paragraphStyle(block: ParagraphBlock): React.CSSProperties {
  return {
    textAlign: block.align === 'both' || block.align === 'distribute' ? 'justify' : block.align === 'center' ? 'center' : block.align === 'right' || block.align === 'end' ? 'right' : undefined,
    paddingLeft: block.indent ? `${Math.min(block.indent, 300)}px` : undefined,
    textIndent: block.firstLine ? `${Math.max(-200, Math.min(block.firstLine, 200))}px` : undefined,
  };
}

/** What the editor shows in place of the engine's logic ({[...]} fields): never the logic itself. */
const HIDDEN_LABEL = '[Algorithm Hidden]';

const HiddenChip: React.FC = () => <span className="te-field">{HIDDEN_LABEL}</span>;

/**
 * A string's visible text and its hidden logic, in order. Also hides a field cut in two — a diff
 * piece or a shortened card that holds only "{[if A" or "B]}" — so no fragment of logic shows.
 * Back-to-back fields become one chip.
 */
function maskParts(text: string): (string | null)[] {
  const out: (string | null)[] = [];
  const hide = () => {
    if (out[out.length - 1] !== null) out.push(null);
  };
  let rest = text;
  while (rest) {
    const open = rest.indexOf('{[');
    const close = rest.indexOf(']}');
    if (close >= 0 && (open < 0 || close < open)) {
      hide(); // the tail of a field that started before this string
      rest = rest.slice(close + 2);
    } else if (open >= 0) {
      if (open > 0) out.push(rest.slice(0, open));
      const end = rest.indexOf(']}', open + 2);
      hide();
      rest = end < 0 ? '' : rest.slice(end + 2);
    } else {
      out.push(rest);
      rest = '';
    }
  }
  return out;
}

/** Plain text with every piece of logic shown as "[Algorithm Hidden]". */
const Masked: React.FC<{ text: string }> = ({ text }) => (
  <>{maskParts(text).map((p, k) => (p === null ? <HiddenChip key={k} /> : <React.Fragment key={k}>{p}</React.Fragment>))}</>
);

/** For places that only take a string (a shortened card, a tooltip). */
const maskText = (text: string) => maskParts(text).map((p) => (p === null ? HIDDEN_LABEL : p)).join('');

const ParagraphText: React.FC<{ block: ParagraphBlock }> = ({ block }) => {
  // A field can span several Word runs: one chip for the field (and for fields back to back).
  let lastHidden = false;
  return (
    <>
      {block.marker && <span className="te-marker">{block.marker} </span>}
      {segments(block).map((s, k) => {
        if (s.field) {
          if (lastHidden) return null;
          lastHidden = true;
          return <HiddenChip key={k} />;
        }
        lastHidden = false;
        return <span key={k} style={runStyle(s.run)} className={s.run.ref ? 'te-ref' : undefined}>{s.text}</span>;
      })}
    </>
  );
};

const Diff: React.FC<{ before: string; after: string }> = ({ before, after }) => (
  <>
    {diffWords(before, after).map((p, k) =>
      p.kind === 'same' ? <Masked key={k} text={p.text} /> : p.kind === 'del' ? <del key={k}><Masked text={p.text} /></del> : <ins key={k}><Masked text={p.text} /></ins>
    )}
  </>
);

const tone = (e: LawEdit) => (e.origin === 'ai' ? 'te-ai' : 'te-human');

// ─── Document ─────────────────────────────────────────────────────────────────

interface DocProps {
  blocks: DocBlock[];
  edits: Map<number, LawEdit[]>;
  selected: number | null;
  onlyChanges: boolean;
  onSelect: (index: number | null) => void;
  focusEdit: string | null;
}

const Paragraph = React.memo(function Paragraph({
  block,
  edits,
  selected,
  onSelect,
  focusEdit,
}: { block: ParagraphBlock } & Omit<DocProps, 'blocks' | 'onlyChanges'>) {
  const mine = edits.get(block.index) || [];
  const replace = mine.find((e) => e.kind === 'replace');
  const del = mine.find((e) => e.kind === 'delete');
  const inserts = mine.filter((e) => e.kind === 'insert_after');
  const main = del || replace;
  const Tag = (block.level !== null ? `h${Math.min(block.level + 1, 6)}` : 'p') as 'p';
  const cls = [
    'te-para',
    block.level !== null ? `te-h te-h${block.level + 1}` : '',
    block.toc ? 'te-toc' : '',
    main ? `te-changed ${tone(main)} te-${main.status}` : '',
    selected === block.index ? 'te-selected' : '',
    main && focusEdit === main.id ? 'te-focus' : '',
    block.locked ? 'te-locked' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <Tag
        id={`te-p-${block.index}`}
        className={cls}
        style={paragraphStyle(block)}
        onClick={() => onSelect(selected === block.index ? null : block.index)}
        title={block.locked ? 'Has a text box or picture: change it in Word' : undefined}
      >
        {del ? (
          <del><Masked text={block.text} /></del>
        ) : replace ? (
          <>
            {block.marker && <span className="te-marker">{block.marker} </span>}
            <Diff before={block.text} after={replace.proposed_text} />
          </>
        ) : block.text ? (
          <ParagraphText block={block} />
        ) : (
          ' '
        )}
        {main && <span className={`te-pin ${tone(main)}`}>{main.status === 'accepted' ? '✓' : main.status === 'rejected' ? '✕' : '●'}</span>}
      </Tag>
      {inserts.map((e) =>
        e.proposed_text
          .split(/\n{2,}/)
          .filter((t) => t.trim())
          .map((t, k) => (
            <p
              key={`${e.id}-${k}`}
              id={k === 0 ? `te-e-${e.id}` : undefined}
              className={`te-para te-inserted ${tone(e)} te-${e.status} ${focusEdit === e.id ? 'te-focus' : ''}`}
              style={paragraphStyle(block)}
            >
              <ins><Masked text={t} /></ins>
            </p>
          ))
      )}
    </>
  );
});

const Document = React.memo(function Document({ blocks, edits, selected, onlyChanges, onSelect, focusEdit }: DocProps) {
  const shows = (b: ParagraphBlock) => !onlyChanges || edits.has(b.index) || selected === b.index;
  // Each paragraph only sees selection and focus when they are its own, so a click redraws two paragraphs, not all.
  const own = (index: number) => ({
    edits,
    onSelect,
    selected: selected === index ? selected : null,
    focusEdit: focusEdit && edits.get(index)?.some((e) => e.id === focusEdit) ? focusEdit : null,
  });
  const items: React.ReactNode[] = [];
  let hidden = 0;
  const flushHidden = (key: string) => {
    if (hidden) items.push(<div key={key} className="te-gap">{hidden} paragraph{hidden > 1 ? 's' : ''} without changes</div>);
    hidden = 0;
  };
  blocks.forEach((b, k) => {
    if (b.type === 'p') {
      if (!shows(b)) {
        if (b.text.trim()) hidden++;
        return;
      }
      flushHidden(`g${k}`);
      items.push(<Paragraph key={b.index} block={b} {...own(b.index)} />);
      return;
    }
    const cells = b.rows.flat(2);
    if (onlyChanges && !cells.some(shows)) {
      hidden += cells.filter((p) => p.text.trim()).length;
      return;
    }
    flushHidden(`g${k}`);
    items.push(
      <table key={`t${k}`} className="te-table">
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c}>
                  {cell.map((p) => (
                    <Paragraph key={p.index} block={p} {...own(p.index)} />
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  });
  flushHidden('gend');
  return <div className="te-page">{items}</div>;
});

/** The chat box. Its typing stays here, so a keystroke never redraws the document. */
const Compose: React.FC<{ selected: number | null; selectedText: string; related?: string[]; busy: boolean; onClearSelection: () => void; onSend: (text: string) => Promise<boolean> }> = ({
  selected,
  selectedText,
  related,
  busy,
  onClearSelection,
  onSend,
}) => {
  const [message, setMessage] = useState('');
  const send = async () => {
    const text = message.trim();
    if (!text || busy) return;
    if (await onSend(text)) setMessage('');
  };
  return (
    <form className="te-compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {selected !== null && (
        <div className="te-context">
          About ¶{selected}: <em>{maskText(selectedText).slice(0, 80)}{maskText(selectedText).length > 80 ? '…' : ''}</em>
          <button type="button" className="te-link" onClick={onClearSelection}>Whole document</button>
          {related && related.length > 0 && (
            <div className="te-muted" title="Laws in the law library this paragraph's words are linked to; the AI reads them with your request.">
              Related law: {related.join(', ')}
            </div>
          )}
        </div>
      )}
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        placeholder={selected !== null ? 'Ask about this paragraph…' : 'Ask for a change…'}
        rows={2}
        maxLength={4000}
      />
      <button className="te-btn te-btn-solid" disabled={!message.trim() || busy}>{busy ? '…' : 'Send'}</button>
    </form>
  );
};

// ─── Compare ──────────────────────────────────────────────────────────────────

const Compare: React.FC<{ view: EditorView }> = ({ view }) => {
  const options = useMemo(
    () => [
      { value: 'built-in', label: 'Built-in (original)' },
      ...view.versions.map((v) => ({ value: String(v.version), label: `Version ${v.version}${v.status === 'released' ? ' (live)' : v.status === 'draft' ? ' (draft)' : ''}` })),
    ],
    [view.versions]
  );
  const [a, setA] = useState('built-in');
  const [b, setB] = useState('live');
  const [rows, setRows] = useState<CompareRow[] | null>(null);
  const [error, setError] = useState('');
  const [hideSame, setHideSame] = useState(true);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError('');
    compareVersions(view.name, a, b)
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [view.name, a, b]);

  const changed = rows ? rows.filter((r) => r.kind !== 'same').length : 0;
  const shown: React.ReactNode[] = [];
  let same = 0;
  (rows || []).forEach((r, k) => {
    if (r.kind === 'same' && hideSame) {
      same++;
      return;
    }
    if (same) shown.push(<div key={`s${k}`} className="te-gap">{same} unchanged paragraph{same > 1 ? 's' : ''}</div>);
    same = 0;
    shown.push(
      <p key={k} className={`te-para te-cmp te-cmp-${r.kind}`}>
        {r.kind === 'same' && <Masked text={r.a || ''} />}
        {r.kind === 'removed' && <del><Masked text={r.a || ''} /></del>}
        {r.kind === 'added' && <ins><Masked text={r.b || ''} /></ins>}
        {r.kind === 'changed' && r.diff!.map((p, i) => (p.kind === 'same' ? <Masked key={i} text={p.text} /> : p.kind === 'del' ? <del key={i}><Masked text={p.text} /></del> : <ins key={i}><Masked text={p.text} /></ins>))}
      </p>
    );
  });
  if (same) shown.push(<div key="send" className="te-gap">{same} unchanged paragraph{same > 1 ? 's' : ''}</div>);

  return (
    <div>
      <div className="te-compare-bar">
        <select value={a} onChange={(e) => setA(e.target.value)} aria-label="Compare from">
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          <option value="live">Live</option>
        </select>
        <span>→</span>
        <select value={b} onChange={(e) => setB(e.target.value)} aria-label="Compare to">
          <option value="live">Live</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <label className="te-check">
          <input type="checkbox" checked={hideSame} onChange={(e) => setHideSame(e.target.checked)} /> Hide unchanged
        </label>
        {rows && <span className="te-muted">{changed} paragraph{changed === 1 ? '' : 's'} differ</span>}
      </div>
      {error && <p className="te-error">{error}</p>}
      {!rows && !error && <p className="te-muted">Comparing…</p>}
      {rows && <div className="te-page">{shown.length ? shown : <p className="te-muted">These two versions have the same text.</p>}</div>}
    </div>
  );
};

// ─── Laws ─────────────────────────────────────────────────────────────────────

const Laws: React.FC<{ view: EditorView; canApprove: boolean; onChanged: () => void; onClose: () => void }> = ({ view, canApprove, onChanged, onClose }) => {
  const [citation, setCitation] = useState('');
  const [urlFor, setUrlFor] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="te-modal" role="dialog" aria-label="Laws this template is checked against" onClick={onClose}>
      <div className="te-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="te-modal-head">
          <h3>Laws checked for this template</h3>
          <button className="te-icon" onClick={onClose} aria-label="Close">×</button>
        </div>
        <p className="te-muted">
          The daily check fetches each law from legis.la.gov. When one changes, the AI reviews this template against it.
          {!canApprove && ' Only @theuslawoffices.com accounts can change this list.'}
        </p>
        {view.citations.length === 0 && <p className="te-muted">No laws yet.</p>}
        <ul className="te-laws">
          {view.citations.map((c) => (
            <li key={c.citation}>
              <div className="te-law-row">
                <strong>{c.citation}</strong>
                <span className={`te-law-status te-law-${c.status}`}>
                  {c.status === 'ok' ? `checked ${when(c.fetched_at)}` : c.status === 'pending' ? 'not fetched yet' : c.error || c.status}
                </span>
                {c.changed_at && <span className="te-tag te-tag-ai">changed {when(c.changed_at)}</span>}
                {c.url && <a href={c.url} target="_blank" rel="noreferrer">page</a>}
                {canApprove && (
                  <>
                    <button className="te-link" disabled={busy} onClick={() => { setUrlFor(urlFor === c.citation ? null : c.citation); setUrl(c.url || ''); }}>
                      {c.url ? 'Change page' : 'Set page'}
                    </button>
                    <button className="te-link te-danger" disabled={busy} onClick={() => run(() => removeLaw(view.name, c.citation))}>Remove</button>
                  </>
                )}
              </div>
              {urlFor === c.citation && (
                <form className="te-inline-form" onSubmit={(e) => { e.preventDefault(); run(() => setLawUrl(c.citation, url.trim())).then(() => setUrlFor(null)); }}>
                  <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://legis.la.gov/legis/Law.aspx?d=…" />
                  <button className="te-btn" disabled={busy || !url.trim()}>Save and fetch</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {canApprove && (
          <form className="te-inline-form" onSubmit={(e) => { e.preventDefault(); run(() => addLaw(view.name, citation)).then(() => setCitation('')); }}>
            <input value={citation} onChange={(e) => setCitation(e.target.value)} placeholder='e.g. "C.C. art. 1577" or "R.S. 40:1151.2"' />
            <button className="te-btn" disabled={busy || !citation.trim()}>{busy ? 'Adding…' : 'Add law'}</button>
          </form>
        )}
        {error && <p className="te-error">{error}</p>}
      </div>
    </div>
  );
};

// ─── Interview ────────────────────────────────────────────────────────────────

const GROUPS: { status: InterviewField['status'][]; title: string; note: string }[] = [
  { status: ['missing', 'unknown'], title: 'No question fills it', note: 'Prints blank wherever this part of the document is used. Often fine: many sit in sections GeauxPlans plans never print.' },
  { status: ['interview'], title: 'Filled by the interview', note: 'The client’s answer to these questions.' },
  { status: ['rule'], title: 'Worked out by a rule', note: 'The catalog builds these from other answers (names, pronouns, lists).' },
];

const Interview: React.FC<{ view: EditorView; onClose: () => void }> = ({ view, onClose }) => {
  const [find, setFind] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const q = find.trim().toLowerCase();
  const shown = view.interview.filter(
    (f) => !q || f.name.toLowerCase().includes(q) || f.label.toLowerCase().includes(q) || f.questions.some((x) => x.label.toLowerCase().includes(q))
  );
  return (
    <div className="te-modal" role="dialog" aria-label="Interview questions behind this template" onClick={onClose}>
      <div className="te-modal-card te-modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="te-modal-head">
          <h3>Interview link</h3>
          <button className="te-icon" onClick={onClose} aria-label="Close">×</button>
        </div>
        <p className="te-muted">
          Every field this template uses, and the interview question that fills it
          {view.plans.length ? ` in ${view.plans.join(', ')}` : ''}. A new field that no question fills can&rsquo;t go live, and an AI change
          that needs one waits until the interview asks for it.
        </p>
        <div className="te-inline-form">
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a field or question…" />
          <button
            className="te-btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await downloadInterviewMap();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Preparing…' : 'Download full map (all templates)'}
          </button>
        </div>
        {error && <p className="te-error">{error}</p>}
        {GROUPS.map((g) => {
          const rows = shown.filter((f) => g.status.includes(f.status));
          if (!rows.length) return null;
          return (
            <details key={g.title} className="te-iv-group" open={g.status[0] !== 'rule'}>
              <summary>
                <strong>{g.title}</strong> <span className="te-muted">({rows.length})</span>
              </summary>
              <p className="te-muted">{g.note}</p>
              <ul className="te-iv">
                {rows.map((f) => (
                  <li key={f.name} className={`te-iv-${f.status}`}>
                    <code>{f.name}</code>
                    {f.status === 'interview' ? (
                      <span>{f.questions.slice(0, 3).map((x) => x.label).join(' · ')}{f.questions.length > 3 ? ` · +${f.questions.length - 3} more` : ''}</span>
                    ) : f.status === 'unknown' ? (
                      <span className="te-muted">Not a name the catalog knows</span>
                    ) : (
                      <span className="te-muted">{f.label || (f.status === 'rule' ? '' : 'Catalog question GeauxPlans doesn’t ask')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>
    </div>
  );
};

// ─── Right panel ──────────────────────────────────────────────────────────────

const ChangeCard: React.FC<{
  edit: LawEdit;
  blockText: string;
  focused: boolean;
  busy: boolean;
  onFocus: () => void;
  onDecide: (d: 'accepted' | 'rejected' | 'open') => void;
  onPrompt: (text: string) => Promise<void>;
}> = ({ edit, blockText, focused, busy, onFocus, onDecide, onPrompt }) => {
  const [ask, setAsk] = useState('');
  const label = edit.kind === 'replace' ? 'Reword' : edit.kind === 'insert_after' ? 'Add after' : 'Delete';
  return (
    <li className={`te-card ${tone(edit)} te-${edit.status} ${focused ? 'te-focus' : ''}`} onClick={onFocus}>
      <div className="te-card-head">
        <span className={`te-tag ${edit.origin === 'ai' ? 'te-tag-ai' : 'te-tag-human'}`}>
          {edit.origin === 'ai' ? 'Law check' : edit.raised_by_ai ? 'Law check, reworded' : 'Prompt'}
        </span>
        <span className="te-tag">{label} ¶{edit.paragraph_index}</span>
        {edit.attorney_review && <span className="te-tag te-tag-review">Attorney review</span>}
        {!!edit.needs_question?.length && <span className="te-tag te-tag-review">Needs interview question</span>}
        {edit.citations.map((c) => <span key={c} className="te-tag te-tag-law">{c}</span>)}
        {edit.status !== 'open' && <span className={`te-tag te-tag-${edit.status}`}>{edit.status === 'accepted' ? 'Accepted' : 'Rejected'}</span>}
      </div>
      <p className="te-card-text"><Masked text={(edit.kind === 'delete' ? blockText : edit.proposed_text).slice(0, 220)} />{(edit.kind === 'delete' ? blockText : edit.proposed_text).length > 220 ? '…' : ''}</p>
      {edit.reason && <p className="te-card-why">{edit.reason}</p>}
      {!!edit.needs_question?.length && (
        <p className="te-card-why te-card-block">
          Uses {edit.needs_question.join(', ')}, which no interview question fills yet, so it would print blank. It can&rsquo;t be
          accepted until the interview asks for it; ask the AI to reword it without that, or reject it.
        </p>
      )}
      {focused && (
        <div onClick={(e) => e.stopPropagation()}>
          {edit.history.length > 1 && (
            <details className="te-history">
              <summary>Conversation ({edit.history.length})</summary>
              <ul>
                {edit.history.map((h, k) => (
                  <li key={k}><strong>{h.role === 'user' ? h.by : h.by || 'AI'}:</strong> <Masked text={h.text} /></li>
                ))}
              </ul>
            </details>
          )}
          {edit.kind !== 'delete' && (
            <form className="te-inline-form" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) onPrompt(ask.trim()).then(() => setAsk('')); }}>
              <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask the AI to reword this…" />
              <button className="te-btn" disabled={busy || !ask.trim()}>Ask</button>
            </form>
          )}
        </div>
      )}
      <div className="te-card-actions" onClick={(e) => e.stopPropagation()}>
        {edit.status !== 'accepted' && (
          <button className="te-btn te-btn-solid" disabled={busy || !!edit.needs_question?.length} onClick={() => onDecide('accepted')}>Accept</button>
        )}
        {edit.status !== 'rejected' && <button className="te-btn" disabled={busy} onClick={() => onDecide('rejected')}>Reject</button>}
        {edit.status !== 'open' && <button className="te-link" disabled={busy} onClick={() => onDecide('open')}>Undo</button>}
      </div>
    </li>
  );
};

// ─── Page ─────────────────────────────────────────────────────────────────────

const TemplateEditor: React.FC = () => {
  const { name = '' } = useParams();
  const { user, isLoading } = useAuth();
  const [view, setView] = useState<EditorView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [report, setReport] = useState<CheckReport | null>(null);
  const [canApprove, setCanApprove] = useState(false);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<'doc' | 'compare'>('doc');
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [focusEdit, setFocusEdit] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'ai' | 'human' | 'accepted'>('all');
  const [showLaws, setShowLaws] = useState(false);
  const [showInterview, setShowInterview] = useState(false);
  const [redlineMenu, setRedlineMenu] = useState(false);
  const chatEnd = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setView(await editorView(name));
      setState('ready');
    } catch (e) {
      if (e instanceof TemplateApiError && e.status === 404) setState('hidden');
      else {
        setError((e as Error).message);
        setState('error');
      }
    }
  }, [name]);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      setState('hidden');
      return;
    }
    load();
    lawMe().then((me) => setCanApprove(me.canApprove)).catch(() => setCanApprove(false));
  }, [isLoading, user, load]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: 'end' });
  }, [view?.chat.length]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (e instanceof TemplateApiError && e.report) setReport(e.report);
      else setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const editsByParagraph = useMemo(() => {
    const map = new Map<number, LawEdit[]>();
    for (const e of view?.edits || []) {
      if (!map.has(e.paragraph_index)) map.set(e.paragraph_index, []);
      map.get(e.paragraph_index)!.push(e);
    }
    return map;
  }, [view]);

  const textOf = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of view?.blocks || []) {
      if (b.type === 'p') map.set(b.index, b.text);
      else b.rows.flat(2).forEach((p) => map.set(p.index, p.text));
    }
    return map;
  }, [view]);

  const counts = useMemo(() => {
    const e = view?.edits || [];
    return {
      ai: e.filter((x) => x.origin === 'ai' && x.status === 'open').length,
      human: e.filter((x) => x.origin === 'human' && x.status === 'open').length,
      accepted: e.filter((x) => x.status === 'accepted').length,
      all: e.length,
    };
  }, [view]);

  const blankCount = (view?.interview || []).filter((f) => f.status === 'missing' || f.status === 'unknown').length;

  const listed = (view?.edits || []).filter((e) =>
    filter === 'all' ? true : filter === 'accepted' ? e.status === 'accepted' : e.origin === filter && e.status === 'open'
  );

  const goTo = (edit: LawEdit) => {
    setFocusEdit(edit.id);
    setTab('doc');
    const el = document.getElementById(edit.kind === 'insert_after' ? `te-e-${edit.id}` : `te-p-${edit.paragraph_index}`) || document.getElementById(`te-p-${edit.paragraph_index}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const send = async (text: string) => {
    let sent = false;
    await run('chat', async () => {
      const res = await sendChat(name, text, selected);
      sent = true;
      await load();
      if (res.edits[0]) setTimeout(() => goTo(res.edits[0]), 50);
    });
    return sent;
  };

  if (state === 'hidden') {
    return (
      <main className="te-missing">
        <h1>We couldn&rsquo;t find that page</h1>
        <Link to="/">Go to the homepage</Link>
      </main>
    );
  }
  if (state === 'loading' || !view) {
    return <main className="te-missing">{state === 'error' ? <p className="te-error">{error}</p> : <p className="te-muted">Opening the template…</p>}</main>;
  }

  const selectedText = selected !== null ? textOf.get(selected) || '' : '';

  return (
    <main className="te">
      <header className="te-bar">
        <Link to="/admin/templates" className="te-back">← Templates</Link>
        <div className="te-title">
          <strong>{view.title}</strong>
          <span className="te-muted">
            {view.name}.docx · {view.live ? `version ${view.live.version} live` : 'built-in file live'}
          </span>
        </div>
        <div className="te-legend">
          <span><i className="te-swatch te-swatch-ai" /> Law check</span>
          <span><i className="te-swatch te-swatch-human" /> Your prompts</span>
        </div>
        <div className="te-actions">
          <button className="te-btn" onClick={() => setShowInterview(true)} title="Which interview question fills each field">
            Interview{blankCount ? ` (${blankCount} blank)` : ''}
          </button>
          <button className="te-btn" onClick={() => setShowLaws(true)}>
            Laws ({view.citations.length}){view.citations.some((c) => c.status !== 'ok' && c.status !== 'pending') ? ' ⚠' : ''}
          </button>
          {canApprove && (
            <button className="te-btn" disabled={!!busy} onClick={() => run('check', async () => {
              const s = await runLawCheck(view.name);
              setNotice(`Law check: ${s.laws.ok} law(s) fetched, ${s.laws.changed} changed, ${s.findings} change(s) proposed${s.laws.failed.length ? ` · could not fetch ${s.laws.failed.join('; ')}` : ''}${s.reviewed.length === 0 && !s.laws.failed.length ? ' · nothing new since the last review' : ''}.`);
              await load();
            })}>
              {busy === 'check' ? 'Checking the law…' : 'Run law check'}
            </button>
          )}
          <div className="te-menu">
            <button className="te-btn" disabled={!counts.all || !!busy} onClick={() => setRedlineMenu(!redlineMenu)}>Download redline ▾</button>
            {redlineMenu && (
              <div className="te-menu-list" onMouseLeave={() => setRedlineMenu(false)}>
                <button onClick={() => { setRedlineMenu(false); run('redline', () => downloadRedline(view.name, 'pending')); }}>All proposed changes</button>
                <button disabled={!counts.accepted} onClick={() => { setRedlineMenu(false); run('redline', () => downloadRedline(view.name, 'accepted')); }}>Accepted changes only</button>
              </div>
            )}
          </div>
          <button
            className="te-btn te-btn-solid"
            disabled={!canApprove || !counts.accepted || !!busy}
            title={canApprove ? '' : 'Only @theuslawoffices.com accounts can approve'}
            onClick={() => run('approve', async () => {
              setReport(null);
              const r = await approveEdits(view.name);
              setNotice(`Version ${r.version} is live.`);
              if (r.report && r.report.warnings.length) setReport(r.report);
              await load();
            })}
          >
            {busy === 'approve' ? 'Approving…' : `Approve ${counts.accepted} & make live`}
          </button>
        </div>
      </header>

      {(notice || error || report) && (
        <div className="te-notices">
          {notice && <p className="te-notice">{notice} <button className="te-link" onClick={() => setNotice('')}>Dismiss</button></p>}
          {error && <p className="te-error">{error} <button className="te-link" onClick={() => setError('')}>Dismiss</button></p>}
          {report && (
            <div className={`te-report ${report.ok ? '' : 'te-report-bad'}`}>
              <strong>{report.ok ? 'Live, but look at this:' : 'Not made live — this would break documents:'}</strong>
              <ul>
                {report.problems.map((x) => <li key={x}>{x}</li>)}
                {report.warnings.map((x) => <li key={x}>{x}</li>)}
              </ul>
              <button className="te-link" onClick={() => setReport(null)}>Dismiss</button>
            </div>
          )}
        </div>
      )}

      <div className="te-body">
        <section className="te-left">
          <div className="te-tabs">
            <button className={tab === 'doc' ? 'active' : ''} onClick={() => setTab('doc')}>Document</button>
            <button className={tab === 'compare' ? 'active' : ''} onClick={() => setTab('compare')}>Compare versions</button>
            {tab === 'doc' && (
              <label className="te-check">
                <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Only paragraphs with changes
              </label>
            )}
            {view.review && (
              <span className="te-muted te-review">
                Last law review {when(view.review.reviewed_at)}{view.review.error ? ` · ${view.review.error}` : ''}
              </span>
            )}
            {view.lawCoverage && !view.lawCoverage.complete && (
              <details className="te-coverage">
                <summary>⚠ Incomplete law behind this review</summary>
                {view.lawCoverage.unresolved.length > 0 && (
                  <div>
                    <strong>Unresolved — attorney review:</strong>
                    <ul>
                      {view.lawCoverage.unresolved.map((m, i) => (
                        <li key={i}>
                          ¶{m.paragraph}: {m.claim} (needs {m.citation})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {view.lawCoverage.waiting.length > 0 && (
                  <div>
                    <strong>Waiting for law the AI asked for</strong> (the review runs again once it arrives):
                    <ul>
                      {view.lawCoverage.waiting.map((m, i) => (
                        <li key={i}>
                          {m.citation} — for ¶{m.paragraph}: {m.claim}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {view.lawCoverage.refsMissing.length > 0 && (
                  <div>
                    <strong>Referred to by this template's laws, not in the library yet:</strong> {view.lawCoverage.refsMissing.join(', ')}
                  </div>
                )}
              </details>
            )}
          </div>
          <div className="te-scroll">
            {tab === 'doc' ? (
              <Document blocks={view.blocks} edits={editsByParagraph} selected={selected} onlyChanges={onlyChanges} onSelect={setSelected} focusEdit={focusEdit} />
            ) : (
              <Compare view={view} />
            )}
          </div>
        </section>

        <aside className="te-right">
          <section className="te-chat">
            <div className="te-panel-head">
              <h3>AI assistant</h3>
              {view.chat.length > 0 && (
                <button className="te-link" disabled={!!busy} onClick={() => run('clear', async () => { await clearChat(view.name); await load(); })}>Clear</button>
              )}
            </div>
            <div className="te-messages">
              {view.chat.length === 0 && (
                <p className="te-muted te-hint">
                  Ask for changes to the whole document (&ldquo;add a no-contest clause after Article Five&rdquo;), or click a
                  paragraph first to ask about just that one. Changes you ask for show in yellow; nothing goes live until it&rsquo;s
                  accepted and approved.
                </p>
              )}
              {view.chat.map((m: ChatMessage, k) => (
                <div key={k} className={`te-msg te-msg-${m.role}`}>
                  <div className="te-msg-by">{m.role === 'user' ? m.by : 'AI'} · {when(m.at)}</div>
                  <div className="te-msg-text"><Masked text={m.text} /></div>
                  {m.editIds && m.editIds.length > 0 && (
                    <div className="te-msg-edits">
                      {m.editIds.map((id) => {
                        const e = view.edits.find((x) => x.id === id);
                        return e ? <button key={id} className="te-link" onClick={() => goTo(e)}>¶{e.paragraph_index}</button> : null;
                      })}
                    </div>
                  )}
                </div>
              ))}
              {busy === 'chat' && <div className="te-msg te-msg-assistant"><div className="te-msg-text te-muted">Drafting…</div></div>}
              <div ref={chatEnd} />
            </div>
            <Compose
              selected={selected}
              selectedText={selectedText}
              related={selected !== null ? view.lawLinks?.[selected] : undefined}
              busy={busy === 'chat'}
              onClearSelection={() => setSelected(null)}
              onSend={send}
            />
          </section>

          <section className="te-changes">
            <div className="te-panel-head">
              <h3>Changes</h3>
              <div className="te-filters">
                {([['all', `All ${counts.all}`], ['ai', `Law ${counts.ai}`], ['human', `Prompted ${counts.human}`], ['accepted', `Accepted ${counts.accepted}`]] as const).map(([k, label]) => (
                  <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{label}</button>
                ))}
              </div>
            </div>
            <ul className="te-cards">
              {listed.length === 0 && <li className="te-muted te-hint">No changes here.</li>}
              {listed.map((e) => (
                <ChangeCard
                  key={e.id}
                  edit={e}
                  blockText={textOf.get(e.paragraph_index) || ''}
                  focused={focusEdit === e.id}
                  busy={!!busy}
                  onFocus={() => goTo(e)}
                  onDecide={(d) => run(`decide-${e.id}`, async () => { await decideEdit(e.id, d); await load(); })}
                  onPrompt={(text) => run(`prompt-${e.id}`, async () => { await promptEdit(e.id, text); await load(); })}
                />
              ))}
            </ul>
          </section>
        </aside>
      </div>

      {showInterview && <Interview view={view} onClose={() => setShowInterview(false)} />}
      {showLaws && <Laws view={view} canApprove={canApprove} onChanged={load} onClose={() => setShowLaws(false)} />}
    </main>
  );
};

export default TemplateEditor;
