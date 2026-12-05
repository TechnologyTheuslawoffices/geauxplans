import React, { useState } from 'react';
import { submitLead } from '../services/leads';

/**
 * "Email me a reminder" box in a Fill Now intro. The email goes to /api/leads
 * as `fill_now_started`, which Keap keys the finish-your-plan sequence on, so
 * a visitor who leaves partway can be brought back.
 */

const SENT_KEY = 'gp_fill_now_reminder';

function alreadySent(): boolean {
  try {
    return window.localStorage.getItem(SENT_KEY) === '1';
  } catch {
    return false;
  }
}

interface FillNowReminderProps {
  /** Fill Now plan slug, e.g. 'will'. */
  plan: string;
  couple: boolean;
}

const FillNowReminder: React.FC<FillNowReminderProps> = ({ plan, couple }) => {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>(() => (alreadySent() ? 'sent' : 'idle'));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setStatus('error');
      return;
    }
    setStatus('sending');
    const res = await submitLead({
      source: 'fill_now_started',
      email: email.trim(),
      details: { plan, people: couple ? '2' : '1' },
    });
    if (res.success) {
      setStatus('sent');
      try {
        window.localStorage.setItem(SENT_KEY, '1');
      } catch {
        // Only hides the box next time; nothing lost.
      }
    } else {
      setStatus('error');
    }
  };

  if (status === 'sent') {
    return <div className="fill-now-saved">Your answers are kept on this device. We&rsquo;ll email you a reminder to finish.</div>;
  }

  return (
    <form className="fill-now-reminder" onSubmit={submit}>
      <label htmlFor="fill-now-reminder-email">
        Your answers are kept on this device. Want a reminder to finish?
      </label>
      <div className="fill-now-reminder-row">
        <input
          id="fill-now-reminder-email"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={e => { setEmail(e.target.value); if (status === 'error') setStatus('idle'); }}
          autoComplete="email"
        />
        <button type="submit" disabled={status === 'sending'}>
          {status === 'sending' ? 'Sending…' : 'Email me'}
        </button>
      </div>
      {status === 'error' && <span className="fill-now-reminder-error">Please enter a valid email address.</span>}
    </form>
  );
};

export default FillNowReminder;
