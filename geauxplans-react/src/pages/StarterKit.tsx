import React, { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { submitLead } from '../services/leads';
import '../styles/starter-kit.css';

/**
 * Paid-social landing page for the free Louisiana Estate Planning Starter Kit.
 *
 * Cold ad traffic lands here instead of the plan catalogue: one message, one
 * form, no prices. The lead goes to /api/leads as `lead_magnet_la_starter_kit`,
 * which is what Keap keys the follow-up sequence on.
 */

// Ad attribution carried through to the lead row, so cost per lead and lead-to-
// customer rate can be measured per campaign and creative.
const ATTRIBUTION_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];

const KIT_STEPS = [
  {
    title: 'Decide who is in charge',
    body: 'Who settles your succession, makes medical calls if you cannot, and handles your money in an emergency.',
  },
  {
    title: 'Name a tutor for your children',
    body: 'In Louisiana a guardian for a minor child is called a tutor. If you do not name one, a court decides.',
  },
  {
    title: 'Understand forced heirship',
    body: 'Louisiana is the only state where some children may be entitled to a share of your estate. Know if it applies to you.',
  },
  {
    title: 'Will or living trust?',
    body: 'How community property, real estate, and the succession process shape which plan fits your family.',
  },
  {
    title: 'Get it signed the Louisiana way',
    body: 'Louisiana has its own rules for a valid will. A checklist so your documents hold up when they are needed.',
  },
];

const StarterKit: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [formData, setFormData] = useState({ name: '', email: '', website: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    const query = new URLSearchParams(location.search);
    const details: Record<string, string> = {};
    ATTRIBUTION_PARAMS.forEach((key) => {
      const value = query.get(key);
      if (value) details[key] = value;
    });

    const response = await submitLead({
      source: 'lead_magnet_la_starter_kit',
      name: formData.name,
      email: formData.email,
      details,
      website: formData.website,
    });

    setIsSubmitting(false);

    if (response.success) {
      navigate('/starter-kit/thank-you');
    } else {
      setError(response.error || 'Something went wrong. Please try again.');
    }
  };

  return (
    <main className="starter-kit-page">
      <header className="sk-brand-bar">
        <div className="sk-container">
          <img src="/img/logo.svg" alt="GeauxPlans" className="sk-logo" />
        </div>
      </header>

      <section className="sk-hero">
        <div className="sk-container sk-hero-grid">
          <div className="sk-hero-copy">
            <p className="sk-eyebrow">Free for Louisiana residents</p>
            <h1>
              The Louisiana Estate Planning Starter Kit
            </h1>
            <p className="sk-lede">
              5 steps to <em>finally</em> getting your will and estate plan done, written for
              Louisiana law, not a generic 50-state checklist.
            </p>
            <ul className="sk-promises">
              <li>Plain-English, no legal jargon</li>
              <li>Takes about 10 minutes to read</li>
              <li>No purchase required</li>
            </ul>
          </div>

          <div className="sk-form-card" id="get-the-kit">
            <h2>Send me the free kit</h2>
            <p className="sk-form-sub">We&rsquo;ll email it to you right away.</p>
            {error && <div className="sk-form-error" role="alert">{error}</div>}
            <form onSubmit={handleSubmit}>
              <input
                type="text"
                name="website"
                className="sk-honeypot"
                value={formData.website}
                onChange={handleChange}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
              />
              <label className="sk-field">
                <span>First name</span>
                <input
                  type="text"
                  name="name"
                  autoComplete="given-name"
                  value={formData.name}
                  onChange={handleChange}
                  required
                />
              </label>
              <label className="sk-field">
                <span>Email</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  value={formData.email}
                  onChange={handleChange}
                  required
                />
              </label>
              <button type="submit" className="sk-submit" disabled={isSubmitting}>
                {isSubmitting ? 'Sending…' : 'Get my free starter kit'}
              </button>
              <p className="sk-fine-print">
                We respect your inbox. Unsubscribe anytime. See our{' '}
                <Link to="/privacy-policy">privacy policy</Link>.
              </p>
            </form>
          </div>
        </div>
      </section>

      <section className="sk-inside">
        <div className="sk-container">
          <h2>What&rsquo;s inside</h2>
          <ol className="sk-steps">
            {KIT_STEPS.map((step) => (
              <li key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="sk-why">
        <div className="sk-container">
          <h2>Why a Louisiana-specific guide?</h2>
          <p>
            Louisiana follows civil law, not the common law every other state uses. Community
            property, forced heirship, tutorship and the succession process all work differently
            here, and most national estate planning guides skip right past them.
          </p>
          <p>
            GeauxPlans is made in Louisiana, for Louisiana families, by the team at Theus Law
            Offices.
          </p>
          <a href="#get-the-kit" className="sk-submit sk-submit-inline">Get my free starter kit</a>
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
          <p className="sk-disclaimer">
            This guide is general information, not legal advice, and does not create an
            attorney-client relationship.
          </p>
        </div>
      </footer>
    </main>
  );
};

export default StarterKit;
