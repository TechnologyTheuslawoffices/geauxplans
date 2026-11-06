import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/starter-kit.css';

/**
 * Post-opt-in page for the starter kit funnel. It confirms the email and
 * introduces GeauxPlans for the first time, with a soft link to the quiz.
 * The follow-up email sequence does the selling.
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
          <h1>Check your inbox</h1>
          <p className="sk-lede">
            Your Louisiana Estate Planning Starter Kit is on its way. If you don&rsquo;t see it in a
            few minutes, check your promotions or spam folder.
          </p>
        </div>
      </section>

      <section className="sk-why">
        <div className="sk-container sk-narrow">
          <h2>When you&rsquo;re ready for the next step</h2>
          <p>
            GeauxPlans lets Louisiana residents create a will, living trust, and powers of attorney
            online, in about 30 minutes, with plans starting at $99. Answer a few questions and
            we&rsquo;ll recommend the plan that fits your family.
          </p>
          <Link to="/estate-planning" className="sk-submit sk-submit-inline">
            Find my plan
          </Link>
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
