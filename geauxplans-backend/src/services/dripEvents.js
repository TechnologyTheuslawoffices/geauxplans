/**
 * Funnel events for the drip engine (services/drip/engine.js,
 * docs/nurture-funnel.md).
 *
 * Best-effort, like the Keap sync: a drip-engine failure must never fail a
 * signup, an order or a webhook. Never throws.
 */

const engine = require('./drip/engine');

async function emitDripEvent(event, payload = {}) {
  try {
    return await engine.recordEvent(event, payload);
  } catch (err) {
    console.error(`Drip event ${event} threw: ${err.message}`);
    return { error: err.message };
  }
}

module.exports = { emitDripEvent };
