import React, { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import '../styles/doc-preview.css';

/**
 * The live, locked document preview beside a Fill Now interview.
 *
 * The visitor's answers go to the server, which drafts one document of their
 * plan with the paid engine and templates and sends it back already disrupted
 * (geauxplans-backend/src/services/docPreview.js): every second page locked,
 * some standard wording replaced with placeholder text. Nothing here can
 * reveal more than the server sent.
 */

/**
 * A run of text. `answer` runs come from the visitor and are never hidden;
 * `blank` runs are hidden wording, sent only as same-length placeholder text.
 */
interface Run {
  text: string;
  answer?: boolean;
  blank?: boolean;
}

type Block =
  | { kind: 'title'; runs: Run[] }
  | { kind: 'heading'; text: string }
  | { kind: 'para'; runs: Run[] }
  | { kind: 'table'; head: string[]; rows: Run[][] };

interface DocPage {
  number: number;
  locked: boolean;
  /** For locked pages, what the page holds in the finished document. */
  lockedTitle?: string;
  blocks: Block[];
}

interface DocPreview {
  doc: string;
  docs: string[];
  pages: DocPage[];
  /** The page holding what the current interview page fills in. */
  focusPage: number;
}

const DOC_LABELS: Record<string, string> = {
  will: 'Will',
  trust: 'Trust',
  fpoa: 'Financial POA',
  hcpoa: 'Healthcare POA',
  hcd: 'Living Will',
};

/** The document each interview page fills in; other pages show the plan's main document. */
const DOC_FOR_PAGE: Record<string, string> = {
  executors: 'will',
  guardians: 'will',
  will_distribution: 'will',
  trust_setup: 'trust',
  trustees: 'trust',
  distribution: 'trust',
  fpoa: 'fpoa',
  hcpoa: 'hcpoa',
  hcd: 'hcd',
};

/** Pause after the last change before redrafting (a draft takes a few seconds). */
const REDRAFT_DELAY_MS = 1200;

const RunView: React.FC<{ run: Run }> = ({ run }) => {
  if (run.blank) {
    // Word-length bars of non-breaking spaces: the hidden wording is never in the DOM to copy,
    // and the normal spaces between bars still let the line wrap.
    const bars = run.text.trim().split(/\s+/).map(w => ' '.repeat(w.length)).join(' ');
    return <span className="wp-blank" aria-label="Wording hidden in preview">{bars}</span>;
  }
  // Keyed on the text so each change replays the ink-in highlight.
  if (run.answer) return <span key={run.text} className="wp-answer">{run.text}</span>;
  return <>{run.text}</>;
};

const renderBlock = (block: Block, key: number) => {
  switch (block.kind) {
    case 'title':
      return <h3 key={key} className="wp-title">{block.runs.map((r, i) => <RunView key={i} run={r} />)}</h3>;
    case 'heading':
      return <h4 key={key} className="wp-heading">{block.text}</h4>;
    case 'para':
      return <p key={key} className="wp-para">{block.runs.map((r, i) => <RunView key={i} run={r} />)}</p>;
    case 'table':
      return (
        <table key={key} className="wp-table">
          <thead><tr>{block.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>
            {block.rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}><RunView run={cell} /></td>)}</tr>
            ))}
          </tbody>
        </table>
      );
  }
};

const PageView: React.FC<{ page: DocPage; total: number }> = ({ page, total }) => (
  <div className={`wp-sheet${page.locked ? ' wp-sheet-locked' : ''}`}>
    <div className="wp-sheet-body">
      {page.locked ? (
        <div className="wp-lock">
          <div className="wp-lock-card">
            <i className="fas fa-lock" aria-hidden="true" />
            <strong>Page {page.number} is locked</strong>
            <span>{page.lockedTitle}</span>
            <em>Included in your finished documents</em>
          </div>
        </div>
      ) : (
        page.blocks.map(renderBlock)
      )}
    </div>
    <div className="wp-stamp" aria-hidden="true">Preview · not valid for signing</div>
    <div className="wp-page-number">Page {page.number} of {total}</div>
  </div>
);

interface DocPreviewPaneProps {
  formType: string;
  formData: unknown;
  /** The interview page being filled in (a key from FORM_TYPES pages). */
  pageKey: string;
}

const DocPreviewPane: React.FC<DocPreviewPaneProps> = ({ formType, formData, pageKey }) => {
  const [preview, setPreview] = useState<DocPreview | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [chosenDoc, setChosenDoc] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [failed, setFailed] = useState(false);
  const draftSeq = useRef(0);
  const lastFocus = useRef('');

  // Moving to another interview page shows the document that page fills in.
  useEffect(() => {
    setChosenDoc(null);
  }, [pageKey]);

  const doc = chosenDoc || DOC_FOR_PAGE[pageKey] || '';
  const body = JSON.stringify({ formType, formData, doc, focus: pageKey });

  useEffect(() => {
    const seq = ++draftSeq.current;
    const timer = setTimeout(async () => {
      setDrafting(true);
      const response = await api.post<DocPreview>('/doc-preview', JSON.parse(body));
      if (seq !== draftSeq.current) return; // a newer draft is on its way
      setDrafting(false);
      if (response.success && response.data) {
        const data = response.data;
        setPreview(data);
        setFailed(false);
        // Jump to the section being filled in only when the page or document changes,
        // so a redraft never pulls the visitor off the page they are reading.
        const focusKey = `${pageKey}|${data.doc}`;
        if (focusKey !== lastFocus.current) {
          lastFocus.current = focusKey;
          setPageNumber(data.focusPage);
        } else {
          setPageNumber(n => Math.min(n, data.pages.length));
        }
      } else {
        setFailed(true);
      }
    }, preview ? REDRAFT_DELAY_MS : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraft on answers, page and document only
  }, [body]);

  const pages = preview?.pages ?? [];
  const page = pages.find(p => p.number === pageNumber) || pages[0];

  return (
    <div className="doc-preview">
      {preview && preview.docs.length > 1 && (
        <div className="dp-tabs" role="tablist" aria-label="Documents">
          {preview.docs.map(d => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={preview.doc === d}
              className={preview.doc === d ? 'active' : ''}
              onClick={() => setChosenDoc(d)}
            >
              {DOC_LABELS[d] || d}
            </button>
          ))}
        </div>
      )}
      {page ? (
        <>
          <div className="wp-pager" aria-label="Document pages">
            <button
              type="button"
              onClick={() => setPageNumber(n => Math.max(n - 1, 1))}
              disabled={page.number <= 1}
              aria-label="Previous page"
            >
              <i className="fas fa-chevron-left" aria-hidden="true" />
            </button>
            <span className="wp-pager-label">
              {page.locked && <i className="fas fa-lock" aria-hidden="true" />} Page {page.number} of {pages.length}
            </span>
            <button
              type="button"
              onClick={() => setPageNumber(n => Math.min(n + 1, pages.length))}
              disabled={page.number >= pages.length}
              aria-label="Next page"
            >
              <i className="fas fa-chevron-right" aria-hidden="true" />
            </button>
            {drafting && <em className="wp-drafting-note">Updating&hellip;</em>}
          </div>
          <PageView page={page} total={pages.length} />
        </>
      ) : (
        <div className="wp-sheet wp-sheet-pending">
          <div className="wp-pending">
            {failed ? (
              <span>We couldn&rsquo;t draft your preview. Change an answer to try again.</span>
            ) : (
              <><i className="fas fa-spinner fa-spin" aria-hidden="true" /> <span>Drafting your documents&hellip;</span></>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default DocPreviewPane;
