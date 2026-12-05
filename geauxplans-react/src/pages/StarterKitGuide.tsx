import React from 'react';
import { Link } from 'react-router-dom';
import '../styles/starter-kit.css';

/**
 * The Louisiana Estate Planning Starter Kit itself: the free resource the
 * /starter-kit ad page promises. Shown right after opt-in and linked from the
 * Keap nurture emails, so delivery never depends on an email arriving.
 *
 * It ends on the funnel's next step: start a plan in Fill Now for free.
 */

const SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: '1. Decide who is in charge',
    body: (
      <>
        <p>An estate plan names the people who act for you. Pick a first choice and a backup for each role.</p>
        <ul>
          <li><strong>Executor</strong> &mdash; settles your succession after death: pays debts and passes property to your heirs.</li>
          <li><strong>Financial agent</strong> &mdash; handles your money, bills and property if you can&rsquo;t, under a financial power of attorney.</li>
          <li><strong>Healthcare agent</strong> &mdash; makes medical decisions when you can&rsquo;t speak for yourself.</li>
          <li><strong>Living will</strong> &mdash; your own written wishes about life support, so your family doesn&rsquo;t have to guess.</li>
        </ul>
      </>
    ),
  },
  {
    title: '2. Name a tutor for your children',
    body: (
      <>
        <p>
          In Louisiana a guardian for a minor child is called a <strong>tutor</strong>. Parents can name the tutor
          in their will. If you don&rsquo;t, and both parents are gone, a court chooses.
        </p>
        <ul>
          <li>Name a tutor and a backup.</li>
          <li>Louisiana also uses an <strong>undertutor</strong>, who looks out for the child&rsquo;s interests. Name one too.</li>
          <li>Decide at what age your children should receive what you leave them. A trust can hold it until then.</li>
        </ul>
      </>
    ),
  },
  {
    title: '3. Understand forced heirship',
    body: (
      <>
        <p>
          Louisiana is the only state where some children are entitled to part of a parent&rsquo;s estate, whatever
          the will says. These <strong>forced heirs</strong> are children 23 or younger when the parent dies, and
          children of any age who permanently can&rsquo;t care for themselves.
        </p>
        <ul>
          <li>One forced heir is generally entitled to 25% of the estate; two or more share 50%.</li>
          <li>If none of your children qualify, you are free to leave your estate as you choose.</li>
          <li>A will can meet the forced share in trust, rather than as a lump sum to a young adult.</li>
        </ul>
      </>
    ),
  },
  {
    title: '4. Will or living trust?',
    body: (
      <>
        <p>Both pass your property. The difference is what your family goes through afterward.</p>
        <ul>
          <li><strong>Will</strong> &mdash; goes through a court succession (Louisiana&rsquo;s probate). Simple and affordable; a good fit for most young families.</li>
          <li><strong>Living trust</strong> &mdash; property held in the trust passes without a succession, privately. Worth it if you own real estate, especially in more than one state, or want to spare your family the court process.</li>
          <li><strong>Married?</strong> Louisiana is a community property state: what you earn during marriage generally belongs to both spouses equally. Plan together.</li>
        </ul>
      </>
    ),
  },
  {
    title: '5. Get it signed the Louisiana way',
    body: (
      <>
        <p>Louisiana is strict about how a will is signed. A will that isn&rsquo;t signed correctly can fail.</p>
        <ul>
          <li>The usual form is a <strong>notarial will</strong>: signed before a notary and two witnesses.</li>
          <li>You sign at the end and on every separate page.</li>
          <li>Witnesses should not be people who inherit under the will.</li>
          <li>Keep the original somewhere safe and tell your executor where it is.</li>
        </ul>
      </>
    ),
  },
];

const CHECKLIST = [
  'Full names of your spouse, children and anyone you want to leave something to',
  'Your choices for executor, agents, tutor and undertutor, with a backup for each',
  'A rough list of what you own: home, accounts, vehicles, business interests',
  'Any property outside Louisiana',
  'Your wishes on life support and organ donation',
];

const StarterKitGuide: React.FC = () => (
  <main className="starter-kit-page">
    <header className="sk-brand-bar">
      <div className="sk-container">
        <Link to="/"><img src="/img/logo.svg" alt="GeauxPlans" className="sk-logo" /></Link>
      </div>
    </header>

    <section className="sk-hero sk-thanks">
      <div className="sk-container sk-narrow">
        <p className="sk-eyebrow">Your free starter kit</p>
        <h1>The Louisiana Estate Planning Starter Kit</h1>
        <p className="sk-lede">
          Five decisions every Louisiana family should make, and a checklist to gather before you start.
        </p>
      </div>
    </section>

    <section className="sk-why sk-guide">
      <div className="sk-container sk-narrow">
        {SECTIONS.map(s => (
          <div key={s.title} className="sk-guide-section">
            <h2>{s.title}</h2>
            {s.body}
          </div>
        ))}

        <div className="sk-guide-section">
          <h2>Your checklist</h2>
          <ul className="sk-guide-checklist">
            {CHECKLIST.map(item => <li key={item}>{item}</li>)}
          </ul>
        </div>

        <div className="sk-guide-cta">
          <h2>Start your will now, free</h2>
          <p>
            Answer the questions and watch your Louisiana will and powers of attorney fill in as you go.
            It&rsquo;s free to start; you only pay when you&rsquo;re ready for the finished documents.
          </p>
          <Link to="/fill-now/will" className="sk-submit sk-submit-inline">Start my will free</Link>
          <p className="sk-guide-alt">
            Own real estate? <Link to="/fill-now/trust">Start a living trust instead</Link>
          </p>
        </div>

        <p className="sk-guide-disclaimer">
          This guide is general information about Louisiana law, not legal advice, and does not create an
          attorney-client relationship.
        </p>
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

export default StarterKitGuide;
