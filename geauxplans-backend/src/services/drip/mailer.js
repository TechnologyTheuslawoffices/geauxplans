/**
 * Sends one drip email through Resend (https://resend.com), plain HTTPS, no SDK.
 *
 * Env:
 *   RESEND_API_KEY   required to send
 *   DRIP_FROM        e.g. "GeauxPlans <hello@geauxplans.com>" (domain verified in Resend)
 *   DRIP_REPLY_TO    optional
 */

const TIMEOUT_MS = 10000;

function mailerConfigured() {
  return !!(process.env.RESEND_API_KEY && process.env.DRIP_FROM);
}

/**
 * Returns { ok: true, id } or { ok: false, error, retry }. Never throws.
 * retry is true for a timeout, a rate limit or a Resend outage; a rejected
 * address or bad request is final.
 * oneClickUrl: the RFC 8058 one-click unsubscribe endpoint (POST).
 */
async function sendEmail({ to, subject, html, text, oneClickUrl, idempotencyKey }) {
  if (!mailerConfigured()) return { ok: false, error: 'Email sending is not configured (RESEND_API_KEY, DRIP_FROM)' };
  const headers = {
    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey.slice(0, 256);
  const body = {
    from: process.env.DRIP_FROM,
    to: [to],
    subject,
    html,
    text,
    headers: oneClickUrl
      ? { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
      : undefined,
  };
  if (process.env.DRIP_REPLY_TO) body.reply_to = process.env.DRIP_REPLY_TO;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: `Resend ${res.status}: ${data.message || data.name || 'error'}`,
        retry: res.status === 429 || res.status >= 500,
      };
    }
    return { ok: true, id: data.id || null };
  } catch (err) {
    return { ok: false, error: err.message, retry: true };
  }
}

module.exports = { sendEmail, mailerConfigured };
