import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { submitLead } from '../services/leads';
import { checkLLCAvailability } from '../services/businessService';
import { buildFilingPdf, fitFontSize } from '../services/llcFilingPdf';
import {
  EMPTY_FILING,
  FORM_PAGES,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  STEP_PAGES,
  placeFiling,
  type FormPageKey,
  type LlcFilingData,
  type PlacedText,
} from '../data/laLlcForm';
import { PARISHES } from '../data/louisianaParishes';
import '../styles/llc-filing-tool.css';

/**
 * Free Louisiana LLC filing tool (/llc/louisiana), the top of the business ad
 * funnel. Visitors answer a few questions and watch them land on the Secretary
 * of State's own Articles of Organization packet, then download it filled in.
 *
 * The tool is the lead magnet: the lead is captured once, when the "About you"
 * step is finished, and every step offers "we'll file it for you", which hands
 * the LLC name to the paid wizard at /start-business-llc.
 */

// Per the note on the state's transmittal sheet (SS984 Rev. 10/26), businesses
// in these parishes must file online through geauxBIZ, so the paper packet is a
// worksheet for them, not something they can mail.
const ONLINE_ONLY_PARISHES = new Set([
  'Ascension', 'Bossier', 'Caddo', 'Calcasieu', 'East Baton Rouge', 'Jefferson', 'Lafayette',
  'Livingston', 'Orleans', 'Ouachita', 'Rapides', 'St. Tammany', 'Tangipahoa', 'Terrebonne',
]);

const STATE_FILING_FEE = 125;

// The words the form's instructions require in the name (R.S. 12:1306).
const SUFFIX_PATTERN = /(limited liability company|l\.\s?l\.\s?c\.|\bl\.\s?c\.)/i;
const SUFFIX_STRIP = /[,\s]*(limited liability company|l\.?\s?l\.?\s?c\.?|l\.\s?c\.)\s*$/i;

const ATTRIBUTION_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];

const STEPS = ['Your LLC', 'About you', 'Registered agent', 'Members', 'Download'];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The name without its L.L.C. suffix, as the paid wizard and the SOS search expect it. */
function bareName(name: string) {
  return name.replace(SUFFIX_STRIP, '').trim();
}

// Canvas text metrics stand in for the PDF's Helvetica, so the preview shrinks
// long answers the same way the download does.
let measureCtx: CanvasRenderingContext2D | null = null;
function previewWidth(text: string, size: number) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.5;
  measureCtx.font = `${size}px Helvetica, Arial, sans-serif`;
  return measureCtx.measureText(text).width;
}

const FormSheet: React.FC<{ page: FormPageKey; items: PlacedText[] }> = ({ page, items }) => {
  const meta = FORM_PAGES.find(p => p.key === page)!;
  return (
    <div className="lf-sheet">
      <img src={meta.image} alt={`Louisiana ${meta.label} form`} draggable={false} />
      {items.filter(i => i.page === page).map(item => {
        const size = fitFontSize(item.text, item.maxWidth, item.size, previewWidth);
        return (
          <span
            // Keyed on the text so each keystroke re-mounts the span and replays the ink-in highlight.
            key={`${item.id}:${item.text}`}
            className="lf-ink"
            style={{
              left: `${(item.x / PAGE_WIDTH) * 100}%`,
              top: `${((item.y - size * 0.85) / PAGE_HEIGHT) * 100}%`,
              fontSize: `${(size / PAGE_WIDTH) * 100}cqw`,
            }}
          >
            {item.text}
          </span>
        );
      })}
    </div>
  );
};

/** An on/off switch. */
const Switch: React.FC<{ checked: boolean; onChange: (on: boolean) => void; children: React.ReactNode }> = ({
  checked,
  onChange,
  children,
}) => (
  <label className="lf-switch">
    <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span className="lf-switch-track" aria-hidden="true"><span className="lf-switch-thumb" /></span>
    <span className="lf-switch-label">{children}</span>
  </label>
);

