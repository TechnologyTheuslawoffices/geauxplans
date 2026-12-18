/**
 * The nurture sequences (docs/nurture-funnel.md, sections 3 and 6).
 *
 * Step delays are counted from the start of the sequence (or, for a repeating
 * sequence, from the start of the current cycle). `window` is the Central-time
 * hours a step may go out in; outside them it waits for the next opening.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const DAYTIME = { from: 8, to: 20 }; // 8 am – 8 pm Central

const ESTATE_PRODUCTS = [614, 673, 676];
const LEGAL_EDGE = 1367;

const FILL_NOW_BRANCHES = {
  will: { plan_name: 'will', plan_url: 'https://geauxplans.com/fill-now/will' },
  trust: { plan_name: 'living trust', plan_url: 'https://geauxplans.com/fill-now/trust' },
  'power-of-attorney': { plan_name: 'powers of attorney', plan_url: 'https://geauxplans.com/fill-now/power-of-attorney' },
};

const SEQUENCES = {
  gp_starter_kit_nurture: {
    name: 'Starter Kit nurture',
    reentry: 'never',
    steps: [
      { id: 'A1', delay: 0, template: 'gp_a1_starter_kit', window: DAYTIME },
      { id: 'A2', delay: 2 * DAY, template: 'gp_a2_tutor', window: DAYTIME },
      { id: 'A3', delay: 4 * DAY, template: 'gp_a3_forced_heirship', window: DAYTIME },
      { id: 'A4', delay: 7 * DAY, template: 'gp_a4_watch_it_fill', window: DAYTIME },
      { id: 'A5', delay: 10 * DAY, template: 'gp_a5_will_or_trust', window: DAYTIME },
      { id: 'A6', delay: 14 * DAY, template: 'gp_a6_discount', window: DAYTIME },
    ],
  },
  gp_finish_your_plan: {
    name: 'Finish your plan',
    reentry: 'per_branch',
    branches: FILL_NOW_BRANCHES,
    defaultBranch: 'will',
    steps: [
      { id: 'B1', delay: 1 * HOUR, template: 'gp_b1_waiting' },
      { id: 'B2', delay: 1 * DAY, template: 'gp_b2_closer', window: DAYTIME },
      { id: 'B3', delay: 3 * DAY, template: 'gp_b3_discount', window: DAYTIME },
    ],
  },
  gp_legal_edge_annual_review: {
    name: 'Legal Edge annual review',
    reentry: 'after_stop',
    repeatEvery: 365 * DAY,
    steps: [
      { id: 'C1', delay: 335 * DAY, template: 'gp_c1_annual_review', window: DAYTIME },
      { id: 'C2', delay: 365 * DAY, template: 'gp_c2_review_reminder', window: DAYTIME },
    ],
  },
};

module.exports = { SEQUENCES, ESTATE_PRODUCTS, LEGAL_EDGE, FILL_NOW_BRANCHES, HOUR, DAY };
