import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  CheckReport,
  RunSummary,
  TemplateApiError,
  TemplateSummary,
  TemplateVersion,
  downloadFile,
  lawMe,
  listTemplates,
  runLawCheck,
  listVersions,
  releaseVersion,
  uploadVersion,
  switchToBuiltIn,
} from '../../services/docTemplateService';
import '../../styles/template-manager.css';

/**
 * Staff page for the Word templates plans are drafted from.
 *
 * Upload a new version → it is checked and saved as a draft → "Make live" switches every plan
 * drafted afterwards to it. Any earlier version, or the built-in file, can be put back the same
 * way. The client interview is not affected: only the finished documents change.
 *
 * Each template also opens in the full-screen editor (TemplateEditor.tsx): a daily Louisiana law
 * check proposes changes (red), staff ask the AI for their own (yellow), and an
 * @theuslawoffices.com approver makes accepted changes live.
 *
 * Not linked anywhere. The backend answers 404 to anyone not on its staff list, and so does
 * this page.
 */

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

const NotFound: React.FC = () => (
  <main className="not-found-page">
    <div className="container" style={{ padding: '80px 0', textAlign: 'center' }}>
      <h1>We couldn&rsquo;t find that page</h1>
      <Link to="/" className="btn btn-solid">Go to the homepage</Link>
    </div>
  </main>
);

const Report: React.FC<{ report: CheckReport }> = ({ report }) => {
  if (report.ok && report.warnings.length === 0) {
    return <p className="tm-check tm-check-ok"><i className="fas fa-check-circle" /> Checked: no problems found.</p>;
  }
  return (
    <div className={`tm-check ${report.ok ? 'tm-check-warn' : 'tm-check-bad'}`}>
      {!report.ok && <strong><i className="fas fa-times-circle" /> This version can&rsquo;t go live:</strong>}
      {report.ok && <strong><i className="fas fa-exclamation-triangle" /> Can go live, but look at this first:</strong>}
      <ul>
        {report.problems.map((p) => <li key={p}>{p}</li>)}
        {report.warnings.map((w) => <li key={w}>{w}</li>)}
      </ul>
    </div>
  );
};

