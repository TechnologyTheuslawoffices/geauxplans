import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/starter-kit.css';

/**
 * Post-opt-in page for the starter kit funnel. It hands over the kit right
 * away (/starter-kit/guide) and points to the next step, starting a will in
 * Fill Now. The follow-up email sequence does the rest of the selling.
 */
const StarterKitThankYou: React.FC = () => {
  return (
    <main className="starter-kit-page">
      <header className="sk-brand-bar">
        <div className="sk-container">
          <img src="/img/logo.svg" alt="GeauxPlans" className="sk-logo" />
        </div>
      </header>

      <section className="sk-hero sk-thanks">
        <div className="sk-container sk-narrow">
          <p className="sk-eyebrow">You&rsquo;re in</p>
          <h1>Your starter kit is ready</h1>
          <p className="sk-lede">
            Read it now. We&rsquo;ll also email you a copy, plus a few short tips on getting your
            Louisiana estate plan done.
          </p>
          <div className="sk-thanks-actions">
            <Link to="/starter-kit/guide" className="sk-submit sk-submit-inline">Open my starter kit</Link>
          </div>
        </div>
      </section>

      <section className="sk-why">
        <div className="sk-container sk-narrow">
          <h2>When you&rsquo;re ready for the next step</h2>
          <p>
            GeauxPlans lets Louisiana residents create a will, living trust, and powers of attorney
            online, in about 30 minutes. Start free and watch your documents fill in as you answer;
            you only pay when you&rsquo;re ready for the finished documents.
          </p>
          <div className="sk-thanks-actions">
            <Link to="/fill-now/will" className="sk-submit sk-submit-inline">Start my will free</Link>
            <Link to="/estate-planning" className="sk-submit sk-submit-inline sk-submit-ghost">Help me choose a plan</Link>
          </div>
        </div>
      </section>

      <footer className="sk-footer">
        <div className="sk-container">
          <p>&copy; {new Date().getFullYear()} GeauxPlans</p>
          <p>
            <Link to="/privacy-policy">Privacy</Link>
            <span aria-hidden="true"> · </span>
            <Link to="/terms">Terms</Link>
          </p>
        </div>
      </footer>
    </main>
  );
};

export default StarterKitThankYou;
