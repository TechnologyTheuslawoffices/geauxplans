import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { submitLead } from '../services/leads';
import { buildWillPreviewPdf } from '../services/willPreviewPdf';
import { PARISHES } from '../data/louisianaParishes';
import {
  EMPTY_WILL,
  WILL_STEP_PAGES,
  buildWill,
  shareTotal,
  type Block,
  type WillData,
  type WillPage,
} from '../data/willPreview';
import '../styles/llc-filing-tool.css';
import '../styles/will-preview.css';

/**
 * Free Louisiana will preview (/louisiana-will), the estate-planning
 * counterpart of the LLC filing tool. Visitors answer a few questions and watch
 * their will take shape on the right. The document is deliberately disrupted
 * (locked pages, blanked wording; see data/willPreview.ts), and the finished,
 * signable will is the Will-Based Estate Plan.
 *
 * The lead is captured at the last step: the email unlocks the downloadable
 * preview.
 */

const WILL_PLAN_ID = 673;
const PRICE_SOLO = 199;
const PRICE_COUPLE = 299;

const ATTRIBUTION_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STEPS = ['About you', 'Your family', 'Executor', 'Who inherits', 'Your will'];

const renderBlock = (block: Block, key: number) => {
  switch (block.kind) {
    case 'title':
      return <h3 key={key} className="wp-title">{block.runs.map((r, i) => <RunView key={i} run={r} />)}</h3>;
    case 'heading':
      return <h4 key={key} className="wp-heading">{block.text}</h4>;
    case 'para':
      return <p key={key} className="wp-para">{block.runs.map((r, i) => <RunView key={i} run={r} />)}</p>;
    case 'table':
      return (
        <table key={key} className="wp-table">
          <thead><tr>{block.head.map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {block.rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j}><RunView run={cell} /></td>)}</tr>
            ))}
          </tbody>
        </table>
      );
    case 'signature':
      return <div key={key} className="wp-signature"><span>{block.label}</span></div>;
  }
};

const RunView: React.FC<{ run: { text: string; answer?: boolean; blank?: boolean } }> = ({ run }) => {
  if (run.blank) {
    // Word-length bars of non-breaking spaces: the hidden wording is never in the DOM to copy,
    // and the normal spaces between bars still let the line wrap.
    const bars = run.text.trim().split(/\s+/).map(w => ' '.repeat(w.length)).join(' ');
    return <span className="wp-blank" aria-label="Wording hidden in preview">{bars}</span>;
  }
  // Keyed on the text so each change replays the ink-in highlight.
  if (run.answer) return <span key={run.text} className="wp-answer">{run.text}</span>;
  return <>{run.text}</>;
};

const PageView: React.FC<{ page: WillPage; total: number }> = ({ page, total }) => (
  <div className={`wp-sheet${page.locked ? ' wp-sheet-locked' : ''}`}>
    <div className="wp-sheet-body">
      {page.locked ? (
        <div className="wp-lock">
          <div className="wp-lock-card">
            <i className="fas fa-lock" aria-hidden="true" />
            <strong>Page {page.number} is locked</strong>
            <span>{page.lockedTitle}</span>
            <em>Included in your finished will</em>
          </div>
        </div>
      ) : (
        page.blocks.map(renderBlock)
      )}
    </div>
    <div className="wp-stamp" aria-hidden="true">Preview · not valid for signing</div>
    <div className="wp-page-number">Page {page.number} of {total}</div>
  </div>
);

