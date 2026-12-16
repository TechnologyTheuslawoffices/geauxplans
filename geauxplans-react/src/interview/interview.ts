import interview from './interview.json';
import { buildDefaults, setAnswer, test, TOP } from './engine';
import { PAGES } from './pages';
import type { Cond, InterviewContext } from './engine';

/**
 * The interview as a whole (interview.json): which pages each plan shows and in
 * what order, the progress-bar page names, how steps are numbered, answers no
 * page asks, and answers set by the plan itself (e.g. married).
 */

export interface Plan {
  title: string;
  pages: string[];
  planType: string;
}

interface InterviewDef {
  plans: Record<string, Plan>;
  pageNames: Record<string, string>;
  pageNamesWhen: { when: Cond; names: Record<string, string> }[];
  /** Pages numbered as part of another page's step (they get its number). */
  stepSharedWith: Record<string, string>;
  answers: Record<string, unknown>;
  planAnswers: { field: string; when: Cond; value: unknown; otherwise: unknown }[];
}

export const INTERVIEW = interview as InterviewDef;
export const PLANS = INTERVIEW.plans;

/** Plan facts only — conditions here test flags, never answers. */
const planEnv = (formType: string) => ({ ctx: { data: {}, formType } as unknown as InterviewContext, scope: TOP });

/** The step number a page shows on this plan (0 if the plan has no such page). */
export function stepNumber(formType: string, page: string): number {
  const pages = (PLANS[formType] || PLANS.powerOfAttorneyForm).pages;
  const shared = INTERVIEW.stepSharedWith;
  const numbered = pages.filter((p) => !(p in shared));
  const idx = numbered.indexOf(shared[page] || page);
  return idx >= 0 ? idx + 1 : 0;
}

/** The page's name in the progress bar. */
export function pageName(formType: string, page: string): string {
  for (const rule of INTERVIEW.pageNamesWhen) {
    if (page in rule.names && test(rule.when, planEnv(formType))) return rule.names[page];
  }
  return INTERVIEW.pageNames[page] || page;
}

/** Answers the plan decides (e.g. married on two-person will and trust plans). */
export function applyPlanAnswers<T>(data: T, formType: string): T {
  let next: any = data;
  for (const rule of INTERVIEW.planAnswers) {
    next = setAnswer(next, rule.field, test(rule.when, planEnv(formType)) ? rule.value : rule.otherwise);
  }
  return next;
}

/** The answers a new interview starts with: every list's starting answers plus interview.json `answers`. */
export function startingAnswers(): any {
  let data = buildDefaults(Object.values(PAGES));
  for (const [field, value] of Object.entries(INTERVIEW.answers)) data = setAnswer(data, field, value);
  return data;
}
