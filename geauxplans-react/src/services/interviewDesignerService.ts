/**
 * Interview Designer (staff only) — backend routes/interviewDesigner.js.
 * Same staff gate as the template manager (TEMPLATE_ADMIN_EMAILS).
 */

import { supabase } from '../lib/supabase';
import type { InterviewContent } from '../interview/live';

const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';
const BASE = `${API_BASE_URL}/interview-designer`;

export interface CatalogProperty {
  name: string;
  label: string;
  type: string;
  model: string;
  isList: boolean;
  options: { value: string; label: string }[];
  /** Per plan, the built-in GeauxPlans questions that fill it ('(plan)' = set by the plan). */
  filledBy: Record<string, { key: string; label: string }[]>;
}

export interface DesignerCatalog {
  properties: CatalogProperty[];
  rules: string[];
}

export interface InterviewVersion {
  id: string;
  version: number;
  note: string | null;
  status: 'draft' | 'released' | 'retired';
  created_by: string | null;
  released_by: string | null;
  released_at: string | null;
  created_at: string;
}

export class DesignerApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new DesignerApiError(body.error || `Request failed (${res.status})`, res.status);
  return body.data as T;
}

export const getCatalog = () => call<DesignerCatalog>('/catalog');
export const listVersions = () => call<InterviewVersion[]>('/versions');
export const getVersion = (id: string) => call<InterviewVersion & { content: InterviewContent }>(`/versions/${id}`);
export const saveDraft = (content: InterviewContent, note: string) =>
  call<InterviewVersion>('/versions', { method: 'POST', body: JSON.stringify({ content, note }) });
export const releaseVersion = (id: string) => call<InterviewVersion>(`/versions/${id}/release`, { method: 'POST' });
export const switchToBuiltInLists = () => call<void>('/built-in', { method: 'POST' });

/** One proposed edit from the assistant (applied in order to the page). */
export interface AssistOperation {
  action: 'update' | 'insert_after' | 'insert_before' | 'insert_inside' | 'delete' | 'set_page';
  path: number[];
  summary: string;
  block?: unknown;
  key?: string;
  value?: unknown;
}

export const assist = (input: {
  message: string;
  pageKey: string;
  page: unknown;
  selected: number[] | null;
  plans: string[];
  history: { role: 'user' | 'assistant'; text: string }[];
}) => call<{ reply: string; operations: AssistOperation[] }>('/assist', { method: 'POST', body: JSON.stringify(input) });