const WillPreviewTool: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, isLoading } = useAuth();
  const { addEstatePlan } = useCart();

  const [data, setData] = useState<WillData>(EMPTY_WILL);
  const [step, setStep] = useState(0);
  const [pageNumber, setPageNumber] = useState(WILL_STEP_PAGES[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot
  const leadSent = useRef(false);

  // Customers already have a dashboard; this page is for new visitors only.
  useEffect(() => {
    if (!isLoading && isAuthenticated) navigate('/my-account', { replace: true });
  }, [isLoading, isAuthenticated, navigate]);

  useEffect(() => {
    setPageNumber(WILL_STEP_PAGES[step]);
  }, [step]);

  const pages = useMemo(() => buildWill(data), [data]);
  const page = pages.find(p => p.number === pageNumber) || pages[0];

  const set = <K extends keyof WillData>(key: K, value: WillData[K]) => setData(prev => ({ ...prev, [key]: value }));

  const onText = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    set(e.target.name as keyof WillData, e.target.value as never);

  const setChild = (i: number, name: string) =>
    set('children', data.children.map((c, j) => (j === i ? { name } : c)));

  const setLegatee = (i: number, key: 'name' | 'relationship' | 'share', value: string) =>
    set('legatees', data.legatees.map((l, j) => (j === i ? { ...l, [key]: value } : l)));

  const childNames = data.children.map(c => c.name.trim()).filter(Boolean);

  const fillToSpouse = () =>
    set('legatees', [{ name: data.spouseName.trim(), relationship: 'Spouse', share: '100' }]);

  const fillToChildren = () => {
    const n = childNames.length;
    // Shares are whole percentages; the first child absorbs any remainder so they add to 100.
    const base = Math.floor(100 / n);
    set('legatees', childNames.map((name, i) => ({
      name,
      relationship: 'Child',
      share: String(i === 0 ? 100 - base * (n - 1) : base),
    })));
  };

  const validate = (): string | null => {
    switch (step) {
      case 0:
        if (!data.fullName.trim()) return 'Enter your full legal name.';
        if (!data.parish) return 'Choose the parish where you live.';
        if (data.married && !data.spouseName.trim()) return 'Enter your spouse’s name.';
        return null;
      case 1:
        if (data.children.some(c => !c.name.trim())) return 'Enter each child’s name, or remove the empty row.';
        return null;
      case 2:
        if (!(data.married && data.executorIsSpouse) && !data.executorName.trim()) return 'Name your executor.';
        return null;
      case 3: {
        if (!data.legatees.some(l => l.name.trim())) return 'Name at least one person to inherit.';
        if (data.legatees.some(l => l.name.trim() && !(parseFloat(l.share) > 0))) return 'Give each person a share.';
        const total = shareTotal(data);
        if (Math.abs(total - 100) > 0.01) return `The shares add up to ${total}%. They need to total 100%.`;
        return null;
      }
      case 4:
        if (!EMAIL_PATTERN.test(data.email.trim())) return 'Enter a valid email address.';
        return null;
      default:
        return null;
    }
  };

  const captureLead = async () => {
    if (leadSent.current) return;
    leadSent.current = true;
    const query = new URLSearchParams(location.search);
    const details: Record<string, string> = {
      parish: data.parish,
      married: data.married ? 'yes' : 'no',
      children: String(data.children.length),
    };
    ATTRIBUTION_PARAMS.forEach(key => {
      const value = query.get(key);
      if (value) details[key] = value;
    });
    const response = await submitLead({
      source: 'lead_magnet_la_will_preview',
      name: data.fullName.trim(),
      email: data.email.trim(),
      details,
      website,
    });
    if (!response.success) {
      leadSent.current = false;
      console.error('Will preview lead not saved:', response.error);
    }
  };

  const next = () => {
    const problem = validate();
    setError(problem);
    if (problem) return;

    if (step === 1 && data.legatees.length === 1 && !data.legatees[0].name.trim()) {
      // Start "Who inherits" from the most common Louisiana choice for the family entered.
      if (data.married) fillToSpouse();
      else if (childNames.length) fillToChildren();
    }

    if (step === 4) {
      void captureLead();
      setUnlocked(true);
      return;
    }

    setStep(s => s + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const back = () => {
    setError(null);
    setUnlocked(false);
    setStep(s => Math.max(s - 1, 0));
  };

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const bytes = await buildWillPreviewPdf(data);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'GeauxPlans-Will-Preview.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      console.error('Will preview PDF failed:', err);
      setError('We couldn’t build your preview. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const buy = async (formType: 'solo' | '2person') => {
    setBusy(true);
    const ok = await addEstatePlan(WILL_PLAN_ID, formType, false);
    setBusy(false);
    if (ok) navigate('/checkout');
    else setError('We couldn’t start your order. Please try again.');
  };

  const progress = unlocked ? 100 : Math.round((step / (STEPS.length - 1)) * 100);

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <>
            <h2>About you</h2>
            <label className="lf-field"><span>Your full legal name</span>
              <input name="fullName" value={data.fullName} onChange={onText} autoComplete="name" />
            </label>
            <label className="lf-field"><span>Parish where you live</span>
              <select name="parish" value={data.parish} onChange={onText}>
                <option value="">Choose a parish</option>
                {PARISHES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <fieldset className="lf-choice">
              <legend>Are you married?</legend>
              <label><input type="radio" checked={!data.married} onChange={() => set('married', false)} /><span>No</span></label>
              <label><input type="radio" checked={data.married} onChange={() => set('married', true)} /><span>Yes</span></label>
            </fieldset>
            {data.married && (
              <label className="lf-field"><span>Spouse&rsquo;s full name</span>
                <input name="spouseName" value={data.spouseName} onChange={onText} />
              </label>
            )}
          </>
        );
      case 1:
        return (
          <>
            <h2>Your family</h2>
            <p className="lf-sub">List your living children, if you have any.</p>
            {data.children.map((c, i) => (
              <div className="wp-inline" key={i}>
                <label className="lf-field"><span>Child {i + 1}</span>
                  <input value={c.name} onChange={e => setChild(i, e.target.value)} />
                </label>
                <button type="button" className="lf-link-btn" onClick={() => set('children', data.children.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            ))}
            {data.children.length < 6 && (
              <button type="button" className="lf-link-btn wp-add" onClick={() => set('children', [...data.children, { name: '' }])}>
                + Add {data.children.length ? 'another' : 'a'} child
              </button>
            )}
            {data.children.length > 0 && (
              <>
                <label className="lf-field"><span>Who should raise your children if you can&rsquo;t? (their tutor)</span>
                  <input name="tutorName" value={data.tutorName} onChange={onText} />
                </label>
                <div className="lf-tip">In Louisiana, a guardian for a minor child is called a tutor.</div>
              </>
            )}
          </>
        );
      case 2:
        return (
          <>
            <h2>Your executor</h2>
            <p className="lf-sub">The person who settles your succession: pays final bills and hands out what you leave.</p>
            {data.married && (
              <label className="lf-check">
                <input type="checkbox" checked={data.executorIsSpouse} onChange={e => set('executorIsSpouse', e.target.checked)} />
                <span>My spouse, {data.spouseName.trim() || 'my spouse'}</span>
              </label>
            )}
            {!(data.married && data.executorIsSpouse) && (
              <label className="lf-field"><span>Executor&rsquo;s full name</span>
                <input name="executorName" value={data.executorName} onChange={onText} />
              </label>
            )}
            <label className="lf-field"><span>Backup executor (optional)</span>
              <input name="backupExecutorName" value={data.backupExecutorName} onChange={onText} />
            </label>
          </>
        );
      case 3:
        return (
          <>
            <h2>Who inherits</h2>
            <p className="lf-sub">Everything not given away specifically goes to these people, in these shares.</p>
            <div className="wp-quick">
              {data.married && data.spouseName.trim() && (
                <button type="button" className="lf-tabs-btn" onClick={fillToSpouse}>All to my spouse</button>
              )}
              {childNames.length > 0 && (
                <button type="button" className="lf-tabs-btn" onClick={fillToChildren}>Equally to my children</button>
              )}
            </div>
            {data.legatees.map((l, i) => (
              <div className="wp-legatee" key={i}>
                <label className="lf-field"><span>Name</span>
                  <input value={l.name} onChange={e => setLegatee(i, 'name', e.target.value)} />
                </label>
                <label className="lf-field"><span>Relationship</span>
                  <input value={l.relationship} onChange={e => setLegatee(i, 'relationship', e.target.value)} />
                </label>
                <label className="lf-field"><span>Share %</span>
                  <input value={l.share} inputMode="decimal" onChange={e => setLegatee(i, 'share', e.target.value)} />
                </label>
                {data.legatees.length > 1 && (
                  <button type="button" className="lf-link-btn" onClick={() => set('legatees', data.legatees.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            <div className="wp-total">
              <button
                type="button"
                className="lf-link-btn"
                onClick={() => set('legatees', [...data.legatees, { name: '', relationship: '', share: '' }])}
              >
                + Add a person
              </button>
              <span className={Math.abs(shareTotal(data) - 100) < 0.01 ? 'ok' : ''}>Total: {shareTotal(data)}%</span>
            </div>
            {data.children.length > 0 && (
              <div className="lf-tip">
                Louisiana is the only state with forced heirship: children 23 or younger, or permanently disabled, may
                be owed a share. Your finished plan&rsquo;s interview checks this for you.
              </div>
            )}
          </>
        );
      default:
        return unlocked ? (
          <>
            <h2>Here&rsquo;s your will, {data.fullName.trim().split(/\s+/)[0]}</h2>
            <p className="lf-sub">
              This preview shows your choices in place. Some pages and wording are held back, and it isn&rsquo;t valid
              for signing. Your finished will is complete, drafted under Louisiana law, and ready to sign before a
              notary and two witnesses.
            </p>
            <div className="wp-buy">
              <button type="button" className="lf-btn lf-btn-block" onClick={() => buy('solo')} disabled={busy}>
                Get my finished will &middot; ${PRICE_SOLO}
              </button>
              {data.married && (
                <button type="button" className="lf-btn lf-btn-block lf-btn-ghost" onClick={() => buy('2person')} disabled={busy}>
                  Wills for both of us &middot; ${PRICE_COUPLE}
                </button>
              )}
            </div>
            <button type="button" className="lf-link-btn wp-download" onClick={download} disabled={busy}>
              <i className="fas fa-download" aria-hidden="true" /> Download this preview (PDF)
            </button>
          </>
        ) : (
          <>
            <h2>See your will</h2>
            <p className="lf-sub">Where should we send a copy of your preview?</p>
            <input
              type="text"
              name="website"
              className="lf-honeypot"
              value={website}
              onChange={e => setWebsite(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
            />
            <label className="lf-field"><span>Email</span>
              <input type="email" name="email" value={data.email} onChange={onText} autoComplete="email" />
            </label>
            <p className="wp-fine">
              We respect your inbox. Unsubscribe anytime. See our <Link to="/privacy-policy">privacy policy</Link>.
            </p>
          </>
        );
    }
  };

  return (
    <main className="llc-filing-tool will-preview-tool">
      <header className="lf-brand-bar">
        <div className="lf-container lf-brand-inner">
          <Link to="/"><img src="/img/logo.svg" alt="GeauxPlans" className="lf-logo" /></Link>
          <Link to="/login" className="lf-login">Log in</Link>
        </div>
      </header>

      <section className="lf-intro">
        <div className="lf-container">
          <p className="lf-eyebrow">Free for Louisiana families</p>
          <h1>See your Louisiana will take shape</h1>
          <p className="lf-lede">
            Answer a few questions and watch your will fill in with your family&rsquo;s names, written for Louisiana
            law. It takes about five minutes.
          </p>
        </div>
      </section>

      <section className="lf-workspace">
        <div className="lf-container lf-grid">
          <div className="lf-form-col">
            <div className="lf-progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
              <div className="lf-progress-label">
                <span>{progress}% complete</span>
                <span>Step {step + 1} of {STEPS.length}: {STEPS[step]}</span>
              </div>
              <div className="lf-progress-track"><div className="lf-progress-fill" style={{ width: `${progress}%` }} /></div>
            </div>

            <div className="lf-card">
              {renderStep()}
              {error && <div className="lf-error" role="alert">{error}</div>}
              <div className="lf-actions">
                {step > 0 && <button type="button" className="lf-btn lf-btn-ghost" onClick={back}>Back</button>}
                {!(step === STEPS.length - 1 && unlocked) && (
                  <button type="button" className="lf-btn" onClick={next} disabled={busy}>
                    {step === STEPS.length - 1 ? 'Show my will' : 'Next'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="lf-preview-col">
            <div className="lf-preview-sticky">
              <div className="lf-tabs" role="tablist" aria-label="Will pages">
                {pages.map(p => (
                  <button
                    key={p.number}
                    type="button"
                    role="tab"
                    aria-selected={page.number === p.number}
                    className={page.number === p.number ? 'active' : ''}
                    onClick={() => setPageNumber(p.number)}
                  >
                    {p.locked && <i className="fas fa-lock" aria-hidden="true" />} Page {p.number}
                  </button>
                ))}
              </div>
              <PageView page={page} total={pages.length} />
            </div>
          </div>
        </div>
      </section>

      <footer className="lf-footer">
        <div className="lf-container">
          <p>&copy; {new Date().getFullYear()} GeauxPlans</p>
          <p>
            <Link to="/privacy-policy">Privacy</Link>
            <span aria-hidden="true"> · </span>
            <Link to="/terms">Terms</Link>
          </p>
          <p className="lf-disclaimer">
            This preview is for illustration only. It is not a will, is not valid for signing, is not legal advice, and
            does not create an attorney-client relationship.
          </p>
        </div>
      </footer>
    </main>
  );
};

export default WillPreviewTool;
