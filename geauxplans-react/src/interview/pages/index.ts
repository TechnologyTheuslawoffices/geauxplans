import type { PageDef } from '../engine';
import start from './start.json';
import personalInfo from './personal_info.json';
import spouseInfo from './spouse_info.json';
import planContents from './plan_contents.json';
import hcd from './hcd.json';
import executors from './executors.json';
import guardians from './guardians.json';
import dor from './dor.json';
import review from './review.json';

/** Every interview page drawn from a question list, by page key. */
export const PAGES: Record<string, PageDef> = {
  start: start as PageDef,
  personal_info: personalInfo as PageDef,
  spouse_info: spouseInfo as PageDef,
  plan_contents: planContents as PageDef,
  hcd: hcd as PageDef,
  executors: executors as PageDef,
  guardians: guardians as PageDef,
  dor: dor as PageDef,
  review: review as PageDef,
};
