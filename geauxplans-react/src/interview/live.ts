import api from '../services/api';
import type { PageDef } from './engine';
import { INTERVIEW } from './interview';
import { PAGES } from './pages';
import { refreshStartingAnswers } from './formData';

/**
 * The interview staff made live in the Interview Designer replaces the lists
 * shipped with the app. The client form waits for this (at most a few seconds)
 * before it starts; with nothing live, or the server unreachable, the built-in
 * lists stay.
 */

export interface InterviewContent {
  interview: typeof INTERVIEW;
  pages: Record<string, PageDef>;
}

/** The lists shipped with the app, copied before anything replaces them. */
export const BUILT_IN: InterviewContent = JSON.parse(JSON.stringify({ interview: INTERVIEW, pages: PAGES }));

let applied: number | null = null;

/** Swap the interview in place: every module reading PAGES / INTERVIEW sees the new lists. */
export function applyInterview(content: InterviewContent, version: number | null) {
  for (const key of Object.keys(PAGES)) delete PAGES[key];
  Object.assign(PAGES, JSON.parse(JSON.stringify(content.pages)));
  const next = JSON.parse(JSON.stringify(content.interview));
  // PLANS / FORM_TYPES point at INTERVIEW.plans: refill that object rather than replace it.
  const plans = INTERVIEW.plans;
  for (const key of Object.keys(plans)) delete plans[key];
  Object.assign(plans, next.plans);
  for (const key of Object.keys(INTERVIEW)) if (key !== 'plans') delete (INTERVIEW as any)[key];
  Object.assign(INTERVIEW, { ...next, plans });
  refreshStartingAnswers();
  applied = version;
}

let loading: Promise<void> | null = null;

/** Load the live interview once per visit (gives up after 4 seconds). */
export function loadLiveInterview(): Promise<void> {
  if (!loading) {
    const fetchLive = api
      .get<{ version: number; content: InterviewContent } | null>('/interview/live')
      .then((res) => {
        const live = res.success ? res.data : null;
        if (live && live.version !== applied) applyInterview(live.content, live.version);
      })
      .catch(() => undefined);
    loading = Promise.race([fetchLive, new Promise<void>((r) => setTimeout(r, 4000))]);
  }
  return loading;
}
