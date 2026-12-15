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
