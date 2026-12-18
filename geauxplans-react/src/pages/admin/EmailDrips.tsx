import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';

/**
 * Staff page for the nurture emails (the drip engine): is sending on, how many
 * people are in each sequence, what went out, preview / test each email, and
 * look up or unsubscribe one person.
 * Backend: routes/drip.js, services/drip/*. Spec: docs/nurture-funnel.md.
 */

const API = `${process.env.REACT_APP_API_URL || '/api'}/drip`;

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

interface Step {
  id: string;
  template: string;
  subject: string;
  legal: boolean;
  delayHours: number;
  waiting: number;
  sent7d: number;
  failed7d: number;
  skipped7d: number;
}

interface Status {
  mode: 'off' | 'test' | 'on';
  ready: { mailer: boolean; mailingAddress: boolean; from: string | null };
  contacts: number;
  unsubscribed: number;
  sequences: { id: string; name: string; active: number; completed: number; stopped: number; steps: Step[] }[];
  recent: { email: string; step_key: string; subject: string | null; template: string; status: string; error: string | null; created_at: string }[];
}

interface ContactDetail {
  contact: { email: string; first_name: string | null; unsubscribed_at: string | null; created_at: string } | null;
  events: { event: string; payload: any; occurred_at: string }[];
  enrollments: { id: string; sequence_name: string; branch: string; status: string; next_step: number; next_send_at: string | null; stop_reason: string | null; started_at: string }[];
  sends: { step_key: string; subject: string | null; status: string; error: string | null; created_at: string }[];
}

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

const delayLabel = (h: number) => (h === 0 ? 'right away' : h < 24 ? `+${h} hour${h === 1 ? '' : 's'}` : `+${Math.round(h / 24)} days`);

const MODE_TEXT = {
  off: { cls: 'secondary', text: 'Off: nothing is sent. Signups and purchases are still recorded and move through the schedule.' },
  test: { cls: 'warning', text: 'Test: only staff addresses (TEMPLATE_ADMIN_EMAILS) get emails.' },
  on: { cls: 'success', text: 'On: emails go to everyone.' },
};

const STATUS_BADGE: Record<string, string> = { sent: 'success', failed: 'danger', skipped: 'secondary', sending: 'info', active: 'primary', completed: 'success', stopped: 'secondary' };

