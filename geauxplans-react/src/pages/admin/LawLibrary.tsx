import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';

/**
 * Staff page for the Louisiana law library — the law GeauxPlans' AI reads,
 * taken from the Legislature's own site (legis.la.gov) by a daily crawl.
 * Backend: routes/lawLibrary.js, services/lawLibrary.js.
 */

const API = `${process.env.REACT_APP_API_URL || '/api'}/law-library`;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const e: any = new Error(body.error || `Request failed (${res.status})`);
    e.status = res.status;
    throw e;
  }
  return body.data as T;
}

interface Status {
  total: number;
  repealed: number;
  byScope: { name: string; count: number }[];
  queued: number;
  roots: { url: string; code: string }[];
  recentChanges: { citation: string; kind: string; last_act: string | null; detected_at: string }[];
  templateIndex?: { templates: number; paragraphs: number; linked: number };
  referenced?: number;
  wanted?: number;
  lastRun: null | {
    startedAt: string;
    finishedAt: string;
    fetched: number;
    stored: number;
    new: number;
    changed: number;
    repealed: number;
    errors: number;
    siteDown: boolean;
    cycleDone: boolean;
    failures?: { page: string; error: string }[];
    notes?: { page: string; note: string }[];
    anchors?: { citation: string; page?: string | null; error?: string }[];
    empty?: number;
  };
}

interface Hit {
  citation: string;
  heading: string;
  status: string;
  header: string;
  snippet: string;
}

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

