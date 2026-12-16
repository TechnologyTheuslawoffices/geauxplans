import React from 'react';
import type { PageDef } from './engine';
import { ctxFor, drawLegacy, drawList } from './parity';
import hcd from './pages/hcd.json';

/**
 * The healthcare directive page moved from hand-written JSX (POAForm's
 * renderHCDPage) to its question list. `Legacy` below is that JSX as it was,
 * copied verbatim; the page drawn from hcd.json must produce the same markup in
 * every state, so clients see no difference.
 */

type Data = {
  hcd: { life_support_option: string; client_hcds: string[] };
  spouse_hcd: { life_support_option: string; spouse_hcds: string[] };
};

const noop = () => {};

const Legacy: React.FC<{ formData: Data; isTwoPerson: boolean; step: number; principal: string; second: string }> = ({
  formData,
  isTwoPerson,
  step,
  principal,
  second,
}) => {
  const getPrincipalFullName = () => principal;
  const getSecondPersonName = () => second;
  return (
    <div className="poa-page">
      <h2>{step}. Advance Healthcare Directive</h2>
      <p className="text-muted mb-3">
        <em>Also known as a "Living Will".</em>
      </p>
      <p className="text-muted mb-3">
        A Healthcare Directive (sometimes referred to as a "Living Will") is a document that instructs your healthcare
        provider to withhold life sustaining procedures in the event two (2) physicians certify that you are in a
        terminal and irreversible condition and that your death will occur whether or not life-sustaining procedures
        are utilized or artificially prolong your life. A statement of your wishes regarding the types of medical life
        support measures you prefer to have, or have withheld if you are in a terminal condition and cannot express
        your wishes yourself. Without this legal document, your physician will spare no expense to prolong your life.
      </p>
      <p className="text-muted mb-3">
        If you wish to make that directive, you essentially have two choices: (1) to withhold all life sustaining
        procedures, including nutrition and hydration; or (2) to withhold all life-sustaining procedures, except
        nutrition and hydration. You will not be conscious or able to communicate in this end-of-life state, so
        nutrition connotes a feeding tube and hydration would be administered intravenously. You must initial next to
        your choice as indicated on the form.
      </p>
      <h4 className="mt-4 mb-3">{getPrincipalFullName()}'s Healthcare Directive.</h4>
      <p className="text-muted mb-3">
        For {getPrincipalFullName()}, select whether to withdraw life support entirely or choose which support options
        to permit:
      </p>

      <div className="mb-3">
        <label className="form-label">Life Support Preference <span className="text-danger">*</span></label>
        <select className="form-select" value={formData.hcd.life_support_option} onChange={noop}>
          <option value="">Select your preference...</option>
          <option value="WITHDRAW">WITHDRAW - withhold and remove all life support</option>
          <option value="CHOOSE">Choose all that apply from the options below:</option>
        </select>
      </div>

      {formData.hcd.life_support_option === 'CHOOSE' && (
        <div className="card mb-3">
          <div className="card-header">Specific Preferences</div>
          <div className="card-body">
            <p className="text-muted">
              Indicate which of the following specific treatments and procedures {getPrincipalFullName()} wishes to
              CONTINUE in the event two (2) physicians certify that the individual is in a terminal and irreversible
              condition and that death will occur whether or not life-sustaining procedures are utilized to
              artificially prolong their life:
            </p>
            <div className="form-check mb-2">
              <input type="checkbox" className="form-check-input" checked={formData.hcd.client_hcds.includes('Nutr')} onChange={noop} />
              <label className="form-check-label">
                <strong>Nutrition</strong>, so that food can be administered invasively
              </label>
            </div>
            <div className="form-check mb-2">
              <input type="checkbox" className="form-check-input" checked={formData.hcd.client_hcds.includes('Hydr')} onChange={noop} />
              <label className="form-check-label">
                <strong>Hydration</strong>, so that water can be administered invasively
              </label>
            </div>
          </div>
        </div>
      )}

      {isTwoPerson && (
        <>
          <hr className="my-5" />
          <h4 className="mb-3">{getSecondPersonName()}'s Healthcare Directive.</h4>
          <p className="text-muted mb-3">
            For {getSecondPersonName()}, select whether to withdraw life support entirely or choose which support
            options to permit:
          </p>

          <div className="mb-3">
            <label className="form-label">Life Support Preference <span className="text-danger">*</span></label>
            <select className="form-select" value={formData.spouse_hcd.life_support_option} onChange={noop}>
              <option value="">Select preference...</option>
              <option value="WITHDRAW">WITHDRAW - withhold and remove all life support</option>
              <option value="CHOOSE">Choose all that apply from the options below:</option>
            </select>
          </div>

          {formData.spouse_hcd.life_support_option === 'CHOOSE' && (
            <div className="card mb-3">
              <div className="card-header">Specific Preferences</div>
              <div className="card-body">
                <div className="form-check mb-2">
                  <input type="checkbox" className="form-check-input" checked={formData.spouse_hcd.spouse_hcds.includes('Nutr')} onChange={noop} />
                  <label className="form-check-label"><strong>Nutrition</strong></label>
                </div>
                <div className="form-check mb-2">
                  <input type="checkbox" className="form-check-input" checked={formData.spouse_hcd.spouse_hcds.includes('Hydr')} onChange={noop} />
                  <label className="form-check-label"><strong>Hydration</strong></label>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <div className="alert alert-success mt-4">
        <h5><i className="fas fa-check-circle me-2"></i>Review and Submit</h5>
        <p>You have completed all sections of the form. Please review your information and click "Submit Form" when ready.</p>
        <p className="mb-0"><strong>After submission, your documents will be generated and available for download.</strong></p>
      </div>
    </div>
  );
};

const STATES: [string, Data][] = [
  ['nothing chosen', { hcd: { life_support_option: '', client_hcds: [] }, spouse_hcd: { life_support_option: '', spouse_hcds: [] } }],
  ['withdraw', { hcd: { life_support_option: 'WITHDRAW', client_hcds: [] }, spouse_hcd: { life_support_option: 'WITHDRAW', spouse_hcds: [] } }],
  ['choose, both picked', { hcd: { life_support_option: 'CHOOSE', client_hcds: ['Nutr', 'Hydr'] }, spouse_hcd: { life_support_option: 'CHOOSE', spouse_hcds: ['Hydr'] } }],
  ['choose, none picked', { hcd: { life_support_option: 'CHOOSE', client_hcds: [] }, spouse_hcd: { life_support_option: 'WITHDRAW', spouse_hcds: [] } }],
];

describe('healthcare directive page from hcd.json', () => {
  for (const twoPerson of [false, true]) {
    for (const [name, data] of STATES) {
      it(`matches the hand-written page (${twoPerson ? 'two people' : 'one person'}, ${name})`, () => {
        const legacy = drawLegacy(
          <Legacy formData={data} isTwoPerson={twoPerson} step={9} principal="John Michael Smith" second="Mary" />
        );
        const people = {
          personal_info: { first_name: 'John', middle_name: 'Michael', surname: 'Smith' },
          spouse_info: { first_name: 'Mary' },
        };
        const fromList = drawList(
          hcd as PageDef,
          ctxFor({ ...data, ...people }, twoPerson ? 'willBasedEstatePlan2Person' : 'willBasedEstatePlan', { step: 9 })
        );
        expect(fromList).toBe(legacy);
      });
    }
  }

  it('writes answers to the same places the old page did', () => {
    const def = hcd as PageDef;
    const fields = JSON.stringify(def).match(/"field":"[^"]+"/g);
    expect(fields).toEqual([
      '"field":"hcd.life_support_option"',
      '"field":"hcd.life_support_option"',
      '"field":"hcd.client_hcds"',
      '"field":"spouse_hcd.life_support_option"',
      '"field":"spouse_hcd.life_support_option"',
      '"field":"spouse_hcd.spouse_hcds"',
    ]);
  });
});
