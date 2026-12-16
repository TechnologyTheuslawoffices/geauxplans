/**
 * Word template manager (staff only) — backend routes/docTemplates.js.
 *
 * Uploads and downloads are Word files, not JSON, so these calls use fetch directly
 * instead of the JSON helper in api.ts.
 */

import { supabase } from '../lib/supabase';

const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';
const BASE = `${API_BASE_URL}/doc-templates`;

export interface CheckReport {
  ok: boolean;
  problems: string[];
  warnings: string[];
  fieldCount: number;
}

export interface TemplateSummary {
  name: string;
  title: string;
  catalog: string | null;
  plans: string[];
  builtInBytes: number;
  live: { version: number; releasedAt: string; releasedBy: string | null } | null;
  versionCount: number;
  drafts: number;
  /** Checked against Louisiana law by the daily AI drafter. */
  lawWatched: boolean;
  /** Edits waiting: open AI (red), open human (yellow), accepted. */
  lawEdits: { ai: number; human: number; accepted: number } | null;
}

export interface TemplateVersion {
  template_name: string;
  version: number;
  status: 'draft' | 'released' | 'retired';
  size_bytes: number;
  note: string | null;
  check_report: CheckReport;
  uploaded_by: string | null;
  released_by: string | null;
  released_at: string | null;
  created_at: string;
}

/** A refusal the page shows as-is; `notFound` means the caller isn't staff. */
export class TemplateApiError extends Error {
  constructor(message: string, public status: number, public report?: CheckReport) {
    super(message);
  }
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(await authHeader()), ...(init.headers as Record<string, string> | undefined) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    throw new TemplateApiError(body.error || `Request failed (${res.status})`, res.status, body.data?.report);
  }
  return body.data as T;
}

const enc = encodeURIComponent;

export const listTemplates = () => call<TemplateSummary[]>('/');

export const listVersions = (name: string) => call<TemplateVersion[]>(`/${enc(name)}/versions`);

export const uploadVersion = (name: string, file: File, note: string) =>
  call<{ stored: boolean; version: number; report: CheckReport }>(`/${enc(name)}/versions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'X-Note': enc(note),
    },
    body: file,
  });

export const releaseVersion = (name: string, version: number) =>
  call<void>(`/${enc(name)}/versions/${version}/release`, { method: 'POST' });

export const switchToBuiltIn = (name: string) => call<void>(`/${enc(name)}/use-built-in`, { method: 'POST' });

/** Save a version's file to the computer: a number, "live" or "built-in". */
export async function downloadFile(name: string, version: number | 'live' | 'built-in'): Promise<void> {
  const res = await fetch(`${BASE}/${enc(name)}/file/${version}`, { headers: await authHeader() });
  if (!res.ok) throw new TemplateApiError('That file could not be downloaded.', res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = version === 'built-in' ? `${name}.docx` : `${name} (${version}).docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ─── Template editor + AI drafter (backend services/lawWatch.js) ──────────────

export interface LawEditTurn {
  role: 'user' | 'assistant';
  text: string;
  at: string;
  by: string;
}

export interface LawEdit {
  id: string;
  template_name: string;
  paragraph_index: number;
  /** replace the paragraph, insert new paragraph(s) after it, or delete it. */
  kind: 'replace' | 'insert_after' | 'delete';
  /** The paragraph's text when proposed (for insert_after, the paragraph it follows). */
  original_text: string;
  proposed_text: string;
  /** 'ai' = raised by the daily law check (red); 'human' = asked for by a person (yellow). */
  origin: 'ai' | 'human';
  raised_by_ai: boolean;
  citations: string[];
  reason: string | null;
  attorney_review: boolean;
  history: LawEditTurn[];
  status: 'open' | 'accepted' | 'rejected';
  decided_by: string | null;
  /** New fields this change adds that no interview question fills yet: it can't be accepted. */
  needs_question?: string[];
}

/** One name a template's fields use, and what fills it. */
export interface InterviewField {
  name: string;
  /** interview: a question fills it · rule: the catalog works it out · missing/unknown: prints blank */
  status: 'interview' | 'rule' | 'missing' | 'unknown';
  questions: { key: string; label: string }[];
  /** The catalog's own wording of the question, if it has one. */
  label: string;
}

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  caps?: boolean;
  smallCaps?: boolean;
  strike?: boolean;
  size?: number;
  /** A Word cross-reference or link: shown, never edited. */
  ref?: boolean;
}