const EmailDrips: React.FC = () => {
  const [access, setAccess] = useState<'checking' | 'ok' | 'denied'>('checking');
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [preview, setPreview] = useState<{ template: string; subject: string; html: string } | null>(null);
  const [email, setEmail] = useState('');
  const [contact, setContact] = useState<ContactDetail | null>(null);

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

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setMsg('');
    try {
      await fn();
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy('');
    }
  };

  const lookup = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return;
    act('lookup', async () => setContact(await call<ContactDetail>(`/contact?email=${encodeURIComponent(email.trim())}`)));
  };

  const setupMissing = status && [
    !status.ready.mailer && 'Resend is not set up (RESEND_API_KEY and DRIP_FROM)',
    !status.ready.mailingAddress && 'No mailing address for the footer (DRIP_MAILING_ADDRESS); the law requires one',
  ].filter(Boolean);

  return (
    <main className="container py-4" style={{ maxWidth: 1100 }}>
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h3 mb-1">Nurture emails</h1>
          <p className="text-muted mb-0">
            The email sequences for Starter Kit leads, people who started a plan, and Legal Edge members. Sent every 15
            minutes, 8 am to 8 pm Central.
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
            onClick={() =>
              act('run', async () => {
                const r = await call<Record<string, any>>('/run', { method: 'POST' });
                setMsg(`Checked ${r.due} due email${r.due === 1 ? '' : 's'}: ${r.sent || 0} sent, ${r.waiting || 0} waiting for sending hours, ${r.blocked || 0} held (sending ${r.mode}).`);
                await load();
              })
            }
          >
            {busy === 'run' ? 'Sending…' : 'Send due emails now'}
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-info py-2">{msg}</div>}

      {status && (
        <>
          <div className={`alert alert-${MODE_TEXT[status.mode].cls} py-2`}>
            <strong>Sending is {status.mode}.</strong> {MODE_TEXT[status.mode].text} Change it with DRIP_SENDING (off, test, on) in Vercel.
            {setupMissing && setupMissing.length > 0 && (
              <ul className="mb-0 mt-1">
                {setupMissing.map((s) => (
                  <li key={s as string}>{s}</li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-muted small">
            {status.contacts} contacts · {status.unsubscribed} unsubscribed
            {status.ready.from ? ` · sent from ${status.ready.from}` : ''}
          </p>

          {status.sequences.map((seq) => (
            <div key={seq.id} className="card mb-3">
              <div className="card-body">
                <h2 className="h5 mb-1">{seq.name}</h2>
                <p className="text-muted small mb-2">
                  {seq.active} in it now · {seq.completed} finished · {seq.stopped} stopped
                </p>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead>
                      <tr className="small text-muted">
                        <th>Step</th>
                        <th>When</th>
                        <th>Subject</th>
                        <th className="text-end">Up next</th>
                        <th className="text-end">Sent (7 days)</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {seq.steps.map((s) => (
                        <tr key={s.id}>
                          <td>{s.id}</td>
                          <td className="small text-nowrap">{delayLabel(s.delayHours)}</td>
                          <td>
                            {s.subject}
                            {s.legal && (
                              <span className="badge bg-warning text-dark ms-2" title="States Louisiana law; have an attorney confirm before sending to everyone">
                                Attorney check
                              </span>
                            )}
                          </td>
                          <td className="text-end">{s.waiting}</td>
                          <td className="text-end small">
                            {s.sent7d}
                            {s.failed7d > 0 && <span className="text-danger"> · {s.failed7d} failed</span>}
                            {s.skipped7d > 0 && <span className="text-muted"> · {s.skipped7d} skipped</span>}
                          </td>
                          <td className="text-end text-nowrap">
                            <button
                              type="button"
                              className="btn btn-link btn-sm"
                              disabled={!!busy}
                              onClick={() =>
                                act(`preview-${s.template}`, async () => {
                                  const p = await call<{ subject: string; html: string }>(`/preview/${s.template}`);
                                  setPreview({ template: s.template, ...p });
                                })
                              }
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              className="btn btn-link btn-sm"
                              disabled={!!busy}
                              onClick={() =>
                                act(`test-${s.template}`, async () => {
                                  const r = await call<{ sentTo: string }>('/test', { method: 'POST', body: JSON.stringify({ template: s.template }) });
                                  setMsg(`Test email sent to ${r.sentTo}.`);
                                })
                              }
                            >
                              {busy === `test-${s.template}` ? 'Sending…' : 'Send me a test'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ))}

          {preview && (
            <div className="card mb-3">
              <div className="card-body">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <h2 className="h6 mb-0">Subject: {preview.subject}</h2>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPreview(null)}>
                    Close
                  </button>
                </div>
                <iframe title="Email preview" srcDoc={preview.html} sandbox="" style={{ width: '100%', height: 640, border: '1px solid #dee2e6', borderRadius: 4 }} />
              </div>
            </div>
          )}

          <div className="card mb-3">
            <div className="card-body">
              <h2 className="h5">Look up a person</h2>
              <form className="d-flex gap-2 mb-2" onSubmit={lookup}>
                <input type="email" className="form-control" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
                <button type="submit" className="btn btn-outline-primary" disabled={!!busy}>
                  Look up
                </button>
              </form>
              {contact && !contact.contact && <p className="text-muted mb-0">No emails or events for that address.</p>}
              {contact?.contact && (
                <>
                  <p className="mb-2">
                    <strong>{contact.contact.email}</strong>
                    {contact.contact.first_name ? ` (${contact.contact.first_name})` : ''} · first seen {when(contact.contact.created_at)}
                    {contact.contact.unsubscribed_at ? (
                      <span className="badge bg-secondary ms-2">Unsubscribed {when(contact.contact.unsubscribed_at)}</span>
                    ) : null}
                  </p>
                  <div className="mb-3">
                    {contact.contact.unsubscribed_at ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        disabled={!!busy}
                        title="Only if they asked to get the emails again"
                        onClick={() =>
                          act('resub', async () => setContact(await call<ContactDetail>('/contact/resubscribe', { method: 'POST', body: JSON.stringify({ email: contact.contact!.email }) })))
                        }
                      >
                        Subscribe again (they asked)
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        disabled={!!busy}
                        onClick={() =>
                          act('unsub', async () => setContact(await call<ContactDetail>('/contact/unsubscribe', { method: 'POST', body: JSON.stringify({ email: contact.contact!.email }) })))
                        }
                      >
                        Unsubscribe
                      </button>
                    )}
                  </div>
                  <h3 className="h6">Sequences</h3>
                  <ul className="small">
                    {contact.enrollments.map((e) => (
                      <li key={e.id}>
                        {e.sequence_name}
                        {e.branch ? ` (${e.branch})` : ''} <span className={`badge bg-${STATUS_BADGE[e.status] || 'secondary'}`}>{e.status}</span>{' '}
                        {e.status === 'active' ? `next email ${when(e.next_send_at)}` : e.stop_reason || ''}
                      </li>
                    ))}
                    {contact.enrollments.length === 0 && <li className="text-muted">None</li>}
                  </ul>
                  <h3 className="h6">Emails</h3>
                  <ul className="small">
                    {contact.sends.map((s, i) => (
                      <li key={i}>
                        {when(s.created_at)} · {s.step_key.split(':')[1]} {s.subject || ''}{' '}
                        <span className={`badge bg-${STATUS_BADGE[s.status] || 'secondary'}`}>{s.status}</span> {s.error || ''}
                      </li>
                    ))}
                    {contact.sends.length === 0 && <li className="text-muted">None yet</li>}
                  </ul>
                  <h3 className="h6">Events</h3>
                  <ul className="small mb-0">
                    {contact.events.map((e, i) => (
                      <li key={i}>
                        {when(e.occurred_at)} · {e.event}
                        {e.payload?.details?.plan ? ` (${e.payload.details.plan})` : ''}
                        {e.payload?.orderNumber ? ` (${e.payload.orderNumber})` : ''}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-body">
              <h2 className="h5">Latest emails</h2>
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <tbody>
                    {status.recent.map((r, i) => (
                      <tr key={i} className="small">
                        <td className="text-nowrap">{when(r.created_at)}</td>
                        <td>
                          <button type="button" className="btn btn-link btn-sm p-0" onClick={() => { setEmail(r.email); }}>
                            {r.email}
                          </button>
                        </td>
                        <td>{r.step_key.split(':')[1]}</td>
                        <td>{r.subject || r.template}</td>
                        <td>
                          <span className={`badge bg-${STATUS_BADGE[r.status] || 'secondary'}`}>{r.status}</span> {r.error || ''}
                        </td>
                      </tr>
                    ))}
                    {status.recent.length === 0 && (
                      <tr>
                        <td className="text-muted">Nothing sent yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </main>
  );
};

export default EmailDrips;
