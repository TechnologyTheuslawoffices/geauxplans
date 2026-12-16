import { PLANS, applyPlanAnswers, pageName, stepNumber } from './interview';

/** The rules interview.json replaced, as the form had them. */
const oldStep = (pages: string[], pageKey: string) => {
  const key = pageKey === 'children' || pageKey === 'spouse_info' ? 'personal_info' : pageKey;
  const numbered = pages.filter((p) => p !== 'spouse_info' && p !== 'children');
  const idx = numbered.indexOf(key);
  return idx >= 0 ? idx + 1 : 0;
};
const oldMarried = (formType: string) => (formType.includes('powerOfAttorney') ? false : formType.includes('2Person'));

describe('interview.json', () => {
  it('has the eight plans', () => {
    expect(Object.keys(PLANS)).toHaveLength(8);
  });

  for (const [formType, plan] of Object.entries(PLANS)) {
    it(`numbers steps as before (${formType})`, () => {
      for (const page of [...plan.pages, 'not_a_page']) expect(stepNumber(formType, page)).toBe(oldStep(plan.pages, page));
    });
    it(`sets married as before (${formType})`, () => {
      expect(applyPlanAnswers({ married: 'x', other: 1 }, formType)).toEqual({ married: oldMarried(formType), other: 1 });
    });
  }

  it('names pages in the progress bar', () => {
    expect(pageName('powerOfAttorneyForm2Person', 'spouse_info')).toBe('Principal 2');
    expect(pageName('willBasedEstatePlan2Person', 'spouse_info')).toBe('Second Person');
    expect(pageName('willBasedEstatePlan', 'fpoa')).toBe('FPOA');
    expect(pageName('willBasedEstatePlan', 'mystery')).toBe('mystery');
  });
});