export interface ParagraphBlock {
  type: 'p';
  index: number;
  text: string;
  style: string | null;
  level: number | null;
  align: string | null;
  indent: number;
  firstLine: number;
  marker: string | null;
  runs: Run[];
  toc: boolean;
  locked: boolean;
}

export interface TableBlock {
  type: 'table';
  rows: ParagraphBlock[][][];
}

export type DocBlock = ParagraphBlock | TableBlock;

export interface LawStatus {
  citation: string;
  url?: string | null;
  status: 'ok' | 'unreachable' | 'not_found' | 'pending';
  error?: string | null;
  fetched_at?: string | null;
  changed_at?: string | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  at: string;
  by: string;
  editIds?: string[];
}

export interface EditorView {
  name: string;
  title: string;
  plans: string[];
  live: { version: number; releasedAt: string } | null;
  versions: { version: number; status: string; note: string | null; created_at: string }[];
  blocks: DocBlock[];
  edits: LawEdit[];
  citations: LawStatus[];
  review: { reviewed_at: string; finding_count: number; error: string | null } | null;
  chat: ChatMessage[];
  interview: InterviewField[];
  /** Paragraph -> laws its text is linked to in the law library (template index). */
  lawLinks?: Record<number, string[]>;
  /** How complete the law behind the last review is (missing / unresolved / referenced-but-absent laws). */
  lawCoverage?: {
    waiting: { citation: string; claim: string; paragraph: number }[];
    unresolved: { citation: string; claim: string; paragraph: number }[];
    refsMissing: string[];
    complete: boolean;
  } | null;
}

export interface CompareRow {
  kind: 'same' | 'changed' | 'added' | 'removed';
  a?: string;
  b?: string;
  diff?: { kind: 'same' | 'del' | 'add'; text: string }[];
}

export interface RunSummary {
  laws: { ok: number; changed: number; failed: string[] };
  reviewed: string[];
  skipped: string[];
  findings: number;
  unfinished: string[];
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const lawMe = () => call<{ email: string; canApprove: boolean }>('/law/me');

export const editorView = (name: string) => call<EditorView>(`/${enc(name)}/editor`);

export const runLawCheck = (template?: string) => call<RunSummary>('/law/run', json({ template: template || null }));

export const sendChat = (name: string, message: string, focus: number | null) =>
  call<{ reply: string; edits: LawEdit[] }>(`/${enc(name)}/chat`, json({ message, focus }));

export const clearChat = (name: string) => call<void>(`/${enc(name)}/chat/clear`, { method: 'POST' });

export const promptEdit = (id: string, instruction: string) =>
  call<LawEdit>(`/law/edits/${enc(id)}/prompt`, json({ instruction }));

export const decideEdit = (id: string, decision: 'accepted' | 'rejected' | 'open') =>
  call<LawEdit>(`/law/edits/${enc(id)}/decision`, json({ decision }));

export const approveEdits = (name: string) =>
  call<{ released: boolean; version: number | null; report: CheckReport }>(`/${enc(name)}/approve`, { method: 'POST' });

export const compareVersions = (name: string, a: string, b: string) =>
  call<CompareRow[]>(`/${enc(name)}/compare?a=${enc(a)}&b=${enc(b)}`);

export const addLaw = (name: string, citation: string) => call<string>(`/${enc(name)}/laws`, json({ citation }));

export const removeLaw = (name: string, citation: string) => call<void>(`/${enc(name)}/laws/remove`, json({ citation }));

export const setLawUrl = (citation: string, url: string) => call<LawStatus>(`/law/sources/${enc(citation)}/url`, json({ url }));

/** Download the live template with the proposed changes as Word tracked changes and comments. */
export async function downloadRedline(name: string, include: 'pending' | 'accepted'): Promise<void> {
  const res = await fetch(`${BASE}/${enc(name)}/redline?include=${include}`, { headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new TemplateApiError(body.error || 'The redline could not be made.', res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name} (proposed changes).docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Every template's fields and the interview questions behind them, as JSON for GeauxCounsel. */
export async function downloadInterviewMap(): Promise<void> {
  const res = await fetch(`${BASE}/interview-map`, { headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new TemplateApiError(body.error || 'The interview map could not be made.', res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = 'geauxplans-interview-map.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
