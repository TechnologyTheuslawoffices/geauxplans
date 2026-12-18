import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

/**
 * Unsubscribe from GeauxPlans' nurture emails (the link in every email's footer).
 * It takes a click, not just a visit, so email scanners that open links can't
 * unsubscribe people by accident. Backend: POST /api/drip/unsubscribe.
 */

const API = process.env.REACT_APP_API_URL || '/api';

const Unsubscribe: React.FC = () => {
  const [params] = useSearchParams();
  const token = params.get('t') || '';
  const [state, setState] = useState<'ready' | 'busy' | 'done' | 'error'>('ready');
  const [error, setError] = useState('');

  const unsubscribe = async () => {
    setState('busy');
    try {
      const res = await fetch(`${API}/drip/unsubscribe?t=${encodeURIComponent(token)}`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || 'Something went wrong. Please try again.');
      setState('done');
    } catch (err: any) {
      setError(err.message);
      setState('error');
    }
  };

  return (
    <main className="container" style={{ maxWidth: 560, padding: '80px 16px', textAlign: 'center' }}>
      {state === 'done' ? (
        <>
          <h1 className="h3 mb-3">You&rsquo;re unsubscribed</h1>
          <p className="text-muted">
            You won&rsquo;t get any more of these emails from GeauxPlans. Emails about an order or your account
            documents can still reach you.
          </p>
          <Link to="/" className="btn btn-outline-secondary mt-2">
            Go to the homepage
          </Link>
        </>
      ) : !token ? (
        <>
          <h1 className="h3 mb-3">This link is missing a piece</h1>
          <p className="text-muted">
            Please use the Unsubscribe link at the bottom of the email, or call us at (855) 213-6300.
          </p>
        </>
      ) : (
        <>
          <h1 className="h3 mb-3">Unsubscribe from GeauxPlans emails?</h1>
          <p className="text-muted">You&rsquo;ll stop getting our tips and reminders.</p>
          {state === 'error' && <div className="alert alert-danger">{error}</div>}
          <button type="button" className="btn btn-primary" disabled={state === 'busy'} onClick={unsubscribe}>
            {state === 'busy' ? 'Unsubscribing…' : 'Unsubscribe'}
          </button>
        </>
      )}
    </main>
  );
};

export default Unsubscribe;
