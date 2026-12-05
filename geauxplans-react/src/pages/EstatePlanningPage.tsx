import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PurchaseModal from '../components/PurchaseModal';
import PlanFinder, { FinderQuestion } from '../components/PlanFinder';
import { Chevron, Illustration, IllustrationName } from '../components/Illustrations';
import { useScrollReveal } from '../utils/useScrollReveal';
import { scrollToSection } from '../utils/scrollToSection';
import '../styles/estate-planning-page.css';

interface Product {
  id: number;
  name: string;
  price: number;
  slug: string;
  illustration: IllustrationName;
}

const PRODUCTS: Record<'POA_SUPPLEMENT' | 'WILL_BASED' | 'TRUST_BASED', Product> = {
  POA_SUPPLEMENT: { id: 614, name: 'Power of Attorney Supplement', price: 99, slug: '/power-of-attorney-plan', illustration: 'heart' },
  WILL_BASED: { id: 673, name: 'Will-Based Estate Plan', price: 199, slug: '/will-based-estate-plan', illustration: 'will' },
  TRUST_BASED: { id: 676, name: 'Trust-Based Estate Plan', price: 399, slug: '/trust-based-estate-plan', illustration: 'shield' },
};

// 'advice' = the answers don't fit a packaged plan; point them to the firm.
type Outcome = Product | 'advice';

// GeauxPlans only serves Louisiana, so the quiz does not ask for a state.
const QUESTIONS: Record<string, FinderQuestion<Outcome>> = {
  married: {
    title: 'Are you married?',
    why: 'Married couples can plan together. Your answer decides whether we price a plan for one person or for a couple.',
    illustration: 'rings',
    yes: { to: 'planForDeath' },
    no: { to: 'planForDeath' },
  },
  planForDeath: {
    title: 'Do you want to plan for what happens when you die?',
    why: 'You get to decide who’s in control after you die, who gets your assets and when, and who cares for your children.',
    illustration: 'will',
    yes: { to: 'realEstate' },
    no: { to: 'incapacity' },
  },
  realEstate: {
    title: 'Do you own any real estate in Louisiana?',
    why: 'Louisiana real estate generally has to pass through probate, which affects how your estate should be structured.',
    illustration: 'house',
    yes: { to: 'avoidProbate' },
    no: { to: 'assets' },
  },
  avoidProbate: {
    title: 'Do you want to avoid probate with a Living Trust?',
    detail: <p>Probate will be required in Louisiana. Transferring your assets to a Living Trust is a bit more work, and GeauxPlans can walk you through it step by step.</p>,
    why: 'A Living Trust lets your property pass to your family without the time, cost, and public record of probate court.',
    illustration: 'shield',
    yes: { result: PRODUCTS.TRUST_BASED },
    no: { result: PRODUCTS.WILL_BASED },
  },
  assets: {
    title: 'Do you own probate assets worth more than $200,000?',
    why: 'Probate assets don’t include life insurance or annuity proceeds (unless your estate is the beneficiary), retirement assets, usufruct or life estate property, or other assets with named beneficiaries such as pay-on-death accounts.',
    illustration: 'coins',
    yes: { result: PRODUCTS.TRUST_BASED },
    no: { result: PRODUCTS.WILL_BASED },
  },
  incapacity: {
    title: 'If you lose capacity, do you want someone you trust to make decisions for you?',
    detail: <p>Accidents, injuries, medical conditions, or degenerative diseases can keep you from acting on your own behalf, whether temporarily or permanently.</p>,
    why: 'Someone should be able to pay your bills, consent to medical procedures, make care arrangements, and access your health information if you can’t.',
    illustration: 'heart',
    yes: { result: PRODUCTS.POA_SUPPLEMENT },
    no: { to: 'authorityForOther' },
  },
  authorityForOther: {
    title: 'Do you need authority to make decisions for another person?',
    why: 'A college student who is no longer a minor, or an aging parent, may need help with financial or medical decisions, and you need legal authority to give it.',
    illustration: 'people',
    yes: { result: PRODUCTS.POA_SUPPLEMENT },
    no: { to: 'privacy' },
  },
  privacy: {
    title: 'Do you want privacy or more control over your assets during life?',
    detail: (
      <ul>
        <li>Minimize public records about your personal assets</li>
        <li>Shield information from creditors or predators</li>
        <li>Keep assets separate in the event of a second marriage</li>
      </ul>
    ),
    why: 'A trust keeps your assets out of public court records and gives you more control over how they are held and passed on.',
    illustration: 'lock',
    yes: { result: PRODUCTS.TRUST_BASED },
    no: { result: 'advice' },
  },
};

