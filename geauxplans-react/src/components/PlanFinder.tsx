import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Illustration, IllustrationName, TallChevron } from './Illustrations';
import '../styles/plan-finder.css';

// A yes/no question flow presented one question at a time: square answer
// tiles, hairline chevrons to page back and forth, a drawing for each
// question, and a segmented progress bar. Each page supplies its own question
// graph, so the homepage and /estate-planning keep their separate branching.

export type FinderNext<R> = { to: string } | { result: R };

export interface FinderQuestion<R> {
  title: string;
  /** Shown under the panel as "Why are we asking this?" */
  why: string;
  illustration: IllustrationName;
  /** Extra context rendered under the title, for questions that need it. */
  detail?: React.ReactNode;
  yesLabel?: string;
  noLabel?: string;
  yes: FinderNext<R>;
  no: FinderNext<R>;
}

interface PlanFinderProps<R> {
  questions: Record<string, FinderQuestion<R>>;
  start: string;
  renderResult: (result: R, answers: Record<string, boolean>, restart: () => void) => React.ReactNode;
  id?: string;
}

// Pause between picking a tile and moving on, so the selection registers.
const ADVANCE_DELAY_MS = 280;

function PlanFinder<R>({ questions, start, renderResult, id }: PlanFinderProps<R>) {
  const [path, setPath] = useState<string[]>([start]);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<{ value: R } | null>(null);
  const [direction, setDirection] = useState<'fwd' | 'back'>('fwd');
  const advanceTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  // Questions still to come on the longest branch from each question
  // (inclusive). Lets the progress bar size itself to the branch actually being
  // taken instead of jumping when a short branch ends early.
  const remaining = useMemo(() => {
    const memo: Record<string, number> = {};
    const walk = (key: string): number => {
      if (memo[key] !== undefined) return memo[key];
      const q = questions[key];
      const depth = (next: FinderNext<R>) => ('to' in next ? walk(next.to) : 0);
      memo[key] = 1 + Math.max(depth(q.yes), depth(q.no));
      return memo[key];
    };
    Object.keys(questions).forEach(walk);
    return memo;
  }, [questions]);

  const currentKey = path[path.length - 1];
  const current = questions[currentKey];
  const answered = answers[currentKey];

  const follow = (next: FinderNext<R>) => {
    setDirection('fwd');
    if ('to' in next) setPath((p) => [...p, next.to]);
    else setResult({ value: next.result });
  };

  const choose = (value: boolean) => {
    window.clearTimeout(advanceTimer.current);
    setAnswers((a) => ({ ...a, [currentKey]: value }));
    advanceTimer.current = window.setTimeout(
      () => follow(value ? current.yes : current.no),
      ADVANCE_DELAY_MS
    );
  };

  const goBack = () => {
    window.clearTimeout(advanceTimer.current);
    setDirection('back');
    if (result) setResult(null);
    else if (path.length > 1) setPath((p) => p.slice(0, -1));
  };

  const goForward = () => {
    if (answered === undefined || result) return;
    follow(answered ? current.yes : current.no);
  };

  const restart = () => {
    window.clearTimeout(advanceTimer.current);
    setDirection('back');
    setPath([start]);
    setAnswers({});
    setResult(null);
  };

  const canGoBack = !!result || path.length > 1;
  const canGoForward = !result && answered !== undefined;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('a, input, select, textarea')) return;
    if (e.key === 'ArrowLeft' && canGoBack) goBack();
    if (e.key === 'ArrowRight' && canGoForward) goForward();
  };

  const total = path.length - 1 + remaining[currentKey];
  const doneCount = result ? total : path.length - 1;
  const stepKey = result ? 'result' : `${currentKey}-${path.length}`;

  return (
    <div className="pf" id={id} onKeyDown={onKeyDown}>
      <div className="pf-panel">
        <button
          type="button"
          className={`pf-nav pf-nav-left ${canGoBack ? '' : 'is-hidden'}`}
          onClick={goBack}
          aria-label="Previous question"
          tabIndex={canGoBack ? 0 : -1}
        >
          <TallChevron dir="left" />
        </button>

        <div key={stepKey} className={`pf-stage pf-enter-${direction}`}>
          {result ? (
            <div className="pf-result">{renderResult(result.value, answers, restart)}</div>
          ) : (
            <>
              <h2 className="pf-question" aria-live="polite">{current.title}</h2>
              {current.detail && <div className="pf-detail">{current.detail}</div>}
              <div className="pf-tiles" role="group" aria-label={current.title}>
                {([true, false] as const).map((value) => (
                  <button
                    key={String(value)}
                    type="button"
                    className={`pf-tile ${answered === value ? 'is-selected' : ''}`}
                    aria-pressed={answered === value}
                    onClick={() => choose(value)}
                  >
                    {value ? current.yesLabel || 'Yes' : current.noLabel || 'No'}
                  </button>
                ))}
              </div>
              <Illustration name={current.illustration} className="pf-illustration" />
            </>
          )}
        </div>

        <button
          type="button"
          className={`pf-nav pf-nav-right ${canGoForward ? '' : 'is-hidden'}`}
          onClick={goForward}
          aria-label="Next question"
          tabIndex={canGoForward ? 0 : -1}
        >
          <TallChevron dir="right" />
        </button>

        <div
          className="pf-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={doneCount}
          aria-label="Questions answered"
        >
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={`pf-seg ${i < doneCount ? 'is-done' : ''} ${i === doneCount && !result ? 'is-current' : ''}`}
            />
          ))}
        </div>
      </div>

      {!result && (
        <div key={`why-${stepKey}`} className="pf-why">
          <h3>Why are we asking this?</h3>
          <p>{current.why}</p>
        </div>
      )}
    </div>
  );
}

export default PlanFinder;
