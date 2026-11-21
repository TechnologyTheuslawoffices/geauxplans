import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import PlanFinder, { FinderQuestion } from '../components/PlanFinder';
import { Chevron, Illustration, IllustrationName } from '../components/Illustrations';
import { useScrollReveal } from '../utils/useScrollReveal';
import { scrollToSection } from '../utils/scrollToSection';
import StartBusinessLLC from './StartBusinessLLC';
import PurchaseModal from '../components/PurchaseModal';
import '../styles/estate-plan-page.css';
import '../styles/estate-planning.css';

interface Product {
  id: number;
  name: string;
  price: number;
  price2person: number;
  illustration: IllustrationName;
}

const PRODUCTS: Record<'POA_SUPPLEMENT' | 'WILL_BASED' | 'TRUST_BASED', Product> = {
  POA_SUPPLEMENT: { id: 614, name: 'Power of Attorney Supplement', price: 99, price2person: 149, illustration: 'heart' },
  WILL_BASED: { id: 673, name: 'Will-Based Estate Plan', price: 199, price2person: 299, illustration: 'will' },
  TRUST_BASED: { id: 676, name: 'Trust-Based Estate Plan', price: 399, price2person: 599, illustration: 'shield' },
};

// null = nothing to recommend (no end-of-life and no incapacity planning).
// There is no state question: GeauxPlans only serves Louisiana.
const QUESTIONS: Record<string, FinderQuestion<Product | null>> = {
  married: {
    title: 'Are you married?',
    why: 'Married couples can plan together. Your answer decides whether we price a plan for one person or for a couple.',
    illustration: 'rings',
    yes: { to: 'planForDeath' },
    no: { to: 'planForDeath' },
  },
  planForDeath: {
    title: 'Do you want to plan for what happens after you pass away?',
    why: 'An end-of-life plan decides who is in control, who receives your assets and when, and who cares for your children.',
    illustration: 'will',
    yes: { to: 'realEstate' },
    no: { to: 'incapacity' },
  },
  realEstate: {
    title: 'Do you own real estate in Louisiana?',
    why: 'Louisiana property generally has to go through probate. Owning real estate is one of the main reasons people choose a trust.',
    illustration: 'house',
    yes: { to: 'assets' },
    no: { result: PRODUCTS.WILL_BASED },
  },
  assets: {
    title: 'Are your probate assets worth more than $200,000?',
    why: 'Probate assets leave out retirement accounts, life insurance, and anything else with a named beneficiary. Above $200,000, a trust usually saves your family time and cost.',
    illustration: 'coins',
    yes: { result: PRODUCTS.TRUST_BASED },
    no: { result: PRODUCTS.WILL_BASED },
  },
  incapacity: {
    title: 'Do you want someone you trust to make decisions if you can’t?',
    why: 'Powers of attorney let a person you choose handle your finances and healthcare decisions if an accident or illness leaves you unable to.',
    illustration: 'heart',
    yes: { result: PRODUCTS.POA_SUPPLEMENT },
    no: { result: null },
  },
};

// Homepage plan cards. "Start now!" opens the purchase modal directly so a
// visitor isn't sent around to a plan page and back.
const PLAN_CARDS: { product: Product; description: string }[] = [
  {
    product: { ...PRODUCTS.POA_SUPPLEMENT, name: 'Power of Attorney Plan' },
    description: 'Documents for your college student or aging family member to handle financial and healthcare decisions.',
  },
  {
    product: PRODUCTS.WILL_BASED,
    description: 'Control your legacy and appoint a tutor for your minor children with a comprehensive will-based estate plan.',
  },
  {
    product: PRODUCTS.TRUST_BASED,
    description: 'Avoid probate, transfer assets smoothly, and appoint a tutor for your minor children with a trust-based estate plan.',
  },
];