const PLANS: {
  id: string;
  productId: number;
  priceSolo: number;
  priceCouple: number;
  price: string;
  name: string;
  description: string;
  /** Shown as a bullet list under the description. */
  includes?: string[];
  link: string;
  illustration: IllustrationName;
}[] = [
  {
    id: 'poa',
    productId: 614,
    priceSolo: 99,
    priceCouple: 149,
    price: 'From $99',
    name: 'Power of Attorney Plan',
    description: 'The Power of Attorney Supplement to your estate plan is well suited for families with a young adult child or student, or with an aging parent or family member so you can help them.',
    link: '/power-of-attorney-plan',
    illustration: 'heart',
  },
  {
    id: 'trust',
    productId: 676,
    priceSolo: 399,
    priceCouple: 599,
    price: 'From $399',
    name: 'Trust-Based Estate Plan',
    description: 'The Trust-Based Estate Plan includes:',
    includes: [
      'Revocable Living Trust',
      'Pourover Will',
      'Financial Power of Attorney',
      'Medical Power of Attorney',
      'Advance Healthcare Directive (a/k/a "Living Will")',
      'Tutor for your minor children',
    ],
    link: '/trust-based-estate-plan',
    illustration: 'shield',
  },
  {
    id: 'will',
    productId: 673,
    priceSolo: 199,
    priceCouple: 299,
    price: 'From $199',
    name: 'Will-Based Estate Plan',
    description: 'The Will-Based Estate Plan includes:',
    includes: [
      'Last Will and Testament',
      'Financial Power of Attorney',
      'Medical Power of Attorney',
      'Advance Healthcare Directive (a/k/a "Living Will")',
      'Tutor for your minor children',
    ],
    link: '/will-based-estate-plan',
    illustration: 'will',
  },
];