const LawLibrary: React.FC = () => {
  const [access, setAccess] = useState<'checking' | 'ok' | 'denied'>('checking');
  const [status, setStatus] = useState<Status | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [open, setOpen] = useState<{ citation: string; forAI: string; source_url: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [root, setRoot] = useState('');
  const [rootCode, setRootCode] = useState('CC');
  const [peekUrl, setPeekUrl] = useState('');
  const [peekResult, setPeekResult] = useState<any>(null);
  const [tq, setTq] = useState('');
  const [thits, setThits] = useState<any[] | null>(null);

  const load = useCallback(
    () =>
      call<Status>('/status')
        .then((s) => {
          setStatus(s);
          setAccess('ok');
        })
        .catch((e) => {
          if (e.status === 404) setAccess('denied');
          else {
            setAccess('ok');
            setMsg(e.message);
          }
        }),
    []
  );
  useEffect(() => {
    load();
  }, [load]);

  if (access === 'denied') {
    return (
      <main className="container" style={{ padding: '80px 0', textAlign: 'center' }}>
        <h1>We couldn&rsquo;t find that page</h1>
        <Link to="/" className="btn btn-solid">
          Go to the homepage
        </Link>
      </main>
    );
  }
  if (access === 'checking') return <main className="container py-5 text-center text-muted">Loading…</main>;

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!q.trim()) return;
    setBusy('search');
    try {
      setHits(await call<Hit[]>(`/search?q=${encodeURIComponent(q)}`));
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy('');
    }
  };

  const run = status?.lastRun;
  return (
    <main className="container py-4" style={{ maxWidth: 1100 }}>
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h3 mb-1">Louisiana law library</h1>
          <p className="text-muted mb-0">
            The law GeauxPlans&rsquo; AI reads — taken only from the Legislature&rsquo;s site, legis.la.gov, and refreshed daily.
            Every change to the government text is logged.
          </p>
        </div>
        <div className="d-flex gap-2">
          <Link to="/my-account/admin" className="btn btn-outline-secondary btn-sm">
            Admin
          </Link>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!!busy}
            onClick={async () => {
              setBusy('crawl');
              setMsg('Crawling legis.la.gov — this takes up to 4 minutes…');
              try {
                const r = await call<any>('/crawl', { method: 'POST' });
                setMsg(
                  r.siteDown
                    ? 'legis.la.gov is not answering right now. Nothing was changed; the next run carries on.'
                    : `Done: ${r.fetched} pages read, ${r.stored} laws stored (${r.new} new, ${r.changed} changed, ${r.repealed} repealed).${r.cycleDone ? '' : ` ${r.queued} pages still to read.`}`
                );
                await load();
              } catch (err: any) {
                setMsg(err.message);
              } finally {
                setBusy('');
              }
            }}
          >
            {busy === 'crawl' ? 'Crawling…' : 'Crawl now'}
          </button>
        </div>
      </div>

      {msg && (
        <div className="alert alert-info py-2" onClick={() => setMsg('')}>
          {msg}
        </div>
      )}

      {status && (
        <div className="row g-3 mb-3">
          <div className="col-md-4">
            <div className="card h-100">
              <div className="card-body">
                <div className="text-muted small">Laws stored</div>
                <div className="h3 mb-1">{status.total}</div>
                <div className="small text-muted">{status.repealed} marked repealed</div>
                {(status.referenced || status.wanted) ? (
                  <div className="small text-muted">
                    {status.referenced || 0} referenced from other codes · {status.wanted || 0} waiting to be fetched
                  </div>
                ) : null}
                <ul className="small mb-0 mt-2 ps-3">
                  {status.byScope.map((s) => (
                    <li key={s.name}>
                      {s.name}: {s.count}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="card h-100">
              <div className="card-body small">
                <div className="text-muted">Last crawl</div>
                {run ? (
                  <>
                    <div>{when(run.finishedAt)}</div>
                    <div>
                      {run.fetched} pages read · {run.stored} laws · {run.new} new · {run.changed} changed · {run.repealed} repealed
                    </div>
                    {run.siteDown && <div className="text-danger">legis.la.gov was not answering.</div>}
                    {run.errors > 0 && (
                      <details className="text-warning">
                        <summary>{run.errors} pages failed</summary>
                        {(run.failures || []).map((f, i) => (
                          <div key={i} className="text-muted" style={{ wordBreak: 'break-all' }}>
                            <a href={f.page} target="_blank" rel="noreferrer">
                              {f.page.replace(/^https?:\/\/legis\.la\.gov/, '')}
                            </a>
                            : {f.error}
                          </div>
                        ))}
                      </details>
                    )}
                    {!!run.empty && <div className="text-muted">{run.empty} page numbers checked had no document.</div>}
                    {(run.anchors || []).length > 0 && (
                      <details>
                        <summary>Starting pages looked up ({(run.anchors || []).length})</summary>
                        {(run.anchors || []).map((a, i) => (
                          <div key={i} className="text-muted">
                            {a.citation}: {a.page ? <a href={a.page} target="_blank" rel="noreferrer">found</a> : a.error || 'not found'}
                          </div>
                        ))}
                      </details>
                    )}
                    {(run.notes || []).length > 0 && (
                      <details>
                        <summary>Notes ({(run.notes || []).length})</summary>
                        {(run.notes || []).map((n, i) => (
                          <div key={i} className="text-muted" style={{ wordBreak: 'break-all' }}>
                            <a href={n.page} target="_blank" rel="noreferrer">
                              {n.page.replace(/^https?:\/\/legis\.la\.gov/, '')}
                            </a>
                            : {n.note}
                          </div>
                        ))}
                      </details>
                    )}
                    <div className="text-muted">{status.queued ? `${status.queued} pages queued for the next run` : 'Full pass complete'}</div>
                  </>
                ) : (
                  <div>Not run yet.</div>
                )}
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="card h-100">
              <div className="card-body small">
                <div className="text-muted">Recent changes in the law</div>
                {status.recentChanges.length === 0 && <div>None seen yet.</div>}
                {status.recentChanges.slice(0, 8).map((c, i) => (
                  <div key={i}>
                    <strong>{c.citation}</strong> {c.kind}
                    {c.last_act ? ` (${c.last_act})` : ''} · {when(c.detected_at)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <form className="d-flex gap-2 mb-2" onSubmit={search}>
        <input className="form-control" placeholder='Search: "notarial testament witnesses", art. 1577, R.S. 9:1725…' value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn btn-outline-primary" disabled={busy === 'search'}>
          Search
        </button>
      </form>
      {hits && hits.length === 0 && <p className="text-muted">Nothing found.</p>}
      {hits && hits.length > 0 && (
        <div className="list-group mb-4">
          {hits.map((h) => (
            <button
              type="button"
              key={h.citation}
              className="list-group-item list-group-item-action"
              onClick={async () => setOpen(await call<any>(`/article?citation=${encodeURIComponent(h.citation)}`))}
            >
              <div className="fw-semibold">
                {h.citation} — {h.heading} {h.status === 'repealed' && <span className="badge bg-danger">repealed</span>}
              </div>
              <div className="small text-muted" style={{ whiteSpace: 'pre-wrap' }}>
                {h.snippet}
              </div>
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="card mb-4">
          <div className="card-header d-flex justify-content-between">
            <strong>{open.citation}</strong>
            <span>
              <a href={open.source_url} target="_blank" rel="noreferrer" className="me-3">
                Open on legis.la.gov
              </a>
              <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setOpen(null)}>
                Close
              </button>
            </span>
          </div>
          <div className="card-body">
            <div className="small text-muted mb-2">Exactly what the AI receives:</div>
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{open.forAI}</pre>
          </div>
        </div>
      )}

      <div className="card mb-3">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
            <div>
              <h2 className="h6 mb-1">Word templates, linked to the law</h2>
              <p className="small text-muted mb-2">
                Every paragraph of every template, stored by section and linked to the laws its words match. The law check reviews a
                template against those laws too, and a change to one of them flags the template.
                {status?.templateIndex && (
                  <>
                    {' '}
                    Now: {status.templateIndex.templates} templates, {status.templateIndex.paragraphs} paragraphs, {status.templateIndex.linked} linked
                    to a law.
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              disabled={!!busy}
              onClick={async () => {
                setBusy('index');
                setMsg('Indexing the templates and linking them to the law — up to 4 minutes…');
                try {
                  const r = await call<any>('/index-templates', { method: 'POST' });
                  setMsg(
                    `Templates: ${r.linked} linked (${r.reindexed} re-read)${r.unfinished ? `, ${r.unfinished} left for the next run` : ''}${r.failed?.length ? `, ${r.failed.length} failed: ${r.failed.slice(0, 3).join('; ')}` : ''}.`
                  );
                  load();
                } catch (err: any) {
                  setMsg(err.message);
                } finally {
                  setBusy('');
                }
              }}
            >
              {busy === 'index' ? 'Indexing…' : 'Index templates now'}
            </button>
          </div>
          <form
            className="d-flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!tq.trim()) return;
              try {
                setThits(await call<any[]>(`/template-search?q=${encodeURIComponent(tq)}`));
              } catch (err: any) {
                setMsg(err.message);
              }
            }}
          >
            <input className="form-control form-control-sm" placeholder="Search the templates: disinherit, forced heir, tutor…" value={tq} onChange={(e) => setTq(e.target.value)} />
            <button type="submit" className="btn btn-sm btn-outline-secondary">
              Search
            </button>
          </form>
          {thits && thits.length === 0 && <p className="small text-muted mt-2 mb-0">Nothing found.</p>}
          {thits && thits.length > 0 && (
            <div className="list-group mt-2">
              {thits.map((h) => (
                <Link key={`${h.template_name}-${h.paragraph_index}`} to={`/admin/template-editor/${encodeURIComponent(h.template_name)}`} className="list-group-item list-group-item-action small">
                  <div className="fw-semibold" style={{ whiteSpace: 'pre-wrap' }}>
                    {String(h.header).split('\n')[0]}
                  </div>
                  <div className="text-muted">{String(h.snippet).replace(/\{\[[^\]]*\]\}/g, '[…]')}</div>
                  {h.laws?.length > 0 && <div className="text-primary">Linked law: {h.laws.join(', ')}</div>}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-body">
          <h2 className="h6">Look at a page</h2>
          <p className="small text-muted">What our server sees on a legis.la.gov page, and how the library reads it.</p>
          <div className="d-flex gap-2 mb-2">
            <input className="form-control form-control-sm" placeholder="https://legis.la.gov/legis/Law.aspx?d=..." value={peekUrl} onChange={(e) => setPeekUrl(e.target.value)} />
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={!peekUrl.trim() || busy === 'peek'}
              onClick={async () => {
                setBusy('peek');
                try {
                  setPeekResult(await call<any>(`/peek?url=${encodeURIComponent(peekUrl.trim())}`));
                } catch (err: any) {
                  setPeekResult({ error: err.message });
                } finally {
                  setBusy('');
                }
              }}
            >
              {busy === 'peek' ? 'Looking…' : 'Look'}
            </button>
          </div>
          {peekResult && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: 360, overflow: 'auto' }}>{JSON.stringify(peekResult, null, 2)}</pre>}
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <h2 className="h6">Where the crawl starts</h2>
          <p className="small text-muted">
            It starts from every law page it already knows and follows the site&rsquo;s links. To add a whole part of a code, paste a
            legis.la.gov contents page (or any article page) here.
          </p>
          <div className="d-flex gap-2 mb-2">
            <input className="form-control form-control-sm" placeholder="https://legis.la.gov/..." value={root} onChange={(e) => setRoot(e.target.value)} />
            <select className="form-select form-select-sm" style={{ maxWidth: 160 }} value={rootCode} onChange={(e) => setRootCode(e.target.value)}>
              <option value="CC">Civil Code</option>
              <option value="RS">Revised Statutes</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={!root.trim()}
              onClick={async () => {
                try {
                  await call('/roots', { method: 'POST', body: JSON.stringify({ url: root.trim(), code: rootCode }) });
                  setRoot('');
                  setMsg('Added. The next crawl starts there.');
                  load();
                } catch (err: any) {
                  setMsg(err.message);
                }
              }}
            >
              Add
            </button>
          </div>
          {status?.roots.map((r) => (
            <div key={r.url} className="small">
              {r.code}: {r.url}
            </div>
          ))}
        </div>
      </div>
    </main>
  );
};

export default LawLibrary;
