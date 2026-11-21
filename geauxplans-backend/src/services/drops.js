/**
 * Time-limited discount drops.
 *
 * A drop is 10% off estate plans that is open for one full Central-time
 * calendar day and closed the next, repeating: on, off, on, off. The schedule
 * is computed from the clock rather than stored, so there is nothing to seed
 * and nothing that can drift between instances.
 *
 * The deadline is real, and that is the point of the feature. When a drop
 * closes, checkout stops granting it — create-checkout-session asks this module
 * at the moment it prices the order and never trusts the browser's word that a
 * drop is open. A visitor who misses it waits for the next one. Do not "fix" a
 * customer complaint by extending a drop past its end; a countdown that does
 * not mean what it says is a deceptive pricing claim.
 */

const DROP_PERCENT = 10;

/** Estate plan product ids a drop applies to. Not the Legal Edge Plan, not LLC SKUs. */
const DROP_PRODUCT_IDS = new Set([606, 614, 673, 676]);

const TIME_ZONE = 'America/Chicago';

/** A Central-time calendar date on which a drop is open. Every second day from here is too. */
const ANCHOR_UTC_DATE = Date.UTC(2026, 10, 14); // 2026-11-14

const DAY_MS = 24 * 60 * 60 * 1000;

const ymdFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

const offsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, timeZoneName: 'longOffset',
});

/** The Central-time calendar date containing `ms`, as a UTC-midnight timestamp for arithmetic. */
function centralDate(ms) {
  const [y, m, d] = ymdFormatter.format(new Date(ms)).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * The instant Central-time midnight begins on the given calendar date.
 *
 * The offset is sampled at 06:00 UTC, which is local 00:00 CST or 01:00 CDT —
 * before the 02:00 switch on a DST-change day, so it is the offset in force at
 * midnight itself.
 */
function centralMidnight(utcDate) {
  const label = offsetFormatter.format(new Date(utcDate + 6 * 60 * 60 * 1000));
  const match = label.match(/GMT([+-])(\d{2}):(\d{2})/);
  const offsetMinutes = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return utcDate - offsetMinutes * 60 * 1000;
}

/**
 * Where the schedule stands at `nowMs`.
 *
 * @returns {{ active: boolean, percentOff: number, endsAt: string|null,
 *             nextStartsAt: string, serverNow: string }}
 *   `endsAt` is set while a drop is open; `nextStartsAt` is always the start of
 *   the next drop after the current one.
 */
function getDropStatus(nowMs = Date.now()) {
  const today = centralDate(nowMs);
  const dayIndex = Math.round((today - ANCHOR_UTC_DATE) / DAY_MS);
  const active = ((dayIndex % 2) + 2) % 2 === 0;

  const tomorrowStart = centralMidnight(today + DAY_MS);
  return {
    active,
    percentOff: DROP_PERCENT,
    endsAt: active ? new Date(tomorrowStart).toISOString() : null,
    nextStartsAt: new Date(active ? centralMidnight(today + 2 * DAY_MS) : tomorrowStart).toISOString(),
    serverNow: new Date(nowMs).toISOString(),
  };
}

/**
 * What the open drop takes off a set of resolved checkout lines, in cents.
 * Zero when no drop is open or the cart holds no estate plan.
 */
function dropDiscountCents(lines, nowMs = Date.now()) {
  if (!getDropStatus(nowMs).active) return 0;
  const eligibleCents = lines
    .filter(l => !l.business && DROP_PRODUCT_IDS.has(l.productId))
    .reduce((sum, l) => sum + l.unitAmount, 0);
  return Math.round(eligibleCents * (DROP_PERCENT / 100));
}

module.exports = { getDropStatus, dropDiscountCents, DROP_PERCENT, DROP_PRODUCT_IDS };
