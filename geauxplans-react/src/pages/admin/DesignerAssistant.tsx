import React, { useEffect, useRef, useState } from 'react';
import type { PageDef } from '../../interview/engine';
import { assist, type AssistOperation } from '../../services/interviewDesignerService';

/**
 * The Interview Designer's AI assistant: staff type a change in plain English,
 * Claude proposes edits to the open page, and "Apply" puts them into the working
 * copy as ordinary unsaved changes (Ctrl+Z undoes them). Nothing is saved or
 * made live from here. Backend: services/interviewAssistant.js.
 */

type AnyBlock = any;
type Path = number[];

interface Turn {
  role: 'user' | 'assistant';
  text: string;
  operations?: AssistOperation[];
  status?: 'proposed' | 'applied' | 'discarded';
  pageKey?: string;
}

const kids = (b: AnyBlock): AnyBlock[] | null => (Array.isArray(b?.blocks) ? b.blocks : null);

/** The list a path's last index points into, after checking every step exists. */
function parentList(blocks: AnyBlock[], path: Path): AnyBlock[] {
  let list = blocks;
  for (const i of path.slice(0, -1)) {
    const b = list[i];
    if (!b || !kids(b)) throw new Error(`No box at row ${path.join('.')}`);
    list = kids(b) as AnyBlock[];
  }
  return list;
}

function edit(blocks: AnyBlock[], path: Path, fn: (list: AnyBlock[], i: number) => void): AnyBlock[] {
  const copy = JSON.parse(JSON.stringify(blocks));
  const list = parentList(copy, path);
  fn(list, path[path.length - 1]);
  return copy;
}

/** Apply the assistant's operations in order; returns the new page and the row to select. */
export function applyOperations(page: PageDef, ops: AssistOperation[]): { page: PageDef; focus: Path | null } {
  let next: PageDef = JSON.parse(JSON.stringify(page));
  let focus: Path | null = null;
  for (const op of ops) {
    const p = op.path || [];
    let blocks = next.blocks as AnyBlock[];
    switch (op.action) {
      case 'update':
        blocks = edit(blocks, p, (list, i) => {
          if (!list[i]) throw new Error(`No row ${p.join('.')}`);
          list[i] = op.block;
        });
        focus = p;
        break;
      case 'insert_after':
      case 'insert_before':
        blocks = edit(blocks, p, (list, i) => {
          if (i > list.length || i < 0) throw new Error(`No row ${p.join('.')}`);
          list.splice(op.action === 'insert_after' ? i + 1 : i, 0, op.block);
        });
        focus = [...p.slice(0, -1), op.action === 'insert_after' ? p[p.length - 1] + 1 : p[p.length - 1]];
        break;
      case 'insert_inside': {
        if (!p.length) {
          blocks = [...blocks, op.block];
          focus = [blocks.length - 1];
        } else {
          const copy = JSON.parse(JSON.stringify(blocks));
          const list = parentList(copy, [...p, 0]);
          list.push(op.block);
          blocks = copy;
          focus = [...p, list.length - 1];
        }
        break;
      }
      case 'delete':
        blocks = edit(blocks, p, (list, i) => {
          if (!list[i]) throw new Error(`No row ${p.join('.')}`);
          list.splice(i, 1);
        });
        break;
      case 'set_page':
        if (!op.key || !['title', 'checks', 'answers', 'derived'].includes(op.key)) throw new Error(`Can't set page "${op.key}"`);
        next = { ...next, [op.key]: op.value } as PageDef;
        break;
      default:
        throw new Error(`Unknown change "${(op as AssistOperation).action}"`);
    }
    next = { ...next, blocks: blocks as any };
  }
  return { page: next, focus };
}

const DesignerAssistant: React.FC<{
  pageKey: string;
  page: PageDef | undefined;
  pageName: string;
  selected: Path | null;
  plans: string[];
  onApply: (page: PageDef, focus: Path | null) => void;
}> = ({ pageKey, page, pageName, selected, plans, onApply }) => {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [turns, busy]);

  const send = async () => {
    const message = draft.trim();
    if (!message || !page || busy) return;
    setDraft('');
    setError('');
    const history = turns.map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [...t, { role: 'user', text: message }]);
    setBusy(true);
    try {
      const res = await assist({ message, pageKey, page, selected, plans, history });
      setTurns((t) => [
        ...t,
        { role: 'assistant', text: res.reply, operations: res.operations, status: res.operations.length ? 'proposed' : undefined, pageKey },
      ]);
    } catch (e: any) {
      setError(e.message || 'The assistant could not answer.');
    } finally {
      setBusy(false);
    }
  };

  const apply = (index: number) => {
    const turn = turns[index];
    if (!turn.operations || !page) return;
    if (turn.pageKey !== pageKey) {
      setError(`These changes are for the "${turn.pageKey}" page; open it first.`);
      return;
    }
    try {
      const { page: next, focus } = applyOperations(page, turn.operations);
      onApply(next, focus);
      setTurns((t) => t.map((x, i) => (i === index ? { ...x, status: 'applied' } : x)));
    } catch (e: any) {
      setError(`Couldn't apply: ${e.message}. Ask again, or edit by hand.`);
    }
  };

  if (!open) {
    return (
      <button type="button" className="idz-ai-fab" onClick={() => setOpen(true)} title="AI assistant">
        ✦ Assistant
      </button>
    );
  }

  return (
    <div className="idz-ai">
      <div className="idz-ai-head">
        <strong>✦ Assistant</strong>
        <span className="idz-ai-sub">
          Page: {pageName}
          {selected ? ` · row ${selected.map((n) => n + 1).join('.')} selected` : ''}
        </span>
        <button type="button" className="idz-x text-white" onClick={() => setOpen(false)} title="Close">
          ×
        </button>
      </div>
      <div className="idz-ai-body">
        {turns.length === 0 && (
          <div className="idz-hint">
            Tell me what to change on this page, for example:
            <ul className="mt-1 mb-0 ps-3">
              <li>Add a yes/no question asking if the client has pets, after the last question</li>
              <li>Make the selected question required and shorten its wording</li>
              <li>Only show this box on two-person plans</li>
              <li>Add a dropdown for the client's marital status from the catalog</li>
            </ul>
            Changes show up as unsaved edits you can check in the preview. Ctrl+Z undoes them.
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`idz-ai-turn ${t.role}`}>
            <div className="idz-ai-text">{t.text}</div>
            {t.operations && t.operations.length > 0 && (
              <div className="idz-ai-ops">
                <ul>
                  {t.operations.map((op, j) => (
                    <li key={j}>{op.summary}</li>
                  ))}
                </ul>
                {t.status === 'proposed' && (
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => apply(i)}>
                      Apply
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() => setTurns((x) => x.map((y, k) => (k === i ? { ...y, status: 'discarded' } : y)))}
                    >
                      Discard
                    </button>
                  </div>
                )}
                {t.status === 'applied' && <div className="idz-hint">Applied — not saved yet.</div>}
                {t.status === 'discarded' && <div className="idz-hint">Discarded.</div>}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="idz-hint">Working on it… this can take up to a minute.</div>}
        {error && <div className="idz-warn">{error}</div>}
        <div ref={end} />
      </div>
      <div className="idz-ai-input">
        <textarea
          className="form-control form-control-sm"
          rows={3}
          placeholder="Describe the change…  (Enter to send, Shift+Enter for a new line)"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          disabled={busy}
        />
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || !draft.trim()} onClick={send}>
          Send
        </button>
      </div>
    </div>
  );
};

export default DesignerAssistant;