const EstatePlanning: React.FC = () => {
  const navigate = useNavigate();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { addEstatePlan } = useCart();
  const [showBusinessModal, setShowBusinessModal] = useState(false);
  const [purchaseCard, setPurchaseCard] = useState<(typeof PLAN_CARDS)[number] | null>(null);

  useScrollReveal();

  // The homepage is the funnel for new visitors; customers belong in their
  // dashboard. Logged-out visitors are never redirected.
  useEffect(() => {
    if (!authLoading && isAuthenticated) navigate('/my-account', { replace: true });
  }, [authLoading, isAuthenticated, navigate]);

  const handleGetStarted = async (product: Product, isMarried: boolean) => {
    // Seed the cart with the chosen variant the same way the plan pages do, so a
    // couple's plan reaches checkout at its two-person price. (Checkout ignores a
    // ?product=/?type= link and would otherwise seed everyone as a solo plan.)
    await addEstatePlan(product.id, isMarried ? '2person' : 'solo', false);
    navigate('/checkout');
  };

  const renderResult = (
    product: Product | null,
    answers: Record<string, boolean>,
    restart: () => void
  ) => {
    if (!product) {
      return (
        <>
          <p className="pf-result-eyebrow">Thank you</p>
          <h2>You may not need a plan right now</h2>
          <p>
            Based on your answers, you may not need our services at this time. If you
            have questions, our Louisiana attorneys are happy to talk it through.
          </p>
          <div className="pf-result-actions">
            <Link to="/contact" className="gx-pill">Contact us <Chevron /></Link>
            <button type="button" className="pf-link-btn" onClick={restart}>Start over</button>
          </div>
        </>
      );
    }
    const married = answers.married === true;
    return (
      <>
        <p className="pf-result-eyebrow">Your recommended plan</p>
        <h2>We’ve got you covered</h2>
        <div className="pf-result-card">
          <Illustration name={product.illustration} />
          <div>
            <h3>{product.name}{married ? ' (For Couple)' : ''}</h3>
            <div className="pf-result-price">
              ${married ? product.price2person : product.price} <small>one-time</small>
            </div>
          </div>
        </div>
        <div className="pf-result-actions">
          <button type="button" className="gx-pill" onClick={() => handleGetStarted(product, married)}>
            Get started <Chevron />
          </button>
          <button type="button" className="pf-link-btn" onClick={restart}>Start over</button>
        </div>
      </>
    );
  };

  return (
    <main className="home-main">
      {/* Hero Section */}
      <section className="hero-home">
        <div className="container">
          <div className="hero-grid">
            <div className="hero-text">
              <p className="hero-subtitle gx-rise">Complete solutions for</p>
              <h1 className="hero-title gx-rise gx-rise-d1">
                Estate <span className="text-blue">&amp;</span> Business Planning
              </h1>
              <p className="hero-local gx-rise gx-rise-d2">
                <em>Geaux</em> Local <span className="fleur-de-lis">⚜</span>
              </p>
              <p className="hero-description gx-rise gx-rise-d3">
                <em>Whether planning your estate, your business, or your future, we are here
                to make your experience simple, smooth, and affordable, so you can rest
                easy knowing that all will be right in the world — </em>
                <strong>and you can get back to that gumbo.</strong> <em>Let's Geaux!</em>
              </p>
              <div className="hero-buttons pill-group gx-rise gx-rise-d4">
                <button onClick={() => scrollToSection('find-your-plan')} className="btn btn-pill-left">
                  Estate Plans <Chevron dir="down" />
                </button>
                <Link to="/start-business-llc" className="btn btn-pill-right">
                  Business Planning <Chevron />
                </Link>
              </div>
            </div>
            <div className="hero-image gx-rise gx-rise-d2">
              <img
                src="/img/Estate-and-Business-Planning-Louisiana.png"
                alt="Estate and Business Planning Louisiana"
                style={{ maxWidth: '100%', height: 'auto' }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Find the right plan */}
      <section className="home-finder" id="find-your-plan">
        <div className="container">
          <div className="home-finder-head reveal">
            <p className="gx-eyebrow">Louisiana Estate Planning</p>
            <h2 className="gx-display">Find the right plan.</h2>
            <p className="gx-lede">Answer a few questions and we’ll match you with the plan that fits your life.</p>
            <p className="gx-lede home-finder-know">Already know what you want?</p>
            <div className="gx-pill-row">
              <Link to="/will-based-estate-plan" className="gx-pill">Continue with Will <Chevron /></Link>
              <Link to="/trust-based-estate-plan" className="gx-pill">Continue with Trust <Chevron /></Link>
            </div>
          </div>
          <div className="reveal reveal-d1">
            <PlanFinder questions={QUESTIONS} start="married" renderResult={renderResult} />
          </div>
        </div>
      </section>

      {/* Plans */}
      <section className="estate-planning-section">
        <div className="container">
          <div className="home-section-head reveal">
            <div className="gx-section-icon"><Illustration name="will" /></div>
            <p className="gx-eyebrow">Louisiana</p>
            <h2>Estate Planning Made Easy <span className="text-blue">&amp;</span> Affordable</h2>
            <p className="gx-lede"><em>Practical, affordable, and complete solutions for every stage of life.</em></p>
          </div>
          <div className="gx-card-grid">
            {PLAN_CARDS.map((card, i) => (
              <div key={card.product.id} className={`gx-card reveal reveal-d${i + 1}`}>
                <Illustration name={card.product.illustration} />
                <h3>{card.product.name}</h3>
                <div className="gx-card-price">Starting From ${card.product.price}</div>
                <p>{card.description}</p>
                <div className="gx-card-actions">
                  <button type="button" className="gx-pill" onClick={() => setPurchaseCard(card)}>
                    Start now! <Chevron />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="home-how">
        <div className="container">
          <div className="gx-rule-label reveal">How it works</div>
          <div className="home-section-head reveal">
            <h2 className="gx-display">How It Works</h2>
            <p className="gx-lede">Quick, affordable, and done in three easy steps.</p>
          </div>
          <div className="gx-steps">
            <div className="gx-step reveal reveal-d1">
              <Illustration name="signpost" />
              <span className="gx-step-num">STEP 1</span>
              <h3>Choose your plan</h3>
              <p>Pick a will or a trust, or take the quiz above and we’ll recommend the right plan for you.</p>
            </div>
            <div className="gx-step reveal reveal-d2">
              <Illustration name="clipboard" />
              <span className="gx-step-num">STEP 2</span>
              <h3>Complete the interview</h3>
              <p>Answer questions about your family, assets, and wishes online. Most people finish in about 30 minutes.</p>
            </div>
            <div className="gx-step reveal reveal-d3">
              <Illustration name="seal" />
              <span className="gx-step-num">STEP 3</span>
              <h3>Sign &amp; protect</h3>
              <p>Download your documents right away, or have them professionally printed and shipped to you.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Louisiana Business Section */}
      <section className="louisiana-business-section">
        <div className="container">
          <div className="louisiana-grid">
            <div className="louisiana-content reveal">
              <div className="gx-section-icon"><Illustration name="store" /></div>
              <h2>Your <em className="text-blue">Louisiana Business</em> is<br />in good hands</h2>
              <p><em>Unlike other online sources, GeauxPlans is owned, administered, and supported by a Louisiana law firm.</em></p>
              <div className="louisiana-buttons">
                <button type="button" className="gx-pill" onClick={() => setShowBusinessModal(true)}>Start brand new LLC <Chevron /></button>
              </div>
            </div>
            <div className="louisiana-image reveal reveal-d2">
              <div className="louisiana-photo">
                <img src="/wp-content/uploads/2021/12/bp-2.jpg" alt="Business professionals" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Learning Center Section */}
      <section className="learning-section">
        <div className="container">
          <div className="home-section-head reveal">
            <div className="gx-section-icon"><Illustration name="book" /></div>
            <h3>The Learning Center</h3>
            <p className="learning-subtitle"><em>Made in Louisiana for Louisiana</em></p>
          </div>
          <div className="learning-grid">
            <div className="learning-column reveal reveal-d1">
              <h4>#1 Business Planning</h4>
              <p>Find out how to start your Limited Liability Company.</p>
              <ul className="article-list">
                <li>
                  <span className="article-date">March 29, 2023</span>
                  <Link to="/learn">The Ultimate Guide to Starting a Business <Chevron /></Link>
                </li>
                <li>
                  <span className="article-date">January 27, 2023</span>
                  <Link to="/learn">Do I Need an LLC? <Chevron /></Link>
                </li>
                <li>
                  <span className="article-date">September 16, 2022</span>
                  <Link to="/learn">How Does an LLC Provide Asset Protection and Why Do I Need One? <Chevron /></Link>
                </li>
              </ul>
            </div>
            <div className="learning-column reveal reveal-d2">
              <h4>#2 Estate Planning</h4>
              <p>Learn everything you need to know about estate planning.</p>
              <ul className="article-list">
                <li>
                  <span className="article-date">February 8, 2023</span>
                  <Link to="/learn">Make a Will Online in 3 Easy Steps <Chevron /></Link>
                </li>
                <li>
                  <span className="article-date">January 26, 2023</span>
                  <Link to="/learn">Five of the Most Useful Limited Powers of Attorney <Chevron /></Link>
                </li>
                <li>
                  <span className="article-date">January 23, 2023</span>
                  <Link to="/learn">The Difference Between a General, Limited, Durable, and Springing Power of Attorney <Chevron /></Link>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Contact Section */}
      <section className="contact-section">
        <div className="container reveal">
          <div className="gx-section-icon"><Illustration name="chat" /></div>
          <h3>Do you have any questions?</h3>
          <p><strong>Support team:</strong> M-F, 8am-5pm CST</p>
          <p><strong>Call us:</strong> <a href="tel:+18552136300">+1 (855) 213-6300</a></p>
        </div>
      </section>

      {purchaseCard && (
        <PurchaseModal
          product={{
            id: purchaseCard.product.id,
            name: purchaseCard.product.name,
            description: purchaseCard.description,
            priceSolo: purchaseCard.product.price,
            priceCouple: purchaseCard.product.price2person,
          }}
          onClose={() => setPurchaseCard(null)}
        />
      )}

      {/* Business flow modal: the same inline LLC wizard the dashboard uses. */}
      {showBusinessModal && (
        <div className="modal-overlay" onClick={() => setShowBusinessModal(false)}>
          <div className="business-flow-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setShowBusinessModal(false)}>&times;</button>
            <StartBusinessLLC embedded />
          </div>
        </div>
      )}
    </main>
  );
};

export default EstatePlanning;
