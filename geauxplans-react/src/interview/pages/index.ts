import type { PageDef } from '../engine';
import start from './start.json';
import personalInfo from './personal_info.json';
import spouseInfo from './spouse_info.json';
import planContents from './plan_contents.json';
import hcd from './hcd.json';
import fpoa from './fpoa.json';
import hcpoa from './hcpoa.json';
import agents from './agents.json';
import children from './children.json';
import executors from './executors.json';
import guardians from './guardians.json';
import dor from './dor.json';
import review from './review.json';
import rlt from './rlt.json';
import willDistribution from './will_distribution.json';
import childrenTrusts from './children_trusts.json';

/** Every interview page drawn from a question list, by page key. */
export const PAGES: Record<string, PageDef> = {
  start: start as PageDef,
  personal_info: personalInfo as PageDef,
  spouse_info: spouseInfo as PageDef,
  plan_contents: planContents as PageDef,
  hcd: hcd as PageDef,
  fpoa: fpoa as PageDef,
  hcpoa: hcpoa as PageDef,
  agents: agents as PageDef,
  children: children as PageDef,
  executors: executors as PageDef,
  guardians: guardians as PageDef,
  dor: dor as PageDef,
  review: review as PageDef,
  rlt: rlt as PageDef,
  will_distribution: willDistribution as PageDef,
  children_trusts: childrenTrusts as PageDef,
};
