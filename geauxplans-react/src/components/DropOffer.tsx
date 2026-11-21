import React, { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import '../styles/drop-offer.css';

/**
 * The checkout countdown for a time-limited discount drop.
 *
 * Display only: the backend decides at payment time whether an order gets the
 * drop (geauxplans-backend src/services/drops.js), so nothing here can grant a
 * discount. The countdown runs against the server's clock, corrected for the
 * visitor's skew, so changing the computer's time shows the real deadline.
 */

/** Estate plans the drop covers. Must match DROP_PRODUCT_IDS in the backend. */
export const DROP_PRODUCT_IDS = new Set([606, 614, 673, 676]);

interface DropStatus {
  active: boolean;
  percentOff: number;
  endsAt: string | null;
  nextStartsAt: string;
  serverNow: string;
}

export interface DropState {
  status: DropStatus | null;
  /** Milliseconds left until the drop ends (open) or the next one starts (closed). */
  remainingMs: number;
}

export function useDrop(): DropState {
  const [status, setStatus] = useState<DropStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const skewMs = useRef(0);
  const fetching = useRef(false);

  const load = React.useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res = await api.get<DropStatus>('/drops/current');
      if (res.success && res.data) {
        skewMs.current = new Date(res.data.serverNow).getTime() - Date.now();
        setStatus(res.data);
      }
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [load]);

  const serverNow = now + skewMs.current;
  const target = status ? new Date(status.active ? status.endsAt! : status.nextStartsAt).getTime() : 0;
  const remainingMs = status ? Math.max(0, target - serverNow) : 0;

  // At the boundary, ask the server what happens next rather than flipping the
  // state locally; it is the authority on whether the drop is still open.
  useEffect(() => {
    if (status && remainingMs === 0) load();
  }, [status, remainingMs, load]);

  return { status, remainingMs };
}

/** Dollars the open drop takes off these cart lines; 0 when closed. Mirrors the backend's rounding. */
export function dropDiscount(drop: DropState, items: { productId: number; price: number }[]): number {
  if (!drop.status?.active || drop.remainingMs === 0) return 0;
  const eligibleCents = items
    .filter(i => DROP_PRODUCT_IDS.has(Number(i.productId)))
    .reduce((sum, i) => sum + Math.round(i.price * 100), 0);
  return Math.round(eligibleCents * (drop.status.percentOff / 100)) / 100;
}

function parts(ms: number) {
  const total = Math.floor(ms / 1000);
  return [
    { value: Math.floor(total / 3600), label: 'hrs' },
    { value: Math.floor((total % 3600) / 60), label: 'min' },
    { value: total % 60, label: 'sec' },
  ];
}

const Clock: React.FC<{ ms: number }> = ({ ms }) => (
  <div className="drop-clock" role="timer" aria-live="off">
    {parts(ms).map((p, i) => (
      <React.Fragment key={p.label}>
        {i > 0 && <span className="drop-clock-sep">:</span>}
        <span className="drop-clock-unit">
          <span className="drop-clock-num">{String(p.value).padStart(2, '0')}</span>
          <span className="drop-clock-label">{p.label}</span>
        </span>
      </React.Fragment>
    ))}
  </div>
);

interface DropBannerProps {
  drop: DropState;
  /** Whether the cart holds an estate plan the drop covers. */
  eligible: boolean;
  /** Whether a typed coupon/referral saves more than the drop, so the drop is not what is applied. */
  outdone: boolean;
}

export const DropBanner: React.FC<DropBannerProps> = ({ drop, eligible, outdone }) => {
  const { status, remainingMs } = drop;
  if (!status || !eligible) return null;

  if (status.active && remainingMs > 0) {
    return (
      <div className="drop-banner is-open">
        <div className="drop-banner-text">
          <span className="drop-eyebrow">Time-Limited Offer</span>
          <strong>{status.percentOff}% off your estate plan</strong>
          <span className="drop-note">
            {outdone
              ? 'Your code saves you more, so we applied that instead.'
              : 'Applied below. When the timer hits zero, this offer is gone.'}
          </span>
        </div>
        <Clock ms={remainingMs} />
      </div>
    );
  }

  return (
    <div className="drop-banner is-closed">
      <div className="drop-banner-text">
        <span className="drop-eyebrow">Offer ended</span>
        <strong>The next {status.percentOff}% drop opens in</strong>
      </div>
      <Clock ms={remainingMs} />
    </div>
  );
};
