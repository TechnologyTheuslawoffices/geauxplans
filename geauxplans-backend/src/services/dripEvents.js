/**
 * Events for the GeauxCounsel drip engine (docs/nurture-funnel.md).
 *
 * POSTs `{ event, ...payload, occurredAt }` to DRIP_ENGINE_URL. Until that is
 * set, events are only logged, so callers can emit them now and the engine is
 * switched on by configuration alone.
 *
 * Best-effort, like the Keap sync: a drip-engine outage must never fail a
 * signup, an order or a webhook. Never throws.
 */

const TIMEOUT_MS = 5000;

async function emitDripEvent(event, payload = {}) {
  const body = { event, ...payload, occurredAt: new Date().toISOString() };
  const url = process.env.DRIP_ENGINE_URL;
  if (!url) {
    console.log(`Drip event (engine not configured): ${event}`);
    return { success: false, skipped: true };
  }
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.DRIP_ENGINE_TOKEN) headers.Authorization = `Bearer ${process.env.DRIP_ENGINE_TOKEN}`;
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`Drip event ${event} failed: HTTP ${response.status}`);
      return { success: false };
    }
    return { success: true };
  } catch (err) {
    console.error(`Drip event ${event} threw: ${err.message}`);
    return { success: false };
  }
}

module.exports = { emitDripEvent };