const EstatePlanningPage: React.FC = () => {
  const navigate = useNavigate();
  const [modalProduct, setModalProduct] = useState<{
    id: number;
    name: string;
    description: string;
    includes?: string[];
    priceSolo: number;
    priceCouple: number;
  } | null>(null);

  useScrollReveal();

  // Opens a plan's purchase popup, where the visitor picks one or two people.
  const openPlan = (productId: number) => {
    const plan = PLANS.find(p => p.productId === productId);
    if (plan) {
      setModalProduct({
        id: plan.productId,
        name: plan.name,
        description: plan.description,
        includes: plan.includes,
        priceSolo: plan.priceSolo,
        priceCouple: plan.priceCouple,
      });
    }
  };

  const handleGetStarted = (product: Product, isMarried: boolean) => {
    navigate(`/checkout?product=${product.id}&type=${isMarried ? '2person' : 'solo'}`);
  };

  const renderResult = (outcome: Outcome, answers: Record<string, boolean>, restart: () => void) => {
    if (outcome === 'advice') {
      return (
        <>
          <p className="pf-result-eyebrow">Let’s talk</p>
          <h2>It sounds like you need some advice</h2>
          <div className="pf-result-card">
            <Illustration name="scales" />
            <p>
              GeauxPlans is owned and administered by an estate planning law firm. If you have
              questions or would like a complimentary consultation, please submit your inquiry.
            </p>
          </div>
          <div className="pf-result-actions">
            <Link to="/contact" className="gx-pill">Submit your inquiry <Chevron /></Link>
            <button type="button" className="pf-link-btn" onClick={restart}>Start over</button>
          </div>
        </>
      );
    }
    return (
      <>
        <p className="pf-result-eyebrow">Great news</p>
        <h2>We’ve got you covered</h2>
        <div className="pf-result-card">
          <Illustration name={outcome.illustration} />
          <div>
            <h3>{outcome.name}</h3>
            <div className="pf-result-price">${outcome.price}</div>
            <Link to={outcome.slug} className="gx-card-link">Read more about this plan <Chevron /></Link>
          </div>
        </div>
        <div className="pf-result-actions">
          <button
            type="button"
            className="gx-pill"
            onClick={() => handleGetStarted(outcome, answers.married === true)}
          >
            Get started <Chevron />
          </button>
          <button type="button" className="pf-link-btn" onClick={restart}>Start over</button>
        </div>
      </>
    );
  };

  return (
    <main className="estate-planning-page-main">
      {/* Find the right plan */}
      <section className="epp-hero" id="find-your-plan">
        <div className="container">
          <div className="epp-hero-head">
            <p className="gx-eyebrow gx-rise">Louisiana Estate Planning</p>
            <h1 className="gx-display gx-rise gx-rise-d1">Find the right plan.</h1>
            <p className="gx-lede gx-rise gx-rise-d2">
              Protecting everything you own and everyone you love has never been so simple.
              Answer a few questions for a short path to the plan that works for you, with
              plans starting at <strong>$99</strong>.
            </p>
            <p className="gx-lede gx-rise gx-rise-d3">Already know what you want?</p>
            <div className="gx-pill-row gx-rise gx-rise-d3">
              <button type="button" className="gx-pill" onClick={() => openPlan(673)}>Continue with Will <Chevron /></button>
              <button type="button" className="gx-pill" onClick={() => openPlan(676)}>Continue with Trust <Chevron /></button>
              <button type="button" className="gx-pill is-outline" onClick={() => scrollToSection('plans')}>
                View all plans <Chevron dir="down" />
              </button>
            </div>
          </div>
          <div className="gx-rise gx-rise-d4">
            <PlanFinder questions={QUESTIONS} start="married" renderResult={renderResult} />
          </div>
        </div>
      </section>

      {/* Process Section - 3 Steps */}
      <section className="epp-process">
        <div className="container">
          <div className="gx-rule-label reveal">How it works</div>
          <div className="epp-process-header reveal">
            <h2 className="gx-display">The simplest process</h2>
            <p className="gx-lede"><em>Quick, affordable and can be completed in 3 easy steps!</em></p>
          </div>

          <div className="gx-steps">
            <div className="gx-step reveal reveal-d1">
              <Illustration name="signpost" />
              <span className="gx-step-num">STEP 1</span>
              <h3>Choose your plan</h3>
              <p>Choose your Estate Plan among the available options and submit payment online.</p>
            </div>
            <div className="gx-step reveal reveal-d2">
              <Illustration name="clipboard" />
              <span className="gx-step-num">STEP 2</span>
              <h3>Complete the interview</h3>
              <p>Complete the GeauxPlans interview online. This should take no more than 30 minutes! It will be so easy and painless that you will wonder why you waited so long.</p>
            </div>
            <div className="gx-step reveal reveal-d3">
              <Illustration name="seal" />
              <span className="gx-step-num">STEP 3</span>
              <h3>Get your documents</h3>
              <p>Your responses are assembled into a series of estate planning documents, ready for immediate download, or request professional printing and shipping at checkout.</p>
            </div>
          </div>

          <div className="text-center mt-5 reveal">
            <button type="button" onClick={() => scrollToSection('find-your-plan')} className="gx-pill">
              Help me choose the right plan <Chevron dir="up" />
            </button>
          </div>
        </div>
      </section>

      {/* Plans Section */}
      <section id="plans" className="epp-plans">
        <div className="container">
          <div className="reveal">
            <h2 className="section-title">Simply, pick the plan that is right for you</h2>
            <p className="section-subtitle"><em>Practical, affordable, and complete solutions for every occasion</em></p>
          </div>

          <div className="gx-card-grid">
            {PLANS.map((plan, i) => (
              <div key={plan.id} className={`gx-card reveal reveal-d${i + 1}`}>
                <Illustration name={plan.illustration} />
                <h3>{plan.name}</h3>
                <div className="gx-card-price">{plan.price}</div>
                <p>{plan.description}</p>
                {plan.includes && (
                  <ul className="gx-card-list">
                    {plan.includes.map(item => <li key={item}>{item}</li>)}
                  </ul>
                )}
                <div className="gx-card-actions">
                  <button
                    type="button"
                    className="gx-pill"
                    onClick={() => openPlan(plan.productId)}
                  >
                    Start my plan
                  </button>
                  <Link to={plan.link} className="gx-card-link">Learn more <Chevron /></Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* About Section */}
      <section className="epp-about">
        <div className="container reveal">
          <div className="gx-section-icon"><Illustration name="scales" /></div>
          <h3>Online Estate Planning Exclusively for Louisiana</h3>
          <p className="established">est. 2020</p>
          <p>
            Unlike other online sources, GeauxPlans is owned, administered, and supported by a Louisiana law firm.
          </p>
          <p>
            GeauxPlans documents are developed and continually enhanced by licensed Louisiana attorneys,
            including an estate planning and tax law specialist certified by the Louisiana State Board of Legal Specialization.
          </p>
          <div className="mt-4">
            <p><strong>Don't know what to choose?</strong></p>
            <p>We can help!</p>
            <p>Answer a few simple questions to find out which estate plan is right for your unique life situation.</p>
            <button type="button" onClick={() => scrollToSection('find-your-plan')} className="gx-pill is-outline">
              Take the quiz <Chevron dir="up" />
            </button>
          </div>
        </div>
      </section>

      {/* Triple Guarantee Section */}
      <section className="epp-guarantee">
        <div className="container">
          <div className="reveal">
            <h2 className="section-title"><strong>Triple Guarantee</strong></h2>
            <p className="section-subtitle"><em>Practical, affordable, and complete solutions for every occasion</em></p>
          </div>

          <div className="guarantee-grid">
            <div className="guarantee-item reveal reveal-d1">
              <Illustration name="clipboard" className="guarantee-ill" />
              <div className="guarantee-number">#1</div>
              <h4>Free Changes for 30 Days</h4>
              <p>Any changes to your GeauxPlan within the first thirty (30) days are free!</p>
            </div>
            <div className="guarantee-item reveal reveal-d2">
              <Illustration name="chat" className="guarantee-ill" />
              <div className="guarantee-number">#2</div>
              <h4>Free Estate Planning Strategy Session</h4>
              <p>You are entitled to a complimentary meeting with a Louisiana estate planning attorney to discuss any issues or concerns you may have regarding your estate plan within thirty (30) days after starting your GeauxPlan.</p>
            </div>
            <div className="guarantee-item reveal reveal-d3">
              <Illustration name="coins" className="guarantee-ill" />
              <div className="guarantee-number">#3</div>
              <h4>100% Credit of Your GeauxPlans Fee</h4>
              <p>You will receive a 100% credit of your GeauxPlan fee towards an attorney-prepared estate plan with an affiliated Louisiana estate planning law firm at any time within the first year, which means you can test drive your GeauxPlan for an entire year!</p>
            </div>
          </div>
        </div>
      </section>

      {modalProduct && (
        <PurchaseModal
          product={modalProduct}
          onClose={() => setModalProduct(null)}
        />
      )}
    </main>
  );
};

export default EstatePlanningPage;