const TemplateDetail: React.FC<{ template: TemplateSummary; onChanged: () => void }> = ({ template, onChanged }) => {
  const [versions, setVersions] = useState<TemplateVersion[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [lastUpload, setLastUpload] = useState<{ version?: number; report: CheckReport } | null>(null);
  const [confirm, setConfirm] = useState<number | 'built-in' | null>(null);

  const load = useCallback(async () => {
    try {
      setVersions(await listVersions(template.name));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [template.name]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (e instanceof TemplateApiError && e.report) setLastUpload({ report: e.report });
      else setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const upload = () =>
    run('upload', async () => {
      if (!file) return;
      if (!/\.docx$/i.test(file.name)) throw new Error('Choose a Word (.docx) file.');
      const result = await uploadVersion(template.name, file, note.trim());
      setLastUpload(result);
      setFile(null);
      setNote('');
      await load();
      onChanged();
    });

  const makeLive = (version: number) =>
    run(`live-${version}`, async () => {
      await releaseVersion(template.name, version);
      setConfirm(null);
      await load();
      onChanged();
    });

  const backToBuiltIn = () =>
    run('built-in', async () => {
      await switchToBuiltIn(template.name);
      setConfirm(null);
      await load();
      onChanged();
    });

  const download = (v: number | 'live' | 'built-in') => run(`dl-${v}`, () => downloadFile(template.name, v));

  return (
    <div className="tm-detail">
      <div className="tm-detail-actions">
        <Link to={`/admin/template-editor/${encodeURIComponent(template.name)}`} className="btn btn-solid tm-btn">
          <i className="fas fa-pen" /> Open editor
        </Link>
        <button className="btn btn-outline tm-btn" onClick={() => download('live')} disabled={!!busy}>
          <i className="fas fa-download" /> Download the live version
        </button>
        {template.live && (
          confirm === 'built-in' ? (
            <span className="tm-confirm">
              Plans will be drafted from the original file again.
              <button className="btn btn-solid tm-btn" onClick={backToBuiltIn} disabled={!!busy}>Yes, switch back</button>
              <button className="tm-link" onClick={() => setConfirm(null)}>Cancel</button>
            </span>
          ) : (
            <button className="tm-link" onClick={() => setConfirm('built-in')} disabled={!!busy}>
              Go back to the built-in file
            </button>
          )
        )}
      </div>

      <div className="tm-upload">
        <h4>Upload a new version</h4>
        <p className="tm-muted">
          Edit the live version in Word, then upload it here. It&rsquo;s checked and saved as a draft &mdash; nothing
          changes for clients until you make it live.
        </p>
        <div className="tm-upload-row">
          <input
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setLastUpload(null);
            }}
          />
          <input
            type="text"
            className="tm-note"
            placeholder="What changed? (optional)"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          <button className="btn btn-solid tm-btn" onClick={upload} disabled={!file || !!busy}>
            {busy === 'upload' ? 'Checking…' : 'Upload and check'}
          </button>
        </div>
        {lastUpload && (
          <div className="tm-last-upload">
            {lastUpload.version && <p>Saved as <strong>version {lastUpload.version}</strong> (draft).</p>}
            {!lastUpload.version && <p>Not saved.</p>}
            <Report report={lastUpload.report} />
          </div>
        )}
      </div>

      {error && <p className="tm-error">{error}</p>}

      <h4>Versions</h4>
      {!versions && !error && <p className="tm-muted">Loading…</p>}
      {versions && (
        <table className="tm-versions">
          <tbody>
            <tr className={template.live ? '' : 'tm-is-live'}>
              <td><strong>Built-in</strong></td>
              <td>{template.live ? <span className="tm-badge">Not in use</span> : <span className="tm-badge tm-badge-live">Live</span>}</td>
              <td className="tm-muted">The original file shipped with GeauxPlans · {kb(template.builtInBytes)}</td>
              <td className="tm-row-actions">
                <button className="tm-link" onClick={() => download('built-in')} disabled={!!busy}>Download</button>
              </td>
            </tr>
            {versions.map((v) => (
              <tr key={v.version} className={v.status === 'released' ? 'tm-is-live' : ''}>
                <td><strong>Version {v.version}</strong></td>
                <td>
                  {v.status === 'released' && <span className="tm-badge tm-badge-live">Live</span>}
                  {v.status === 'draft' && <span className="tm-badge tm-badge-draft">Draft</span>}
                  {v.status === 'retired' && <span className="tm-badge">Earlier</span>}
                </td>
                <td>
                  {v.note && <div>{v.note}</div>}
                  <div className="tm-muted">
                    Uploaded {when(v.created_at)}{v.uploaded_by ? ` by ${v.uploaded_by}` : ''} · {kb(v.size_bytes)}
                    {v.released_at && v.status === 'released' && ` · live since ${when(v.released_at)}`}
                  </div>
                  {v.check_report && (v.check_report.problems?.length > 0 || v.check_report.warnings?.length > 0) && (
                    <details className="tm-details">
                      <summary>
                        {v.check_report.ok ? `${v.check_report.warnings.length} thing(s) to look at` : 'Has problems'}
                      </summary>
                      <Report report={v.check_report} />
                    </details>
                  )}
                </td>
                <td className="tm-row-actions">
                  <button className="tm-link" onClick={() => download(v.version)} disabled={!!busy}>Download</button>
                  {v.status !== 'released' && v.check_report?.ok !== false && (
                    confirm === v.version ? (
                      <span className="tm-confirm">
                        Use for all new documents?
                        <button className="btn btn-solid tm-btn" onClick={() => makeLive(v.version)} disabled={!!busy}>
                          {busy === `live-${v.version}` ? 'Switching…' : 'Yes, make live'}
                        </button>
                        <button className="tm-link" onClick={() => setConfirm(null)}>Cancel</button>
                      </span>
                    ) : (
                      <button className="btn btn-outline tm-btn" onClick={() => setConfirm(v.version)} disabled={!!busy}>
                        Make live
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

const TemplateManager: React.FC = () => {
  const { user, isLoading } = useAuth();
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [plansOnly, setPlansOnly] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [canApprove, setCanApprove] = useState(false);
  const [checking, setChecking] = useState(false);
  const [lastRun, setLastRun] = useState<RunSummary | null>(null);
  const [runError, setRunError] = useState('');

  const load = useCallback(async () => {
    try {
      setTemplates(await listTemplates());
      setState('ready');
      lawMe().then((me) => setCanApprove(me.canApprove)).catch(() => setCanApprove(false));
    } catch (e) {
      if (e instanceof TemplateApiError && e.status === 404) setState('hidden');
      else {
        setError((e as Error).message);
        setState('error');
      }
    }
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      setState('hidden');
      return;
    }
    load();
  }, [isLoading, user, load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (templates || []).filter(
      (t) =>
        (!plansOnly || t.plans.length > 0 || t.live || t.versionCount > 0) &&
        (!q || t.title.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
    );
  }, [templates, query, plansOnly]);

  const runCheck = async () => {
    setChecking(true);
    setRunError('');
    try {
      setLastRun(await runLawCheck());
      await load();
    } catch (e) {
      setRunError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  if (state === 'hidden') return <NotFound />;
  // Nothing about the page is drawn until the server confirms a staff account.
  if (state === 'loading') {
    return (
      <main className="tm-page">
        <div className="container">
          <p className="tm-muted" style={{ padding: '80px 0', textAlign: 'center' }}>Loading…</p>
        </div>
      </main>
    );
  }

  const liveCount = (templates || []).filter((t) => t.live).length;

  return (
    <main className="tm-page">
      <div className="container">
        <header className="tm-header">
          <h1>Document templates</h1>
          <p className="tm-muted">
            The Word files GeauxPlans drafts clients&rsquo; documents from. Changes here affect documents drafted
            after a version is made live; the questions clients answer stay the same.
          </p>
          <p>
            <Link to="/admin/interview-designer" className="btn btn-solid tm-btn">
              Open the Interview Designer
            </Link>{' '}
            <span className="tm-muted">to change the questions clients answer.</span>
          </p>
        </header>

        {state === 'error' && <p className="tm-error">{error}</p>}

        {state === 'ready' && templates && (
          <>
            <div className="tm-toolbar">
              <input
                type="search"
                className="tm-search"
                placeholder="Search templates"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <label className="tm-toggle">
                <input type="checkbox" checked={plansOnly} onChange={(e) => setPlansOnly(e.target.checked)} />
                Only templates GeauxPlans plans use
              </label>
              <span className="tm-muted tm-count">
                {shown.length} shown · {liveCount} using an uploaded version
              </span>
              {canApprove && (
                <button className="btn btn-outline tm-btn" onClick={runCheck} disabled={checking}>
                  {checking ? 'Checking Louisiana law…' : 'Run law check now'}
                </button>
              )}
            </div>
            {runError && <p className="tm-error">{runError}</p>}
            {lastRun && (
              <p className="tm-muted tm-run-summary">
                Law check: {lastRun.laws.ok} law(s) fetched, {lastRun.laws.changed} changed · {lastRun.reviewed.length} template(s)
                reviewed · {lastRun.findings} change(s) proposed
                {lastRun.laws.failed.length > 0 && ` · could not fetch: ${lastRun.laws.failed.join('; ')}`}
                {lastRun.unfinished.length > 0 && ` · still to review: ${lastRun.unfinished.join(', ')} (run again)`}
              </p>
            )}

            <ul className="tm-list">
              {shown.map((t) => (
                <li key={t.name} className={`tm-item ${open === t.name ? 'tm-open' : ''}`}>
                  <button className="tm-item-head" onClick={() => setOpen(open === t.name ? null : t.name)} aria-expanded={open === t.name}>
                    <span className="tm-item-title">
                      <strong>{t.title}</strong>
                      <span className="tm-muted tm-file">{t.name}.docx</span>
                    </span>
                    <span className="tm-plans">
                      {t.plans.map((p) => <span key={p} className="tm-chip">{p}</span>)}
                    </span>
                    <span className="tm-state">
                      {t.live ? <span className="tm-badge tm-badge-live">Version {t.live.version}</span> : <span className="tm-badge">Built-in</span>}
                      {t.drafts > 0 && <span className="tm-badge tm-badge-draft">{t.drafts} draft{t.drafts > 1 ? 's' : ''}</span>}
                      {t.lawEdits && t.lawEdits.ai > 0 && <span className="tm-badge ld-badge-ai">{t.lawEdits.ai} law change{t.lawEdits.ai > 1 ? 's' : ''}</span>}
                      {t.lawEdits && t.lawEdits.human > 0 && <span className="tm-badge ld-badge-human">{t.lawEdits.human} prompted</span>}
                      {t.lawEdits && t.lawEdits.accepted > 0 && <span className="tm-badge tm-badge-live">{t.lawEdits.accepted} accepted</span>}
                    </span>
                    <i className={`fas fa-chevron-${open === t.name ? 'up' : 'down'} tm-chevron`} />
                  </button>
                  {open === t.name && <TemplateDetail template={t} onChanged={load} />}
                </li>
              ))}
              {shown.length === 0 && <li className="tm-muted tm-empty">No templates match.</li>}
            </ul>
          </>
        )}
      </div>
    </main>
  );
};

export default TemplateManager;