/** "Protect your privacy. Hire us to file for you." switch with a ? explanation. */
const PrivacyToggle: React.FC<{ checked: boolean; onChange: (on: boolean) => void }> = ({ checked, onChange }) => {
  const [showHelp, setShowHelp] = useState(false);
  return (
    <div className="lf-privacy">
      <Switch checked={checked} onChange={onChange}>Protect your privacy. Hire us to file for you.</Switch>
      <button
        type="button"
        className="lf-help"
        aria-label="What does this mean?"
        aria-expanded={showHelp}
        aria-controls="lf-privacy-help"
        onClick={() => setShowHelp(v => !v)}
      >
        ?
      </button>
      {showHelp && (
        <p id="lf-privacy-help" className="lf-help-text" role="note">
          The registered agent&rsquo;s name and address are public record on the Secretary of State&rsquo;s website.
          Turn this on and GeauxPlans files your LLC and serves as your registered agent, so our Louisiana office is
          listed instead of your home.
        </p>
      )}
    </div>
  );
};

const LlcFilingTool: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, isLoading } = useAuth();

  const [data, setData] = useState<LlcFilingData>(EMPTY_FILING);
  const [step, setStep] = useState(0);
  const [previewPage, setPreviewPage] = useState<FormPageKey>(STEP_PAGES[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot
  const leadSent = useRef(false);

  // Customers already have a dashboard; this page is for new visitors only.
  useEffect(() => {
    if (!isLoading && isAuthenticated) navigate('/my-account', { replace: true });
  }, [isLoading, isAuthenticated, navigate]);

  useEffect(() => {
    setPreviewPage(STEP_PAGES[step]);
  }, [step]);

  const items = useMemo(() => placeFiling(data), [data]);

  const set = <K extends keyof LlcFilingData>(key: K, value: LlcFilingData[K]) =>
    setData(prev => ({ ...prev, [key]: value }));

  const onText = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    set(e.target.name as keyof LlcFilingData, e.target.value as never);

  const setPerson = (index: number, key: 'name' | 'address', value: string) =>
    setData(prev => ({
      ...prev,
      people: prev.people.map((p, i) => (i === index ? { ...p, [key]: value } : p)),
    }));

  const fileForMeUrl = `/start-business-llc${data.llcName.trim() ? `?name=${encodeURIComponent(bareName(data.llcName))}` : ''}`;
  const onlineOnly = ONLINE_ONLY_PARISHES.has(data.parish);
  const myAddress = [data.street, [data.city, [data.state, data.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')]
    .filter(Boolean)
    .join(', ');

  /** Returns an error message for the current step, or null when it can move on. */
  const validate = (): string | null => {
    switch (step) {
      case 0:
        if (!data.llcName.trim()) return 'Enter the name of your LLC.';
        if (!SUFFIX_PATTERN.test(data.llcName)) {
          return 'Louisiana requires the name to include "L.L.C.", "L.C." or "Limited Liability Company".';
        }
        if (!data.parish) return 'Choose the parish where you will sign the form.';
        if (data.purpose === 'limited' && !data.limitedPurpose.trim()) return 'Describe what the LLC is limited to.';
        return null;
      case 1:
        if (!data.firstName.trim() || !data.lastName.trim()) return 'Enter your first and last name.';
        if (!EMAIL_PATTERN.test(data.email.trim())) return 'Enter a valid email address.';
        if (!data.street.trim() || !data.city.trim() || !data.state.trim() || !data.zip.trim()) {
          return 'Enter your mailing address. The state mails proof of filing there.';
        }
        return null;
      case 2:
        if (data.hireUs) return null;
        if (!data.officeStreet.trim() || !data.officeCity.trim() || !data.officeZip.trim()) {
          return 'Enter the registered office address in Louisiana.';
        }
        if (!data.agentIsMe && (!data.agentName.trim() || !data.agentAddress.trim())) {
          return 'Enter the registered agent’s name and Louisiana street address.';
        }
        return null;
      case 3:
        if (!data.people.some(p => p.name.trim() && p.address.trim())) {
          return `List at least one ${data.management === 'manager' ? 'manager' : 'member'} with an address.`;
        }
        return null;
      default:
        return null;
    }
  };

  /** Saves the lead the first time the visitor gets past "About you". Never blocks the tool. */
  const captureLead = async () => {
    if (leadSent.current) return;
    leadSent.current = true;
    const query = new URLSearchParams(location.search);
    const details: Record<string, string> = { llcName: data.llcName.trim(), parish: data.parish };
    ATTRIBUTION_PARAMS.forEach(key => {
      const value = query.get(key);
      if (value) details[key] = value;
    });
    const response = await submitLead({
      source: 'lead_magnet_la_llc_filing',
      name: `${data.firstName.trim()} ${data.lastName.trim()}`,
      email: data.email.trim(),
      phone: data.phone.trim(),
      details,
      website,
    });
    // The visitor still gets their form. A failed save is logged, and the next
    // attempt (if they come back to this step) can try again.
    if (!response.success) {
      leadSent.current = false;
      console.error('LLC tool lead not saved:', response.error);
    }
  };

  const next = async () => {
    const problem = validate();
    setError(problem);
    if (problem) return;

    if (step === 0) {
      // Check the name with the Secretary of State. A taken name stops here;
      // an unreachable lookup never blocks the free tool and shows nothing.
      setBusy(true);
      const response = await checkLLCAvailability(bareName(data.llcName));
      setBusy(false);
      if (response.success && response.data?.available === false) {
        setError(response.data.message || 'An LLC with this name is already registered in Louisiana. Try another name.');
        return;
      }
    }

    if (step === 1) {
      void captureLead();
      // Most people are their own registered agent at their own address.
      setData(prev => ({
        ...prev,
        officeStreet: prev.officeStreet || (prev.state.trim().toUpperCase() === 'LA' ? prev.street : ''),
        officeCity: prev.officeCity || (prev.state.trim().toUpperCase() === 'LA' ? prev.city : ''),
        officeZip: prev.officeZip || (prev.state.trim().toUpperCase() === 'LA' ? prev.zip : ''),
      }));
    }

    if (step === 2) {
      setData(prev => {
        const first = prev.people[0];
        if (first.name.trim() || first.address.trim()) return prev;
        return { ...prev, people: [{ name: `${prev.firstName.trim()} ${prev.lastName.trim()}`, address: myAddress }, ...prev.people.slice(1)] };
      });
    }

    setStep(s => Math.min(s + 1, STEPS.length - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const back = () => {
    setError(null);
    setStep(s => Math.max(s - 1, 0));
  };

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const bytes = await buildFilingPdf(data);
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${bareName(data.llcName).replace(/[^\w-]+/g, '-') || 'LLC'}-Louisiana-Articles-of-Organization.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setDownloaded(true);
    } catch (err) {
      console.error('LLC packet build failed:', err);
      setError('We couldn’t build your PDF. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const progress = Math.round((step / (STEPS.length - 1)) * 100);

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <>
            <h2>Name your LLC</h2>
            <label className="lf-field">
              <span>LLC name</span>
              <input
                name="llcName"
                // A new company's name; the browser's list of past entries only
                // suggests names typed before (or by someone else on this computer).
                autoComplete="off"
                value={data.llcName}
                onChange={onText}
                placeholder="Bayou Coffee Roasters, L.L.C."
              />
            </label>
            {data.llcName.trim() && !SUFFIX_PATTERN.test(data.llcName) && (
              <button type="button" className="lf-link-btn" onClick={() => set('llcName', `${data.llcName.trim()}, L.L.C.`)}>
                Add &ldquo;, L.L.C.&rdquo; to the end
              </button>
            )}
            <label className="lf-field">
              <span>Parish where you&rsquo;ll sign (usually where the business is)</span>
              <select name="parish" value={data.parish} onChange={onText}>
                <option value="">Choose a parish</option>
                {PARISHES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <fieldset className="lf-choice">
              <legend>Who runs the LLC?</legend>
              <label>
                <input type="radio" checked={data.management === 'member'} onChange={() => set('management', 'member')} />
                <span><strong>The owners (member-managed).</strong> Most small LLCs.</span>
              </label>
              <label>
                <input type="radio" checked={data.management === 'manager'} onChange={() => set('management', 'manager')} />
                <span><strong>Appointed managers (manager-managed).</strong> Common with silent investors.</span>
              </label>
            </fieldset>
            <label className="lf-check">
              <input
                type="checkbox"
                checked={data.purpose === 'limited'}
                onChange={e => set('purpose', e.target.checked ? 'limited' : 'any')}
              />
              <span>Limit what this LLC is allowed to do (rare; most leave this unchecked)</span>
            </label>
            {data.purpose === 'limited' && (
              <label className="lf-field">
                <span>The LLC is limited to</span>
                <input name="limitedPurpose" value={data.limitedPurpose} onChange={onText} />
              </label>
            )}
          </>
        );
      case 1:
        return (
          <>
            <h2>About you</h2>
            <p className="lf-sub">You&rsquo;re the organizer. The state mails proof of filing to this address.</p>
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
            <div className="lf-row">
              <label className="lf-field"><span>First name</span>
                <input name="firstName" value={data.firstName} onChange={onText} autoComplete="given-name" />
              </label>
              <label className="lf-field"><span>Last name</span>
                <input name="lastName" value={data.lastName} onChange={onText} autoComplete="family-name" />
              </label>
            </div>
            <div className="lf-row">
              <label className="lf-field"><span>Email</span>
                <input type="email" name="email" value={data.email} onChange={onText} autoComplete="email" />
              </label>
              <label className="lf-field"><span>Phone (optional)</span>
                <input type="tel" name="phone" value={data.phone} onChange={onText} autoComplete="tel" />
              </label>
            </div>
            <label className="lf-field"><span>Street address</span>
              <input name="street" value={data.street} onChange={onText} autoComplete="street-address" />
            </label>
            <div className="lf-row lf-row-3">
              <label className="lf-field"><span>City</span>
                <input name="city" value={data.city} onChange={onText} autoComplete="address-level2" />
              </label>
              <label className="lf-field"><span>State</span>
                <input name="state" value={data.state} onChange={onText} autoComplete="address-level1" maxLength={20} />
              </label>
              <label className="lf-field"><span>ZIP</span>
                <input name="zip" value={data.zip} onChange={onText} autoComplete="postal-code" inputMode="numeric" maxLength={10} />
              </label>
            </div>
            <fieldset className="lf-choice">
              <legend>How fast should the state process it?</legend>
              <label><input type="radio" checked={data.serviceLevel === 'routine'} onChange={() => set('serviceLevel', 'routine')} />
                <span><strong>Routine</strong>, no extra fee</span></label>
              <label><input type="radio" checked={data.serviceLevel === 'expedite'} onChange={() => set('serviceLevel', 'expedite')} />
                <span><strong>Expedite</strong>, +$35, about 24 hours</span></label>
              <label><input type="radio" checked={data.serviceLevel === 'priority'} onChange={() => set('serviceLevel', 'priority')} />
                <span><strong>Priority expedite</strong>, +$60, 2&ndash;4 hours</span></label>
            </fieldset>
          </>
        );
      case 2:
        return (
          <>
            <h2>Registered office and agent</h2>
            <p className="lf-sub">
              Every Louisiana LLC needs a street address in Louisiana (not a P.O. box) and a registered agent there
              to receive legal papers.
            </p>
            <PrivacyToggle checked={data.hireUs} onChange={on => set('hireUs', on)} />
            {data.hireUs ? (
              <div className="lf-tip">
                GeauxPlans will file your LLC and serve as its registered agent. Our Louisiana office goes on the
                public record instead of your address. You&rsquo;ll pick a filing package at the end.
              </div>
            ) : (
            <>
            <label className="lf-field"><span>Registered office street address</span>
              <input name="officeStreet" value={data.officeStreet} onChange={onText} />
            </label>
            <div className="lf-row">
              <label className="lf-field"><span>City</span>
                <input name="officeCity" value={data.officeCity} onChange={onText} />
              </label>
              <label className="lf-field"><span>ZIP</span>
                <input name="officeZip" value={data.officeZip} onChange={onText} inputMode="numeric" maxLength={10} />
              </label>
            </div>
            <div className="lf-switch-row">
              <Switch checked={data.agentIsMe} onChange={on => set('agentIsMe', on)}>
                I&rsquo;ll be the registered agent, at the registered office
              </Switch>
            </div>
            {!data.agentIsMe && (
              <>
                <div className="lf-warning lf-agent-risk" role="note">
                  <strong>Choose your registered agent carefully.</strong>
                  <ul>
                    <li>
                      Lawsuits and state notices for your LLC go to this person. If they miss one, a court can rule
                      against your LLC without you ever hearing about it.
                    </li>
                    <li>
                      They must be at that Louisiana street address during business hours. A friend or relative who
                      moves, travels or forgets leaves your LLC exposed.
                    </li>
                    <li>
                      An LLC without a working registered agent can lose its good standing with the Secretary of State.
                    </li>
                  </ul>
                  <button
                    type="button"
                    className="lf-btn lf-btn-block"
                    onClick={() => setData(prev => ({ ...prev, hireUs: true, agentIsMe: true }))}
                  >
                    Make GeauxPlans my registered agent
                  </button>
                  <span className="lf-agent-risk-note">
                    A Louisiana law firm&rsquo;s office, staffed full time, that forwards everything to you.
                  </span>
                </div>
                <label className="lf-field"><span>Agent&rsquo;s full name</span>
                  <input name="agentName" value={data.agentName} onChange={onText} />
                </label>
                <label className="lf-field"><span>Agent&rsquo;s Louisiana street address</span>
                  <input name="agentAddress" value={data.agentAddress} onChange={onText} />
                </label>
              </>
            )}
            </>
            )}
          </>
        );
      case 3: {
        const role = data.management === 'manager' ? 'manager' : 'member';
        return (
          <>
            <h2>{role === 'manager' ? 'First managers' : 'Members'}</h2>
            <p className="lf-sub">
              List each {role} with a street address (not a P.O. box). The form has room for three.
            </p>
            {data.people.map((p, i) => (
              <div className="lf-person" key={i}>
                <label className="lf-field"><span>Full name</span>
                  <input value={p.name} onChange={e => setPerson(i, 'name', e.target.value)} />
                </label>
                <label className="lf-field"><span>Street address</span>
                  <input value={p.address} onChange={e => setPerson(i, 'address', e.target.value)} />
                </label>
                {data.people.length > 1 && (
                  <button
                    type="button"
                    className="lf-link-btn"
                    onClick={() => set('people', data.people.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {data.people.length < 3 && (
              <button
                type="button"
                className="lf-link-btn"
                onClick={() => set('people', [...data.people, { name: '', address: '' }])}
              >
                + Add another {role}
              </button>
            )}
          </>
        );
      }
      default:
        if (data.hireUs) {
          return (
            <>
              <h2>Your forms are ready for us to file</h2>
              <p className="lf-sub">
                Choose a filing package and GeauxPlans files your LLC with the Secretary of State, with GeauxPlans as
                your registered agent so your address stays off the public record.
              </p>
              <Link to={fileForMeUrl} className="lf-btn lf-btn-block">Choose my filing package</Link>
              <h3>What happens next</h3>
              <ol className="lf-next">
                <li>Pick a package. The state filing fee is included in the price.</li>
                <li>We prepare and file your Articles of Organization and Initial Report.</li>
                <li>We serve as your registered agent and forward any legal papers to you.</li>
              </ol>
              <button type="button" className="lf-link-btn" onClick={() => { set('hireUs', false); setStep(2); }}>
                I&rsquo;d rather file it myself
              </button>
            </>
          );
        }
        return (
          <>
            <h2>Your filing packet is ready</h2>
            <p className="lf-sub">
              It includes the transmittal sheet, the Articles of Organization and the Initial Report, filled in with
              your answers.
            </p>
            <button type="button" className="lf-btn lf-btn-block" onClick={download} disabled={busy}>
              {busy ? 'Building your PDF…' : downloaded ? 'Download again' : 'Download my filled-in forms'}
            </button>
            {onlineOnly && (
              <div className="lf-warning">
                <strong>{data.parish} Parish files online only.</strong> The state requires businesses in your parish
                to file through geauxBIZ, so use this packet as your worksheet when you file there.
              </div>
            )}
            <h3>What&rsquo;s left before your LLC exists</h3>
            <ol className="lf-next">
              <li>Sign the Articles of Organization in front of a Louisiana notary.</li>
              <li>
                Sign the Initial Report. Your registered agent signs the agent&rsquo;s affidavit on the same page, also
                in front of a notary.
              </li>
              <li>
                {onlineOnly
                  ? `File on geauxBIZ and pay the $${STATE_FILING_FEE} state fee.`
                  : `File online on geauxBIZ, or mail all three pages with a $${STATE_FILING_FEE} check to the Secretary of State.`}
              </li>
              <li>Then get an EIN, open a business bank account and write an operating agreement.</li>
            </ol>
          </>
        );
    }
  };

  return (
    <main className="llc-filing-tool">
      <header className="lf-brand-bar">
        <div className="lf-container lf-brand-inner">
          <Link to="/"><img src="/img/logo.svg" alt="GeauxPlans" className="lf-logo" /></Link>
          <Link to="/login" className="lf-login">Log in</Link>
        </div>
      </header>

      <section className="lf-intro">
        <div className="lf-container">
          <p className="lf-eyebrow">Free for Louisiana businesses</p>
          <h1>Start your Louisiana LLC</h1>
          <p className="lf-lede">
            Fill out the Secretary of State&rsquo;s Articles of Organization right here and watch your answers appear
            on the official form. Download it free, ready to sign and file. The state&rsquo;s filing fee is
            ${STATE_FILING_FEE}.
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
                {step < STEPS.length - 1 && (
                  <button type="button" className="lf-btn" onClick={next} disabled={busy}>
                    {busy ? 'Checking name…' : 'Next'}
                  </button>
                )}
              </div>
            </div>

            <aside className="lf-offer">
              <h3>Rather we file it for you?</h3>
              <p>
                GeauxPlans prepares and files your LLC, can serve as your registered agent, and adds an operating
                agreement and EIN if you want them.
              </p>
              <Link to={fileForMeUrl} className="lf-btn lf-btn-outline">See filing packages</Link>
            </aside>
          </div>

          <div className="lf-preview-col">
            <div className="lf-preview-sticky">
              <div className="lf-tabs" role="tablist">
                {FORM_PAGES.map(p => (
                  <button
                    key={p.key}
                    type="button"
                    role="tab"
                    aria-selected={previewPage === p.key}
                    className={previewPage === p.key ? 'active' : ''}
                    onClick={() => setPreviewPage(p.key)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <FormSheet page={previewPage} items={items} />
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
            This tool fills in the Louisiana Secretary of State&rsquo;s public forms with your answers. It is not legal
            advice, does not create an attorney-client relationship, and GeauxPlans does not file anything unless you
            order a filing package. We save your contact details, LLC name and parish so we can follow up; your other answers stay in your
            browser.
          </p>
        </div>
      </footer>
    </main>
  );
};

export default LlcFilingTool;
