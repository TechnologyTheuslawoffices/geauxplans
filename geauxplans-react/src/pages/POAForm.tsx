import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import api from '../services/api';
import AIAttorneyChat from './AIAttorneyChat';
import DocPreviewPane from '../components/DocPreviewPane';
import FillNowReminder from '../components/FillNowReminder';
import { clearFillNowDraft, readFillNowDraft, writeFillNowDraft, type FillNowPlan } from '../data/fillNow';
import QuestionPage, { type PageDef, type InterviewContext } from '../interview/QuestionPage';
import { PAGES } from '../interview/pages';
import { runChecks } from '../interview/engine';
import { applyPlanAnswers, pageName, stepNumber } from '../interview/interview';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA, type FormData, type Party } from '../interview/formData';
import '../styles/poa-form.css';

/**
 * Deep merge two objects, ensuring all fields from defaults exist
 * Arrays from saved data replace defaults (not merged)
 */
function deepMerge<T extends Record<string, any>>(defaults: T, saved: Partial<T>): T {
  const result = { ...defaults };

  for (const key in saved) {
    const savedValue = saved[key];
    if (savedValue !== undefined && savedValue !== null) {
      if (
        typeof savedValue === 'object' &&
        !Array.isArray(savedValue) &&
        typeof defaults[key] === 'object' &&
        !Array.isArray(defaults[key])
      ) {
        // Recursively merge objects
        result[key] = deepMerge(defaults[key], savedValue as any);
      } else {
        // Use saved value (including arrays)
        (result as any)[key] = savedValue;
      }
    }
  }

  return result;
}

// The HCD "choose specific treatments" step now only offers Nutrition and
// Hydration. Older saved records may still carry removed codes ('Vent', 'CPR');
// strip them so they can't reach the review page or document generation.
const ALLOWED_HCD_CODES = ['Nutr', 'Hydr'];
function stripRemovedHcdCodes(data: FormData): FormData {
  let next = data;
  const clientPicks = next.hcd?.client_hcds;
  if (Array.isArray(clientPicks) && clientPicks.some((c) => !ALLOWED_HCD_CODES.includes(c))) {
    next = { ...next, hcd: { ...next.hcd, client_hcds: clientPicks.filter((c) => ALLOWED_HCD_CODES.includes(c)) } };
  }
  const spousePicks = next.spouse_hcd?.spouse_hcds;
  if (Array.isArray(spousePicks) && spousePicks.some((c) => !ALLOWED_HCD_CODES.includes(c))) {
    next = { ...next, spouse_hcd: { ...next.spouse_hcd, spouse_hcds: spousePicks.filter((c) => ALLOWED_HCD_CODES.includes(c)) } };
  }
  return next;
}

interface POAFormProps {
  /**
   * Fill Now mode: this interview opened before payment, beside a live locked
   * preview of the documents (data/fillNow.ts). Answers stay in this browser
   * and the last step goes to checkout instead of submitting.
   */
  fillNow?: FillNowPlan;
}

const POAForm: React.FC<POAFormProps> = ({ fillNow }) => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const { addEstatePlan } = useCart();
  // Fill Now: whether the plan is for two people, picked on the page. Resumes
  // as whichever variant the visitor last saved answers for.
  const [couple, setCouple] = useState<boolean>(
    () => Boolean(fillNow && !readFillNowDraft(fillNow.soloType) && readFillNowDraft(fillNow.coupleType))
  );
  const formType = fillNow
    ? (couple ? fillNow.coupleType : fillNow.soloType)
    : searchParams.get('type') || 'powerOfAttorneyForm';
  // A specific set to open by its submission id. When present the load is
  // id-centric (GET /submissions/:id); otherwise we fall back to the newest set
  // of this form type (GET /submissions/by-type/:formType).
  const submissionId = searchParams.get('submission');

  const [currentPage, setCurrentPage] = useState(0);
  const [formData, setFormData] = useState<FormData>(initialFormData);
  // Intake mode: the guided form, or the conversational AI attorney. Both edit
  // the SAME formData below; the toggle only swaps which UI renders.
  const [mode, setMode] = useState<'form' | 'ai'>('form');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [existingSubmissionId, setExistingSubmissionId] = useState<number | null>(null);
  const [submissionNumber, setSubmissionNumber] = useState<number | null>(null);
  // Edit-access gate. `accessChecked` stays false until the load resolves so we
  // never flash the editable form; `accessExpired` locks it out entirely once
  // the backend reports the grace period is over.
  const [accessChecked, setAccessChecked] = useState<boolean>(false);
  const [accessExpired, setAccessExpired] = useState<boolean>(false);
  const [accessMessage, setAccessMessage] = useState<string>('');
  // Screen-only state the question lists read as `ui.*` (never saved).
  const [ui, setUi] = useState<Record<string, any>>({ hasOtherParties: '', collapsed: {} });
  const setHasOtherParties = (value: string) => setUi((prev) => ({ ...prev, hasOtherParties: value }));
  const collapsedAgentPanels: Record<string, boolean> = ui.collapsed || {};
  const toggleAgentPanel = (id: string) =>
    setUi((prev) => ({ ...prev, collapsed: { ...prev.collapsed, [id]: !prev.collapsed?.[id] } }));

  // Merge a partial-FormData patch from the AI attorney into shared state. Reuses
  // the module-level deepMerge (recurses into objects, replaces arrays wholesale),
  // so the attorney's fields land exactly where the guided form reads them.
  const applyAiPatch = useCallback(
    (patch: any) => setFormData((prev) => deepMerge(prev, patch)),
    []
  );

  const formConfig = FORM_TYPES[formType] || FORM_TYPES.powerOfAttorneyForm;
  const pages = formConfig.pages;

  // WordPress numbers the flow Start=1, Personal Information=2, Other Parties=3,
  // ... HCD=10. The spouse and children pages fold into the "Personal
  // Information" section (Step 2), so they share its number and are not counted
  // separately. This keeps Executors=5, RLT=6, DOR=7, FPOA=8, HCPOA=9, HCD=10 on
  // the trust flow (and FPOA=5 on the POA-only flow) regardless of solo vs
  // 2-person, matching the legacy site.
  const getStepNumber = (pageKey: string): number => stepNumber(formType, pageKey);

  // Load existing submission
  useEffect(() => {
    // Fill Now keeps answers in this browser only; there is no account yet.
    if (fillNow) {
      const draft = readFillNowDraft<FormData>(formType);
      if (draft) setFormData(stripRemovedHcdCodes(deepMerge(initialFormData, draft)));
      setAccessChecked(true);
      return;
    }

    // Answers given in the Fill Now tool before paying, used to start a fresh
    // interview. Never applied over a set already saved on the server.
    const applyFillNowDraft = () => {
      const draft = readFillNowDraft<FormData>(formType);
      if (!draft) return;
      setFormData(stripRemovedHcdCodes(deepMerge(initialFormData, draft)));
      setSaveMessage('Your answers from the preview were filled in successfully. Review them and continue.');
      setTimeout(() => setSaveMessage(''), 8000);
    };

    const loadSubmission = async () => {
      let loaded = false;
      try {
        // Open a specific set by id when the URL names one; otherwise load the
        // newest set of this form type as a convenience fallback.
        const openedById = Boolean(submissionId);
        const response = openedById
          ? await api.get(`/submissions/${submissionId}`)
          : await api.get(`/submissions/by-type/${formType}`);
        if (response.success && response.data) {
          const data = response.data as any;
          if (openedById) {
            // The user explicitly opened this exact set (the Dashboard "edit"
            // link). Grace period over → lock the page so they can't waste time
            // filling a form they can't save.
            if (data.canEdit === false) {
              setAccessExpired(true);
              setAccessMessage(
                data.accessMessage ||
                  'Your editing period has expired. Purchase a subscription to continue editing.'
              );
              return;
            }
          } else {
            // Bare form URL — a new Stripe purchase or the geaux tester. Each is
            // a fresh start, so only RESUME an in-progress draft (the mid-fill
            // refresh case, where the id lives only in React state). A completed
            // set is a finished purchase and a lapsed set is locked; never adopt
            // or lock onto either here — fall through to a brand-new form. The
            // Dashboard's ?submission=<id> link is the way to reopen those.
            if (data.submissionStatus !== 'inprogress') {
              applyFillNowDraft();
              loaded = true;
              return;
            }
          }
          // Bind saves to this exact set so PUT /:id targets the right row.
          if (data.id) {
            setExistingSubmissionId(data.id);
          }
          if (data.submissionNumber != null) {
            setSubmissionNumber(data.submissionNumber);
          }
          if (data.formData) {
            // Deep merge saved data with initial data to ensure all required fields exist
            const savedData = data.formData;
            const mergedData = stripRemovedHcdCodes(deepMerge(initialFormData, savedData));
            setFormData(mergedData);
            loaded = true;
          }
        }
      } catch (error) {
        console.error('Failed to load submission:', error);
      } finally {
        if (!loaded && !submissionId) applyFillNowDraft();
        setAccessChecked(true);
      }
    };

    if (isAuthenticated) {
      loadSubmission();
    } else {
      setAccessChecked(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fillNow is fixed for the page's life
  }, [formType, submissionId, isAuthenticated]);

  // Fill Now: keep every answer in this browser as it is given.
  useEffect(() => {
    if (fillNow && accessChecked) writeFillNowDraft(formType, formData);
  }, [fillNow, accessChecked, formType, formData]);

  const chooseCouple = (value: boolean) => {
    if (!fillNow || value === couple) return;
    // One set of answers per tool: drop the variant being left.
    clearFillNowDraft(formType);
    setCouple(value);
    setCurrentPage(0);
  };

  // Answers the plan decides (interview.json planAnswers), e.g. married.
  useEffect(() => {
    setFormData((prev) => applyPlanAnswers(prev, formType));
  }, [formType]);

  const updateFormData = useCallback((section: string, field: string, value: any) => {
    setFormData(prev => ({
      ...prev,
      [section]: {
        ...(prev as any)[section],
        [field]: value,
      },
    }));
    // Clear error for this field
    setErrors(prev => {
      const newErrors = { ...prev };
      delete newErrors[`${section}.${field}`];
      return newErrors;
    });
  }, []);

  const updateNestedFormData = useCallback((path: string, value: any) => {
    setFormData(prev => {
      const newData = { ...prev };
      const parts = path.split('.');
      let current: any = newData;
      for (let i = 0; i < parts.length - 1; i++) {
        if (current[parts[i]] === undefined) {
          current[parts[i]] = {};
        }
        current = current[parts[i]];
      }
      current[parts[parts.length - 1]] = value;
      return newData;
    });
  }, []);

  const getOrdinalLabel = (index: number): string => {
    const ordinals = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
    return ordinals[index] || `${index + 1}th`;
  };

  // Beneficiary options: agents/parties plus any children (WP pulls from both pools).
  const getBeneficiaryOptions = (): string[] => {
    const partyNames = (formData.people_or_entities_who_will_serve_as_agents?.parties || [])
      .map((p) => getPartyDisplayName(p))
      .filter(Boolean);
    const childNames = (formData.children || [])
      .map((c) => [c.first_name, c.middle_name, c.surname, c.suffix].map((s) => (s || '').trim()).filter(Boolean).join(' '))
      .filter(Boolean);
    return Array.from(new Set([...partyNames, ...childNames]));
  };

  // Narrow an option list to the names not already chosen elsewhere in the same
  // group (e.g. another trustee slot), while keeping this control's own current
  // value so it still renders its selected label. Prevents naming one person to
  // two trustee roles at once.
  const availableOptions = (
    options: string[],
    used: Array<string | undefined>,
    current: string,
  ): string[] => {
    const taken = new Set(used.filter((u): u is string => Boolean(u) && u !== current));
    return options.filter((o) => o === current || !taken.has(o));
  };

  // ---- Trust: successor trustees group ----
  const addTrustee = () => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, trustees: [...(prev.trust_info.trustees || []), { trustee_to_serve: '', second_trustee_person_to_serve: '' }] },
  }));
  const removeTrustee = (index: number) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, trustees: (prev.trust_info.trustees || []).filter((_, i) => i !== index) },
  }));
  const updateTrustee = (index: number, field: 'trustee_to_serve' | 'second_trustee_person_to_serve', value: string) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, trustees: (prev.trust_info.trustees || []).map((t, i) => i === index ? { ...t, [field]: value } : t) },
  }));

  // ---- Trust: specific bequests group ----
  const addBequest = () => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, specific_bequests: [...(prev.trust_info.specific_bequests || []), { recipient: '', description: '', multiple_recipients: 'No', second_recipient: '' }] },
  }));
  const removeBequest = (index: number) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, specific_bequests: (prev.trust_info.specific_bequests || []).filter((_, i) => i !== index) },
  }));
  const updateBequest = (index: number, field: 'recipient' | 'description' | 'multiple_recipients' | 'second_recipient', value: string) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, specific_bequests: (prev.trust_info.specific_bequests || []).map((b, i) => i === index ? { ...b, [field]: value } : b) },
  }));

  // ---- Trust: final residuary distributions group ----
  const addDistribution = () => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, residuary_distribution: [...(prev.trust_info.residuary_distribution || []), { recipient: '', share_percent: '', how_receive: 'Outright', trust_until_age: '' }] },
  }));
  const removeDistribution = (index: number) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, residuary_distribution: (prev.trust_info.residuary_distribution || []).filter((_, i) => i !== index) },
  }));
  const updateDistribution = (index: number, field: 'recipient' | 'share_percent' | 'how_receive' | 'trust_until_age', value: string) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, residuary_distribution: (prev.trust_info.residuary_distribution || []).map((d, i) => i === index ? { ...d, [field]: value } : d) },
  }));

  // ---- Will: specific bequests group (mirrors the trust helpers, on will_info) ----
  const addWillBequest = () => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, specific_bequests: [...(prev.will_info.specific_bequests || []), { recipient: '', description: '', multiple_recipients: 'No', second_recipient: '' }] },
  }));
  const removeWillBequest = (index: number) => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, specific_bequests: (prev.will_info.specific_bequests || []).filter((_, i) => i !== index) },
  }));
  const updateWillBequest = (index: number, field: 'recipient' | 'description' | 'multiple_recipients' | 'second_recipient', value: string) => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, specific_bequests: (prev.will_info.specific_bequests || []).map((b, i) => i === index ? { ...b, [field]: value } : b) },
  }));

  // ---- Will: residuary distributions group ----
  const addWillDistribution = () => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, residuary_distribution: [...(prev.will_info.residuary_distribution || []), { recipient: '', share_percent: '', how_receive: 'Outright', trust_until_age: '' }] },
  }));
  const removeWillDistribution = (index: number) => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, residuary_distribution: (prev.will_info.residuary_distribution || []).filter((_, i) => i !== index) },
  }));
  const updateWillDistribution = (index: number, field: 'recipient' | 'share_percent' | 'how_receive' | 'trust_until_age', value: string) => setFormData(prev => ({
    ...prev,
    will_info: { ...prev.will_info, residuary_distribution: (prev.will_info.residuary_distribution || []).map((d, i) => i === index ? { ...d, [field]: value } : d) },
  }));

  // ---- Shared: nested "In Trust" detail for a residuary row ----
  // Trust and will residuary lists have the same row shape, so one mutation
  // helper (keyed by section) and one renderer serve both. `mut` receives a
  // shallow copy of the target row and returns the replacement.
  type ResidSectionKey = 'trust_info' | 'will_info';
  const mutateResidRow = (section: ResidSectionKey, index: number, mut: (row: any) => any) =>
    setFormData(prev => {
      const info: any = prev[section];
      const list = (info.residuary_distribution || []).map((d: any, i: number) => (i === index ? mut({ ...d }) : d));
      return { ...prev, [section]: { ...info, residuary_distribution: list } } as typeof prev;
    });

  // The nested age/trustee/education block shown when a beneficiary receives
  // "In Trust". The legacy single `trust_until_age` is kept synced to the first
  // age so older submissions and the backend's single-age fallback still work.
  const renderInTrustDetails = (section: ResidSectionKey, d: any, index: number) => {
    const trusteeOptions = getBeneficiaryOptions();
    const beneficiaryName = d.recipient || 'this beneficiary';
    const ages: string[] = (d.distribution_ages && d.distribution_ages.length)
      ? d.distribution_ages
      : [d.trust_until_age || ''];
    // Successor trustees are stored as objects ({ person, co-trustee }); tolerate
    // older submissions that stored bare name strings by normalizing on read.
    const normSucc = (arr: any): Array<{ person_to_serve: string; second_person_to_serve: string }> =>
      (arr || []).map((s: any) => typeof s === 'string'
        ? { person_to_serve: s, second_person_to_serve: '' }
        : { person_to_serve: s?.person_to_serve || '', second_person_to_serve: s?.second_person_to_serve || '' });
    const successors = normSucc(d.successor_trustees);
    // Every trustee slot in this beneficiary's trust — initial, its co-trustee, and
    // each successor pair — so a person named to one is dropped from the others.
    const usedTrustees: Array<string | undefined> = [
      d.initial_trustee,
      d.initial_co_trustee,
      ...successors.flatMap((s) => [s.person_to_serve, s.second_person_to_serve]),
    ];
    return (
      <div className="mt-2 pt-3 border-top">
        {/* ---- Distribution Ages ---- */}
        <h5>Distribution Ages</h5>
        <p className="text-muted small">
          Enter distribution ages; you can enter as many ages (i.e., have as many distributions) as you like.
          Distributions will be staggered equally based on the number of ages you enter. For example, if you wish for
          there to be three distributions and you enter ages 25, 30, and 35, then one-third (1/3) of the trust assets
          will be distributed outright to the beneficiary at age 25, followed by another one-third (1/3) at age 30, and
          the final one-third (1/3) at age 35 at which time the trust will terminate. Of course, distributions can be
          made for the maintenance, education, support, or health of the beneficiary prior to the age(s) you set for
          final distribution.
        </p>
        {ages.map((age, ai) => (
          <div key={ai} className="mb-2" style={{ maxWidth: 360 }}>
            <label className="form-label">Age of Beneficiary for {getOrdinalLabel(ai)} Distribution</label>
            <div className="d-flex align-items-center">
              <input
                type="number" min={18} max={99} className="form-control" placeholder="25" value={age}
                onChange={(e) => mutateResidRow(section, index, (r) => {
                  const base = (r.distribution_ages && r.distribution_ages.length) ? [...r.distribution_ages] : [r.trust_until_age || ''];
                  base[ai] = e.target.value;
                  return { ...r, distribution_ages: base, trust_until_age: base[0] || '' };
                })}
              />
              {ages.length > 1 && (
                <button
                  type="button" className="btn btn-sm btn-link text-danger ms-2"
                  onClick={() => mutateResidRow(section, index, (r) => {
                    const base = (r.distribution_ages && r.distribution_ages.length) ? [...r.distribution_ages] : [r.trust_until_age || ''];
                    const next = base.filter((_: string, i2: number) => i2 !== ai);
                    return { ...r, distribution_ages: next, trust_until_age: next[0] || '' };
                  })}
                >×</button>
              )}
            </div>
          </div>
        ))}
        <button
          type="button" className="btn btn-sm btn-outline-secondary"
          onClick={() => mutateResidRow(section, index, (r) => {
            const base = (r.distribution_ages && r.distribution_ages.length) ? [...r.distribution_ages] : [r.trust_until_age || ''];
            return { ...r, distribution_ages: [...base, ''] };
          })}
        >+ Add another age</button>
        <p className="text-muted small mt-2">
          TIP: Only add another if you want to create an additional stage of distribution. If you're done, no need to
          add more.
        </p>

        {/* ---- Trustees ---- */}
        <h5 className="mt-3">Trustees</h5>
        <p className="text-muted small">
          Assets distributed to {beneficiaryName} will be held in trust. The trust stipulates how the assets should be
          managed, and how, when and to whom the assets will be distributed. Assets inside the trust are managed by a
          Trustee who has legal responsibility for managing and overseeing trust proceeds.
        </p>
        <p className="text-muted small">
          You may select Co-Trustees (more than one person) to serve at the same time. Decisions of Co-Trustees would
          be made jointly by mutual consent.
        </p>

        <label className="form-label fw-semibold">Initial Trustees</label>
        <p className="text-muted small">Select the initial Trustee or initial Co-Trustees for this beneficiary's Trust.</p>
        <div className="row">
          <div className="col-md-6 mb-3">
            <label className="form-label">Select the person you want to serve:</label>
            <select
              className="form-select" value={d.initial_trustee || ''}
              onChange={(e) => mutateResidRow(section, index, (r) => ({ ...r, initial_trustee: e.target.value }))}
            >
              <option value="">Select trustee...</option>
              {availableOptions(trusteeOptions, usedTrustees, d.initial_trustee || '').map((name) => (<option key={name} value={name}>{name}</option>))}
            </select>
          </div>
          <div className="col-md-6 mb-3">
            <label className="form-label">If you want to appoint a second person to serve at the same time as the person to the left, select them here:</label>
            <select
              className="form-select" value={d.initial_co_trustee || ''}
              onChange={(e) => mutateResidRow(section, index, (r) => ({ ...r, initial_co_trustee: e.target.value }))}
            >
              <option value="">None</option>
              {availableOptions(trusteeOptions, usedTrustees, d.initial_co_trustee || '').map((name) => (<option key={name} value={name}>{name}</option>))}
            </select>
          </div>
        </div>

        <label className="form-label fw-semibold">Successor Trustees</label>
        <div className="mb-2">
          <label className="form-label">Do you want to appoint successor Trustees for this beneficiary's Trust?</label>
          <select
            className="form-select" style={{ maxWidth: 160 }} value={d.has_successor_trustees || 'No'}
            onChange={(e) => mutateResidRow(section, index, (r) => ({ ...r, has_successor_trustees: e.target.value }))}
          >
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
          {d.has_successor_trustees === 'Yes' && (
            <div className="mt-2">
              <p className="text-muted small">Enter the Successor Trustees:</p>
              {successors.map((s, si) => (
                <div key={si} className="card mb-2">
                  <div className="card-header d-flex justify-content-between align-items-center">
                    <span>{getOrdinalLabel(si)} Successor Trustee</span>
                    <button
                      type="button" className="btn btn-sm btn-link text-danger p-0"
                      onClick={() => mutateResidRow(section, index, (r) => ({
                        ...r, successor_trustees: normSucc(r.successor_trustees).filter((_, i2: number) => i2 !== si),
                      }))}
                    >×</button>
                  </div>
                  <div className="card-body">
                    <div className="row">
                      <div className="col-md-6 mb-3">
                        <label className="form-label">Select the person you want to serve:</label>
                        <select
                          className="form-select" value={s.person_to_serve}
                          onChange={(e) => mutateResidRow(section, index, (r) => {
                            const next = normSucc(r.successor_trustees);
                            next[si] = { ...next[si], person_to_serve: e.target.value };
                            return { ...r, successor_trustees: next };
                          })}
                        >
                          <option value="">Select successor trustee...</option>
                          {availableOptions(trusteeOptions, usedTrustees, s.person_to_serve).map((name) => (<option key={name} value={name}>{name}</option>))}
                        </select>
                      </div>
                      <div className="col-md-6 mb-3">
                        <label className="form-label">If you want to appoint a second person to serve at the same time as the person to the left, select them here:</label>
                        <select
                          className="form-select" value={s.second_person_to_serve}
                          onChange={(e) => mutateResidRow(section, index, (r) => {
                            const next = normSucc(r.successor_trustees);
                            next[si] = { ...next[si], second_person_to_serve: e.target.value };
                            return { ...r, successor_trustees: next };
                          })}
                        >
                          <option value="">None</option>
                          {availableOptions(trusteeOptions, usedTrustees, s.second_person_to_serve).map((name) => (<option key={name} value={name}>{name}</option>))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              <button
                type="button" className="btn btn-sm btn-outline-secondary"
                onClick={() => mutateResidRow(section, index, (r) => ({
                  ...r, successor_trustees: [...normSucc(r.successor_trustees), { person_to_serve: '', second_person_to_serve: '' }],
                }))}
              >+ Add successor Trustee</button>
            </div>
          )}
        </div>

        {/* ---- Education ---- */}
        <h5 className="mt-3">Education</h5>
        <div className="mb-2">
          <label className="form-label">Do you want the Trustee to use the Trust funds to pay for the beneficiary's education?</label>
          <select
            className="form-select" style={{ maxWidth: 160 }} value={d.pay_for_education || 'No'}
            onChange={(e) => mutateResidRow(section, index, (r) => ({ ...r, pay_for_education: e.target.value }))}
          >
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
          {d.pay_for_education === 'Yes' && (
            <div className="mt-2">
              <label className="form-label">Include trade schools in the education distributions?</label>
              <select
                className="form-select" style={{ maxWidth: 160 }} value={d.include_trade_schools || 'No'}
                onChange={(e) => mutateResidRow(section, index, (r) => ({ ...r, include_trade_schools: e.target.value }))}
              >
                <option value="No">No</option>
                <option value="Yes">Yes</option>
              </select>
            </div>
          )}
        </div>
      </div>
    );
  };

  // ---- Trust: successor tutors group ----
  const addSuccessorTutor = () => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, successor_tutors: [...(prev.trust_info.successor_tutors || []), { successor_tutor_to_serve: '' }] },
  }));
  const removeSuccessorTutor = (index: number) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, successor_tutors: (prev.trust_info.successor_tutors || []).filter((_, i) => i !== index) },
  }));
  const updateSuccessorTutor = (index: number, value: string) => setFormData(prev => ({
    ...prev,
    trust_info: { ...prev.trust_info, successor_tutors: (prev.trust_info.successor_tutors || []).map((t, i) => i === index ? { successor_tutor_to_serve: value } : t) },
  }));

  // Easter egg: Prefill form with test data (Ctrl+Shift+T)
  const prefillTestData = useCallback(() => {
    const isTwoPerson = formType.includes('2Person');

    // Clone test data and adjust agent selections based on form type
    const testData = JSON.parse(JSON.stringify(TEST_PREFILL_DATA));

    if (!isTwoPerson) {
      // For 1-person forms, use actual party names instead of 'spouse'
      // Compute the name exactly as getPartyDisplayName does
      const firstParty = testData.people_or_entities_who_will_serve_as_agents.parties[0];
      const firstPartyName = [firstParty.first_name, firstParty.middle_name, firstParty.surname]
        .filter(Boolean).join(' ');
      testData.fpoa.fpoa_initial_agents.person_to_serve = firstPartyName;
      testData.hcpoa.hcpoa_initial_agents.person_to_serve = firstPartyName;
    }

    setFormData(testData);
    setHasOtherParties('Yes');
    setSaveMessage('🥚 Test data loaded!');
    setTimeout(() => setSaveMessage(''), 3000);
  }, [formType]);

  // Easter egg: Click title 5 times rapidly to prefill
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [easterEggClicks, setEasterEggClicks] = useState(0);
  const easterEggTimeout = React.useRef<NodeJS.Timeout | null>(null);

  const handleTitleClick = useCallback(() => {
    setEasterEggClicks(prev => {
      const newCount = prev + 1;
      if (newCount >= 5) {
        prefillTestData();
        return 0;
      }
      // Reset after 2 seconds of no clicks
      if (easterEggTimeout.current) clearTimeout(easterEggTimeout.current);
      easterEggTimeout.current = setTimeout(() => setEasterEggClicks(0), 2000);
      return newCount;
    });
  }, [prefillTestData]);

  const getPartyDisplayName = (party: Party): string => {
    if (party.type_of_party === 'An entity') {
      return party.entity_name || 'Unnamed Entity';
    }
    // Include the suffix so people who share a name (e.g. Jr./III) are
    // distinguishable in every dropdown and carry the suffix into the value
    // that lands in formData and the review page.
    const name = [party.first_name, party.middle_name, party.surname, party.suffix]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' ');
    return name || 'Unnamed Person';
  };

  const validatePage = (pageIndex: number): { valid: boolean; errors: Record<string, string> } => {
    const pageName = pages[pageIndex];
    // Pages drawn from a question list carry their own checks.
    const listPage = PAGES[pageName];
    if (listPage) {
      const listErrors = runChecks(listPage, listCtx(pageName));
      return { valid: Object.keys(listErrors).length === 0, errors: listErrors };
    }
    const newErrors: Record<string, string> = {};

    // Other Parties page - no strict validation, user can skip if they select "No"
    if (pageName === 'spouse_info') {
      // Validation is optional - if user selects "Yes" but adds no parties, we allow it
      // The parties will be used in later steps
    }

    if (pageName === 'will_distribution') {
      const wi = formData.will_info;
      const dist = wi.residuary_distribution || [];
      if (dist.length === 0 || dist.some((d) => !d.recipient)) {
        newErrors['will_info.residuary_distribution'] = 'Each residuary beneficiary must be named.';
      } else if (!wi.distributions_equal) {
        const total = dist.reduce((sum, d) => sum + (parseFloat(d.share_percent) || 0), 0);
        if (Math.abs(total - 100) > 0.01) {
          newErrors['will_info.residuary_distribution'] = `Residuary shares total ${Math.round(total * 100) / 100}%, not 100%.`;
        }
      }
      if (wi.has_specific_bequests) {
        const bequests = wi.specific_bequests || [];
        if (bequests.some((b) => !b.recipient || !String(b.description || '').trim())) {
          newErrors['will_info.specific_bequests'] = 'Each specific bequest needs a recipient and a description.';
        }
      }
    }

    if (pageName === 'rlt') {
      const ti = formData.trust_info;
      // Successor trustees are optional (the settlor is the initial trustee), but
      // if the user says "Yes" they must name at least one.
      const trustees = ti.trustees || [];
      if (ti.has_successor_trustees === 'Yes' && (trustees.length === 0 || !trustees[0]?.trustee_to_serve)) {
        newErrors['trust_info.trustees'] = 'Select at least one Successor Trustee, or answer "No".';
      }
      const dist = ti.residuary_distribution || [];
      if (dist.length === 0 || dist.some((d) => !d.recipient)) {
        newErrors['trust_info.residuary_distribution'] = 'Each residuary beneficiary must be named.';
      }
      if (!ti.distributions_equal) {
        const total = dist.reduce((sum, d) => sum + (parseFloat(d.share_percent) || 0), 0);
        if (Math.abs(total - 100) > 0.01) {
          newErrors['trust_info.residuary_distribution'] = `Residuary shares total ${Math.round(total * 100) / 100}%, not 100%.`;
        }
      }
      if (ti.has_specific_bequests) {
        const bequests = ti.specific_bequests || [];
        if (bequests.some((b) => !b.recipient || !String(b.description || '').trim())) {
          newErrors['trust_info.specific_bequests'] = 'Each specific bequest needs a recipient and a description.';
        }
      }
      if (ti.appoint_tutor && (!ti.tutor || !ti.under_tutor)) {
        newErrors['trust_info.tutor'] = 'Select both a Tutor and an Under-Tutor.';
      }
    }

    return { valid: Object.keys(newErrors).length === 0, errors: newErrors };
  };

  const validateCurrentPage = (): boolean => {
    const result = validatePage(currentPage);
    setErrors(result.errors);
    return result.valid;
  };

  // When "distribute equally" is chosen the UI hides the per-beneficiary
  // percentage, but the backend still requires residuary shares to total 100
  // (see docPreconditions.js). Fill equal shares before the payload leaves.
  const fillEqualShares = <T extends { share_percent: string }>(rows: T[], equal: boolean): T[] => {
    if (!equal || rows.length === 0) return rows;
    const n = rows.length;
    const base = Math.floor(10000 / n) / 100;
    return rows.map((d, i) => ({
      ...d,
      share_percent: (i === 0 ? 100 - base * (n - 1) : base).toFixed(2),
    }));
  };

  const normalizeFormDataForSubmit = (data: FormData): FormData => {
    let next = data;
    if (next.trust_info) {
      const ti = next.trust_info;
      next = { ...next, trust_info: { ...ti, residuary_distribution: fillEqualShares(ti.residuary_distribution || [], ti.distributions_equal) } };
    }
    if (next.will_info) {
      const wi = next.will_info;
      next = { ...next, will_info: { ...wi, residuary_distribution: fillEqualShares(wi.residuary_distribution || [], wi.distributions_equal) } };
    }
    next = stripRemovedHcdCodes(next);
    return next;
  };

  // Returns the submission id of the saved set (existing or newly created), or
  // null if the save did not persist a row. The add-second-person flow relies on
  // this because React state (existingSubmissionId) is not updated within the
  // same tick as the setter call.
  const handleSave = async (status: 'inprogress' | 'completed' = 'inprogress'): Promise<number | null> => {
    // Fill Now saves to this browser only (the effect above keeps it current).
    if (fillNow) {
      writeFillNowDraft(formType, formData);
      return null;
    }

    if (!isAuthenticated) {
      setSaveMessage('Please log in to save your progress');
      return null;
    }

    setIsSaving(true);
    setSaveMessage('');

    try {
      const payload = {
        form_data: normalizeFormDataForSubmit(formData),
        form_type: formType,
        submission_status: status,
      };

      console.log('Saving submission:', { status, existingSubmissionId, payload });

      let response;
      if (existingSubmissionId) {
        response = await api.put(`/submissions/${existingSubmissionId}`, payload);
      } else {
        response = await api.post('/submissions', payload);
      }

      console.log('Save response:', response);

      let savedId: number | null = existingSubmissionId;
      if (response.success) {
        if (!existingSubmissionId && response.data?.id) {
          setExistingSubmissionId(response.data.id);
          savedId = response.data.id;
        }
        if (response.data?.submissionNumber != null) {
          setSubmissionNumber(response.data.submissionNumber);
        }

        if (status === 'completed') {
          // A plan can save successfully yet still be refused document
          // generation (e.g. a will/trust missing a residuary legatee). In that
          // case keep the client on the form to fix it rather than sending them
          // to a dashboard that will only ever show "generating" with nothing to
          // download.
          const data = response.data as any;
          if (data?.documentsBlocked) {
            const blockers: string[] = data.blockers || [];
            setSaveMessage(
              `${data.documentMessage || 'A few details are still needed before we can prepare your documents.'}` +
              (blockers.length ? `\n• ${blockers.join('\n• ')}` : '')
            );
            setTimeout(() => setSaveMessage(''), 12000);
          } else {
            // Documents now generate in a follow-up request the dashboard drives,
            // so there is nothing to wait for here — redirect immediately and let
            // the dashboard show per-document progress.
            clearFillNowDraft(formType);
            setSaveMessage('Your plan is submitted. Redirecting to your dashboard…');
            navigate('/my-account/my-estate-planning');
          }
        } else {
          setSaveMessage('Progress saved!');
          setTimeout(() => setSaveMessage(''), 5000);
        }
      } else {
        console.error('Save failed:', response.error);
        setSaveMessage(response.error || 'Failed to save. Please try again.');
        setTimeout(() => setSaveMessage(''), 5000);
        savedId = null;
      }
      return savedId;
    } catch (error) {
      console.error('Save error:', error);
      setSaveMessage('Failed to save. Please try again.');
      setTimeout(() => setSaveMessage(''), 5000);
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async () => {
    console.log('Submit clicked - validating all pages...');

    // Validate all pages
    let firstInvalidPage = -1;
    let allErrors: Record<string, string> = {};

    for (let i = 0; i < pages.length; i++) {
      const result = validatePage(i);
      console.log(`Page ${i} (${pages[i]}): valid=${result.valid}`, result.errors);
      if (!result.valid) {
        if (firstInvalidPage === -1) {
          firstInvalidPage = i;
          allErrors = result.errors;
        }
      }
    }

    if (firstInvalidPage !== -1) {
      console.log('Validation failed on page', firstInvalidPage, allErrors);
      setCurrentPage(firstInvalidPage);
      setErrors(allErrors);
      setSaveMessage(`Please complete all required fields on the "${pages[firstInvalidPage]}" page`);
      return;
    }

    if (fillNow) {
      // Paying unlocks the documents; the paid interview opens with these answers.
      writeFillNowDraft(formType, formData);
      setIsSubmitting(true);
      const ok = await addEstatePlan(fillNow.productId, couple ? '2person' : 'solo', false);
      setIsSubmitting(false);
      if (ok) navigate('/checkout');
      else setSaveMessage('We couldn’t start your order. Please try again.');
      return;
    }

    console.log('Validation passed - submitting form...');
    setIsSubmitting(true);
    try {
      await handleSave('completed');
    } catch (error) {
      console.error('Submit error:', error);
      setSaveMessage('An error occurred while submitting. Please try again.');
    }
    setIsSubmitting(false);
  };

  const nextPage = () => {
    if (validateCurrentPage()) {
      handleSave('inprogress');
      setCurrentPage(prev => Math.min(prev + 1, pages.length - 1));
    }
  };

  const prevPage = () => {
    setCurrentPage(prev => Math.max(prev - 1, 0));
  };

  const getPrincipalFullName = () => {
    const pi = formData.personal_info;
    return [pi.first_name, pi.middle_name, pi.surname].filter(Boolean).join(' ') || 'Principal';
  };

  const getPageDisplayName = (page: string): string => pageName(formType, page);

  const renderStartPage = () => renderListPage(PAGES.start, 'start');

  const renderPersonalInfoPage = () => renderListPage(PAGES.personal_info, 'personal_info');

  const renderSecondPrincipalPage = () => renderListPage(PAGES.spouse_info, 'spouse_info');

  const renderPlanContentsPage = () => renderListPage(PAGES.plan_contents, 'plan_contents');

  const renderFPOAPage = () => renderListPage(PAGES.fpoa, 'fpoa');

  const renderHCPOAPage = () => renderListPage(PAGES.hcpoa, 'hcpoa');

  // Pages drawn from their question lists (src/interview/pages/*.json).
  const listCtx = (pageKey: string): InterviewContext => ({
    data: formData,
    formType,
    step: getStepNumber(pageKey),
    errors,
    ui,
    setUi,
    update: setFormData,
    clearError: (key) =>
      setErrors((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }),
    goTo: (page) => setCurrentPage(pages.indexOf(page)),
    vars: { formTitle: formConfig.title },
  });
  const renderListPage = (def: PageDef, pageKey: string) => <QuestionPage def={def} ctx={listCtx(pageKey)} />;
  const renderHCDPage = () => renderListPage(PAGES.hcd, 'hcd');

  const renderOtherPartiesPage = () => renderListPage(PAGES.agents, 'agents');
  const renderChildrenPage = () => renderListPage(PAGES.children, 'children');

  // ============================================================================
  // RLT PAGE — Revocable Living Trust (Trust plans only)
  // ============================================================================
  const renderRLTPage = () => {
    const isTwoPerson = formType.includes('2Person');
    const ti = formData.trust_info;
    const principal = getPrincipalFullName();
    const secondFullName = [formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname]
      .filter(Boolean).join(' ') || 'the second person';
    const bothNames = isTwoPerson ? `${principal} and ${secondFullName}` : principal;
    const bequestAsker = isTwoPerson ? `${principal} and / or ${secondFullName}` : principal;
    const beneficiaryOptions = getBeneficiaryOptions();
    const trustees = ti.trustees || [];
    // Names already assigned to any successor-trustee slot, so a person named in
    // one row (or column) is dropped from the other trustee dropdowns.
    const usedTrusteeNames = trustees.flatMap((t) => [t.trustee_to_serve, t.second_trustee_person_to_serve]);
    const bequests = ti.specific_bequests || [];
    const dist = ti.residuary_distribution || [];
    // A person may hold only one tutor role (Tutor / Under-Tutor / successors),
    // so each is dropped from the other tutor dropdowns.
    const usedTutors = [ti.tutor, ti.under_tutor, ...(ti.successor_tutors || []).map((s) => s.successor_tutor_to_serve)];
    const residTotal = dist.reduce((sum, d) => sum + (parseFloat(d.share_percent) || 0), 0);

    return (
      <div className="poa-page">
        <h2>{getStepNumber('rlt')}. Revocable Living Trust</h2>
        <p className="lead text-blue"><em>Your Trust. Your Control.</em></p>
        <p className="text-muted">
          A Revocable Living Trust is the cornerstone of your estate plan. It allows you to manage, control, and
          protect your assets during your lifetime—and direct their distribution after your death—without the delays
          or costs of probate.
        </p>
        <p className="text-muted">
          As the Settlor, you retain full authority over the trust. You can amend, modify, or revoke it at any time
          for any reason, as long as you are living and have mental capacity. That means you can:
        </p>
        <ul className="text-muted">
          <li>Add or remove assets</li>
          <li>Change beneficiaries</li>
          <li>Update your Trustees</li>
          <li>Revise distribution instructions—All with flexibility and ease.</li>
        </ul>
        <p className="text-muted">
          {isTwoPerson
            ? 'You will serve as the Initial Co-Trustees, maintaining control of the assets placed in trust. If one of you is unable or unwilling to serve as Trustee, the other will serve alone. You\u2019ll also name a Successor Trustee to step in and manage things in the event of your incapacity or death.'
            : 'You will serve as the Initial Trustee, maintaining control of the assets placed in trust. You\u2019ll also name a Successor Trustee to step in and manage things in the event of your incapacity or death.'}
        </p>
        <p className="text-muted">
          After your passing, the Successor Trustee will carry out your wishes without court supervision, ensuring a
          smooth, private, and efficient transfer of your legacy to your loved ones.
        </p>
        <p className="text-muted">A well-drafted and properly funded Revocable Living Trust helps you:</p>
        <ul className="text-muted">
          <li>Avoid probate</li>
          <li>Protect your privacy</li>
          <li>Plan for incapacity</li>
          <li>Minimize disputes</li>
          <li>Maintain control over your estate</li>
        </ul>
        <p className="text-muted">
          Your trust is a living document—and like your life, it can evolve. Use it to stay in control today while
          planning wisely for tomorrow.
        </p>

        <div className="alert alert-light border">
          <h5>Let's Start Building Your Trust</h5>
          <p>
            Now that you understand the purpose of a Revocable Living Trust and how it fits into your overall estate
            plan, let's begin by entering the key information needed to set up your trust.
          </p>
          <p className="mb-1">We'll guide you step-by-step through identifying:</p>
          <ul className="mb-0">
            <li>Who will manage it (the Trustee),</li>
            <li>Who will benefit from it (your Beneficiaries),</li>
            <li>And any specific instructions or wishes you'd like us to follow.</li>
          </ul>
        </div>

        {/* ---- Trustees ---- */}
        <h4 className="mt-4 border-bottom pb-2">Trustees</h4>
        <p className="text-muted">
          Your Revocable Living Trust will be managed by one or more Trustees, who have a legal responsibility to
          oversee and administer trust assets according to your instructions.
        </p>
        {isTwoPerson ? (
          <>
            <p className="text-muted">
              <strong>NOTE:</strong> {bothNames} will serve as the initial Co-Trustees, which means {bothNames} will
              co-manage your trust — handling investments, paying expenses, and making distributions. However, it's
              important to understand that only the Settlors (the persons who created the trust, who also happen to be
              {' '}{bothNames}) will have the authority to amend, modify, or revoke the trust by mutual consent while
              you both are surviving.
            </p>
            <p className="text-muted">
              The Trustee (whoever this may be) is bound to follow the terms of the trust and cannot change them
              without action from the Settlors.
            </p>
            <p className="text-muted">
              Once you both are no longer able or willing to serve as Trustee, Successor Trustees will take over. You
              will choose these individuals now to ensure a smooth transition in the future.
            </p>
          </>
        ) : (
          <>
            <p className="text-muted">
              <strong>NOTE:</strong> {principal} will serve as the initial Trustee, which means {principal} will
              manage your trust — handling investments, paying expenses, and making distributions. However, it's
              important to understand that only the Settlor (the person who created the trust, who also happens to be
              {' '}{principal}), will have the authority to amend, modify, or revoke the trust.
            </p>
            <p className="text-muted">
              The Trustee (whoever this may be) is bound to follow the terms of the trust and cannot change them
              without action from the Settlor.
            </p>
            <p className="text-muted">
              Once {principal} is no longer able or willing to serve as Trustee, Successor Trustees will take over.
              You will choose these individuals now to ensure a smooth transition in the future.
            </p>
          </>
        )}
        <p className="text-muted mb-1">You may:</p>
        <ul className="text-muted">
          <li>List Successor Trustees in order of priority, and</li>
          <li>Choose Co-Trustees to serve jointly who must act by mutual consent.</li>
        </ul>
        <p className="text-muted">
          Your Successor Trustees will manage and distribute trust assets according to the terms you've set.
        </p>
        <h5 className="mt-3">Successor Trustees</h5>
        <label className="form-label">Do you want to appoint successor Trustees?</label>
        <div className="mb-3">
          <div className="form-check form-check-inline">
            <input className="form-check-input" type="radio" name="hasSuccessorTrustees" checked={ti.has_successor_trustees === 'Yes'} onChange={() => updateFormData('trust_info', 'has_successor_trustees', 'Yes')} />
            <label className="form-check-label">Yes</label>
          </div>
          <div className="form-check form-check-inline">
            <input
              className="form-check-input"
              type="radio"
              name="hasSuccessorTrustees"
              checked={ti.has_successor_trustees === 'No'}
              onChange={() => setFormData(prev => ({ ...prev, trust_info: { ...prev.trust_info, has_successor_trustees: 'No', trustees: [] } }))}
            />
            <label className="form-check-label">No</label>
          </div>
        </div>

        {ti.has_successor_trustees === 'Yes' && (
          <>
            {trustees.map((t, index) => (
              <div key={index} className="card mb-2">
                <div className="card-header bg-primary text-white d-flex justify-content-between align-items-center">
                  <span>{getOrdinalLabel(index)} Successor Trustee</span>
                  <button type="button" className="btn btn-sm btn-link text-white p-0" onClick={() => removeTrustee(index)}>×</button>
                </div>
                <div className="card-body">
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Select the person you want to serve:</label>
                      <select className="form-select" value={t.trustee_to_serve} onChange={(e) => updateTrustee(index, 'trustee_to_serve', e.target.value)}>
                        <option value="">Select Trustee...</option>
                        {availableOptions(beneficiaryOptions, usedTrusteeNames, t.trustee_to_serve).map((name) => (<option key={name} value={name}>{name}</option>))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">If you want to appoint a second person to serve at the same time as the person to the left, select them here:</label>
                      <select className="form-select" value={t.second_trustee_person_to_serve} onChange={(e) => updateTrustee(index, 'second_trustee_person_to_serve', e.target.value)}>
                        <option value="">None</option>
                        {availableOptions(beneficiaryOptions, usedTrusteeNames, t.second_trustee_person_to_serve).map((name) => (<option key={name} value={name}>{name}</option>))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-outline-primary mb-2" onClick={addTrustee}>+ Add Successor Trustee</button>
            {errors['trust_info.trustees'] && <div className="text-danger small mb-2">{errors['trust_info.trustees']}</div>}
          </>
        )}

        {/* ---- Trust Specific Bequests ---- */}
        <div className="mt-4 p-3" style={{ backgroundColor: '#FAFAFA' }}>
          <h4 className="border-bottom pb-2">Trust Specific Bequests</h4>
          <p className="text-muted">
            This section allows you to make specific gifts—also known as specific bequests—to individuals or
            organizations. These gifts can include particular items of personal property (such as jewelry,
            collectibles, or vehicles), specific amounts of money, or even real estate.
          </p>
          <p className="text-muted">
            These designated gifts will be distributed outright to the people or entities you name after your death.
          </p>
          <p className="text-muted">
            Any remaining assets that are not given away through specific bequests will be handled later in the
            "Final Distributions" section. Those assets will be divided among the beneficiaries you designate to
            receive the rest of your trust property.
          </p>
          <label className="form-label">
            Does {bequestAsker} want to make a specific bequest of any trust property—such as a home, vehicle,
            jewelry, or other item—to a particular person, organization, or entity?
          </label>
          <div>
            <div className="form-check form-check-inline">
              <input className="form-check-input" type="radio" name="hasSpecificBequests" checked={ti.has_specific_bequests === true} onChange={() => updateFormData('trust_info', 'has_specific_bequests', true)} />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input className="form-check-input" type="radio" name="hasSpecificBequests" checked={ti.has_specific_bequests === false} onChange={() => updateFormData('trust_info', 'has_specific_bequests', false)} />
              <label className="form-check-label">No</label>
            </div>
          </div>

          {ti.has_specific_bequests && (
            <div className="mt-3">
              <p className="text-muted">Enter details below for any specific gifts you would like to leave to a particular person or organization.</p>
              {bequests.map((b, index) => (
                <div key={index} className="card mb-2">
                  <div className="card-header d-flex justify-content-between align-items-center">
                    <span>{getOrdinalLabel(index)} Specific Bequest</span>
                    <button type="button" className="btn btn-sm btn-link p-0" onClick={() => removeBequest(index)}>×</button>
                  </div>
                  <div className="card-body">
                    <div className="mb-3">
                      <label className="form-label">Is this bequest to multiple recipients?</label>
                      <div>
                        <div className="form-check form-check-inline">
                          <input className="form-check-input" type="radio" name={`multiple_recipients_${index}`} checked={b.multiple_recipients === 'Yes'} onChange={() => updateBequest(index, 'multiple_recipients', 'Yes')} />
                          <label className="form-check-label">Yes</label>
                        </div>
                        <div className="form-check form-check-inline">
                          <input className="form-check-input" type="radio" name={`multiple_recipients_${index}`} checked={b.multiple_recipients !== 'Yes'} onChange={() => updateBequest(index, 'multiple_recipients', 'No')} />
                          <label className="form-check-label">No</label>
                        </div>
                      </div>
                    </div>
                    <div className="row">
                      <div className="col-md-6 mb-3">
                        <label className="form-label">Recipient:</label>
                        <select className="form-select" value={b.recipient} onChange={(e) => updateBequest(index, 'recipient', e.target.value)}>
                          <option value="">Select recipient...</option>
                          {availableOptions(beneficiaryOptions, [b.second_recipient], b.recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                        </select>
                      </div>
                      {b.multiple_recipients === 'Yes' && (
                        <div className="col-md-6 mb-3">
                          <label className="form-label">Second recipient:</label>
                          <select className="form-select" value={b.second_recipient} onChange={(e) => updateBequest(index, 'second_recipient', e.target.value)}>
                            <option value="">Select recipient...</option>
                            {availableOptions(beneficiaryOptions, [b.recipient], b.second_recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                          </select>
                        </div>
                      )}
                    </div>
                    <div className="mb-2">
                      <label className="form-label">Describe the gift or item:</label>
                      <textarea className="form-control" rows={2} value={b.description} onChange={(e) => updateBequest(index, 'description', e.target.value)} placeholder="e.g., My grandmother's ring, the family home at 123 Main St, $10,000" />
                    </div>
                  </div>
                </div>
              ))}
              <button type="button" className="btn btn-outline-primary" onClick={addBequest}>+ Add Specific Bequest</button>
              {errors['trust_info.specific_bequests'] && <div className="text-danger small mt-2">{errors['trust_info.specific_bequests']}</div>}
            </div>
          )}
        </div>

        {/* ---- Final Trust Distributions ---- */}
        <h4 className="mt-4 border-bottom pb-2">Final Trust Distributions</h4>
        <p className="text-muted">
          Once you pass away, any remaining assets in your trust—after specific gifts have been distributed—will be
          divided among the beneficiaries you list below. These beneficiaries are typically your children,
          grandchildren, or other individuals or organizations you wish to inherit the rest of your estate.
        </p>
        <p className="text-muted">You can choose to leave each beneficiary's share in one of two ways:</p>
        <ul className="text-muted mb-1"><li><strong>Outright Distribution</strong></li></ul>
        <p className="text-muted">
          The beneficiary receives full ownership of their share immediately with no restrictions.
        </p>
        <ul className="text-muted mb-1"><li><strong>In Trust (Age-Based Distribution)</strong></li></ul>
        <p className="text-muted">
          You may prefer to have the inheritance held in trust and distributed to the beneficiary over time. In this
          case, you can choose specific ages or age ranges for staggered distributions (e.g., 1/3 at age 25, 1/3 at
          age 30, and the rest at age 35).
        </p>
        <p className="text-muted">
          While the inheritance remains in trust, the Trustee may use the funds for the beneficiary's health,
          education, maintenance, and support—providing financial stability and protection until the distribution
          ages are met. These trusts also include spendthrift provisions, which help safeguard the inheritance from
          creditors, lawsuits, and poor spending habits.
        </p>
        <p className="text-muted">
          You'll be able to designate both the percentage each beneficiary will receive and whether their share
          should be distributed outright or in trust. All percentages must total 100%.
        </p>
        <p className="text-muted">
          This step ensures your estate is distributed according to your wishes—clearly and securely.
        </p>
        <label className="form-label">
          Will the final trust distribution be equal among all recipients? i.e., 1/3 to person A, 1/3 to person B,
          1/3 to person C?
        </label>
        <div className="mb-3">
          <div className="form-check form-check-inline">
            <input className="form-check-input" type="radio" name="distributionsEqual" checked={ti.distributions_equal === true} onChange={() => updateFormData('trust_info', 'distributions_equal', true)} />
            <label className="form-check-label">Yes</label>
          </div>
          <div className="form-check form-check-inline">
            <input className="form-check-input" type="radio" name="distributionsEqual" checked={ti.distributions_equal === false} onChange={() => updateFormData('trust_info', 'distributions_equal', false)} />
            <label className="form-check-label">No</label>
          </div>
        </div>
        <p className="text-muted">
          <strong>NOTE:</strong> You may divide the final distribution among one or more beneficiaries. Percentages
          must total 100%.
        </p>

        {dist.map((d, index) => (
          <div key={index} className="card mb-2">
            <div className="card-header d-flex justify-content-between align-items-center">
              <span>Beneficiary {index + 1}</span>
              <button type="button" className="btn btn-sm btn-link p-0" onClick={() => removeDistribution(index)}>×</button>
            </div>
            <div className="card-body">
              <div className="row">
                <div className="col-md-4 mb-3">
                  <label className="form-label">Beneficiary:</label>
                  <select className="form-select" value={d.recipient} onChange={(e) => updateDistribution(index, 'recipient', e.target.value)}>
                    <option value="">Select beneficiary...</option>
                    {availableOptions(beneficiaryOptions, dist.map((x) => x.recipient), d.recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                  </select>
                </div>
                {!ti.distributions_equal && (
                  <div className="col-md-3 mb-3">
                    <label className="form-label">Share (%)</label>
                    <input type="number" min={0} max={100} className="form-control" value={d.share_percent} onChange={(e) => updateDistribution(index, 'share_percent', e.target.value)} />
                  </div>
                )}
                <div className="col-md-3 mb-3">
                  <label className="form-label">How received:</label>
                  <select className="form-select" value={d.how_receive} onChange={(e) => updateDistribution(index, 'how_receive', e.target.value)}>
                    <option value="Outright">Outright</option>
                    <option value="In Trust">In Trust (age-based)</option>
                  </select>
                </div>
              </div>
              {d.how_receive === 'In Trust' && renderInTrustDetails('trust_info', d, index)}
            </div>
          </div>
        ))}
        <button type="button" className="btn btn-outline-primary" onClick={addDistribution}>+ Add Beneficiary to Receive Final Distribution</button>
        {!ti.distributions_equal && dist.length > 0 && (
          <div className={`small mt-2 ${Math.abs(residTotal - 100) < 0.01 ? 'text-success' : 'text-danger'}`}>
            Total: {Math.round(residTotal * 100) / 100}% {Math.abs(residTotal - 100) < 0.01 ? '✓' : '(must equal 100%)'}
          </div>
        )}
        {errors['trust_info.residuary_distribution'] && <div className="text-danger small mt-2">{errors['trust_info.residuary_distribution']}</div>}

        <div className="alert alert-info mt-3">
          <p>
            In the event a person receives an interest through the occurrence of an unforeseeable event, such as the
            death of a named beneficiary, a contingent Under-Age Beneficiary Trust is established if the person is
            below eighteen (18) years of age to ensure the person receiving the interest is at least the legal age of
            majority to receive assets.
          </p>
          <p className="mb-0">
            For example, if you name a child as a legatee under the Trust and your child predeceases you, leaving
            behind children (your grandchildren), your grandchildren will receive your predeceased child's interest by
            representation under Louisiana law. In this case, your GeauxPlans Revocable Living Trust directs the
            interest to be held for the benefit of your grandchild until age eighteen (18), at which time the
            contingent Under-Age Beneficiary Trust will terminate and the assets will be distributed outright to the
            grandchild.
          </p>
        </div>

        {/* ---- Tutor / Under-Tutor ---- */}
        <h4 className="mt-4 border-bottom pb-2">Tutor and Under-Tutor (Legal Guardian for Minor Children)</h4>
        <p className="text-muted">
          If you have children under the age of 18, you may appoint someone to serve as Tutor (legal guardian) in the
          event you pass away or become unable to care for your child.
        </p>
        <p className="text-muted">
          Under Louisiana law, the child's surviving parent is automatically the "natural Tutor" and has priority to
          serve. Therefore, any Tutor you name will only act if the child's other parent is deceased, unwilling, or
          unable to serve in that role. For that reason, do not list the other parent as your nominated Tutor.
        </p>
        <p className="text-muted">
          In addition, Louisiana law requires you to name an Under-Tutor, who serves as a safeguard and must consent to
          certain decisions made by the Tutor. If you do not nominate an Under-Tutor, the Court will appoint one to
          serve alongside the Tutor.
        </p>
        <div className="form-check mb-3">
          <input className="form-check-input" type="checkbox" id="appointTutor" checked={ti.appoint_tutor === true} onChange={(e) => updateFormData('trust_info', 'appoint_tutor', e.target.checked)} />
          <label className="form-check-label" htmlFor="appointTutor">Select to appoint a Tutor and Under-Tutor to care for minor children.</label>
        </div>
        {ti.appoint_tutor && (
          <>
            <div className="row">
              <div className="col-md-6 mb-3">
                <label className="form-label">Select the Tutor for your minor children</label>
                <select className="form-select" value={ti.tutor} onChange={(e) => updateFormData('trust_info', 'tutor', e.target.value)}>
                  <option value="">Select Tutor...</option>
                  {availableOptions(beneficiaryOptions, usedTutors, ti.tutor).map((name) => (<option key={name} value={name}>{name}</option>))}
                </select>
              </div>
              <div className="col-md-6 mb-3">
                <label className="form-label">Select the Under-Tutor for your minor children</label>
                <select className="form-select" value={ti.under_tutor} onChange={(e) => updateFormData('trust_info', 'under_tutor', e.target.value)}>
                  <option value="">Select Under-Tutor...</option>
                  {availableOptions(beneficiaryOptions, usedTutors, ti.under_tutor).map((name) => (<option key={name} value={name}>{name}</option>))}
                </select>
              </div>
              {errors['trust_info.tutor'] && <div className="text-danger small">{errors['trust_info.tutor']}</div>}
            </div>

            {/* ---- Successor Tutors ---- */}
            <label className="form-label">Do you want to appoint successor Tutors for the Trust?</label>
            <div className="mb-3">
              <div className="form-check form-check-inline">
                <input className="form-check-input" type="radio" name="hasSuccessorTutors" checked={ti.has_successor_tutors === 'Yes'} onChange={() => updateFormData('trust_info', 'has_successor_tutors', 'Yes')} />
                <label className="form-check-label">Yes</label>
              </div>
              <div className="form-check form-check-inline">
                <input className="form-check-input" type="radio" name="hasSuccessorTutors" checked={ti.has_successor_tutors === 'No'} onChange={() => updateFormData('trust_info', 'has_successor_tutors', 'No')} />
                <label className="form-check-label">No</label>
              </div>
            </div>

            {ti.has_successor_tutors === 'Yes' && (
              <div className="mb-3">
                {(ti.successor_tutors || []).map((s, index) => (
                  <div key={index} className="card mb-2">
                    <div className="card-header d-flex justify-content-between align-items-center">
                      <span>{getOrdinalLabel(index)} Successor Tutor</span>
                      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => removeSuccessorTutor(index)}>×</button>
                    </div>
                    <div className="card-body">
                      <label className="form-label">Select the person you want to serve:</label>
                      <select className="form-select" value={s.successor_tutor_to_serve} onChange={(e) => updateSuccessorTutor(index, e.target.value)}>
                        <option value="">Select Successor Tutor...</option>
                        {availableOptions(beneficiaryOptions, usedTutors, s.successor_tutor_to_serve).map((name) => (<option key={name} value={name}>{name}</option>))}
                      </select>
                    </div>
                  </div>
                ))}
                <button type="button" className="btn btn-outline-primary" onClick={addSuccessorTutor}>
                  + Add {(ti.successor_tutors || []).length === 0 ? 'First' : 'Another'} Successor Tutor
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  // ============================================================================
  // DOR PAGE — Donation of Residence (Trust plans only)
  // ============================================================================
  const renderDORPage = () => renderListPage(PAGES.dor, 'dor');

  // ============================================================================
  // EXECUTORS PAGE (Will &amp; Trust plans)
  // ============================================================================
  const renderExecutorsPage = () => renderListPage(PAGES.executors, 'executors');

  // ============================================================================
  // GUARDIANS PAGE (Will & Minor Child plans)
  // ============================================================================
  const renderGuardiansPage = () => renderListPage(PAGES.guardians, 'guardians');

  // ============================================================================
  // WILL DISTRIBUTION PAGE (Will plans only)
  // ============================================================================
  const renderWillDistributionPage = () => {
    const wi = formData.will_info;
    const principal = getPrincipalFullName();
    const beneficiaryOptions = getBeneficiaryOptions();
    const bequests = wi.specific_bequests || [];
    const dist = wi.residuary_distribution || [];
    const residTotal = dist.reduce((sum, d) => sum + (parseFloat(d.share_percent) || 0), 0);

    return (
      <div className="poa-page">
        <h2>{getStepNumber('will_distribution')}. Will Distribution</h2>
        <p className="text-muted">
          Specify how {principal}'s assets should be distributed. First make any specific gifts to particular people
          or organizations, then divide everything that remains (the residuary estate) among your beneficiaries.
        </p>

        {/* ---- Specific Bequests ---- */}
        <div className="mt-4 p-3" style={{ backgroundColor: '#FAFAFA' }}>
          <h4 className="border-bottom pb-2">Specific Bequests</h4>
          <p className="text-muted">
            This section lets you make specific gifts—also known as specific bequests—to individuals or organizations.
            These gifts can include particular items of personal property, specific amounts of money, or real estate,
            distributed outright after your death. Anything remaining is handled in the "Residuary Estate" section below.
          </p>
          <label className="form-label">
            Does {principal} want to make a specific bequest of any property—such as a home, vehicle, jewelry, or other
            item—to a particular person, organization, or entity?
          </label>
          <div>
            <div className="form-check form-check-inline">
              <input className="form-check-input" type="radio" name="willHasSpecificBequests" checked={wi.has_specific_bequests === true} onChange={() => updateFormData('will_info', 'has_specific_bequests', true)} />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input className="form-check-input" type="radio" name="willHasSpecificBequests" checked={wi.has_specific_bequests === false} onChange={() => updateFormData('will_info', 'has_specific_bequests', false)} />
              <label className="form-check-label">No</label>
            </div>
          </div>

          {wi.has_specific_bequests && (
            <div className="mt-3">
              <p className="text-muted">Enter details below for any specific gifts you would like to leave to a particular person or organization.</p>
              {bequests.map((b, index) => (
                <div key={index} className="card mb-2">
                  <div className="card-header d-flex justify-content-between align-items-center">
                    <span>{getOrdinalLabel(index)} Specific Bequest</span>
                    <button type="button" className="btn btn-sm btn-link p-0" onClick={() => removeWillBequest(index)}>×</button>
                  </div>
                  <div className="card-body">
                    <div className="mb-3">
                      <label className="form-label">Is this bequest to multiple recipients?</label>
                      <div>
                        <div className="form-check form-check-inline">
                          <input className="form-check-input" type="radio" name={`will_multiple_recipients_${index}`} checked={b.multiple_recipients === 'Yes'} onChange={() => updateWillBequest(index, 'multiple_recipients', 'Yes')} />
                          <label className="form-check-label">Yes</label>
                        </div>
                        <div className="form-check form-check-inline">
                          <input className="form-check-input" type="radio" name={`will_multiple_recipients_${index}`} checked={b.multiple_recipients !== 'Yes'} onChange={() => updateWillBequest(index, 'multiple_recipients', 'No')} />
                          <label className="form-check-label">No</label>
                        </div>
                      </div>
                    </div>
                    <div className="row">
                      <div className="col-md-6 mb-3">
                        <label className="form-label">Recipient:</label>
                        <select className="form-select" value={b.recipient} onChange={(e) => updateWillBequest(index, 'recipient', e.target.value)}>
                          <option value="">Select recipient...</option>
                          {availableOptions(beneficiaryOptions, [b.second_recipient], b.recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                        </select>
                      </div>
                      {b.multiple_recipients === 'Yes' && (
                        <div className="col-md-6 mb-3">
                          <label className="form-label">Second recipient:</label>
                          <select className="form-select" value={b.second_recipient} onChange={(e) => updateWillBequest(index, 'second_recipient', e.target.value)}>
                            <option value="">Select recipient...</option>
                            {availableOptions(beneficiaryOptions, [b.recipient], b.second_recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                          </select>
                        </div>
                      )}
                    </div>
                    <div className="mb-2">
                      <label className="form-label">Describe the gift or item:</label>
                      <textarea className="form-control" rows={2} value={b.description} onChange={(e) => updateWillBequest(index, 'description', e.target.value)} placeholder="e.g., My grandmother's ring, the family home at 123 Main St, $10,000" />
                    </div>
                  </div>
                </div>
              ))}
              <button type="button" className="btn btn-outline-primary" onClick={addWillBequest}>+ Add Specific Bequest</button>
              {errors['will_info.specific_bequests'] && <div className="text-danger small mt-2">{errors['will_info.specific_bequests']}</div>}
            </div>
          )}
        </div>

        {/* ---- Residuary Estate ---- */}
        <h4 className="mt-4 border-bottom pb-2">Residuary Estate</h4>
        <p className="text-muted">
          Your residuary estate is everything that remains after specific gifts have been distributed. It will be
          divided among the beneficiaries you list below. Each beneficiary's share may be given outright, or held in
          trust and distributed once they reach a certain age. All percentages must total 100%.
        </p>
        <label className="form-label">Will the residuary estate be distributed equally among all beneficiaries?</label>
        <div className="mb-3">
          <div className="form-check form-check-inline">
            <input className="form-check-input" type="radio" name="willDistributionsEqual" checked={wi.distributions_equal === true} onChange={() => updateFormData('will_info', 'distributions_equal', true)} />
            <label className="form-check-label">Yes</label>
          </div>
          <div className="form-check form-check-inline">
            <input className="form-check-input" type="radio" name="willDistributionsEqual" checked={wi.distributions_equal === false} onChange={() => updateFormData('will_info', 'distributions_equal', false)} />
            <label className="form-check-label">No</label>
          </div>
        </div>

        {dist.map((d, index) => (
          <div key={index} className="card mb-2">
            <div className="card-header d-flex justify-content-between align-items-center">
              <span>Beneficiary {index + 1}</span>
              <button type="button" className="btn btn-sm btn-link p-0" onClick={() => removeWillDistribution(index)}>×</button>
            </div>
            <div className="card-body">
              <div className="row">
                <div className="col-md-4 mb-3">
                  <label className="form-label">Beneficiary:</label>
                  <select className="form-select" value={d.recipient} onChange={(e) => updateWillDistribution(index, 'recipient', e.target.value)}>
                    <option value="">Select beneficiary...</option>
                    {availableOptions(beneficiaryOptions, dist.map((x) => x.recipient), d.recipient).map((name) => (<option key={name} value={name}>{name}</option>))}
                  </select>
                </div>
                {!wi.distributions_equal && (
                  <div className="col-md-3 mb-3">
                    <label className="form-label">Share (%)</label>
                    <input type="number" min={0} max={100} className="form-control" value={d.share_percent} onChange={(e) => updateWillDistribution(index, 'share_percent', e.target.value)} />
                  </div>
                )}
                <div className="col-md-3 mb-3">
                  <label className="form-label">How received:</label>
                  <select className="form-select" value={d.how_receive} onChange={(e) => updateWillDistribution(index, 'how_receive', e.target.value)}>
                    <option value="Outright">Outright</option>
                    <option value="In Trust">In Trust (age-based)</option>
                  </select>
                </div>
              </div>
              {d.how_receive === 'In Trust' && renderInTrustDetails('will_info', d, index)}
            </div>
          </div>
        ))}
        <button type="button" className="btn btn-outline-primary" onClick={addWillDistribution}>+ Add Residuary Beneficiary</button>
        {!wi.distributions_equal && dist.length > 0 && (
          <div className={`small mt-2 ${Math.abs(residTotal - 100) < 0.01 ? 'text-success' : 'text-danger'}`}>
            Total: {Math.round(residTotal * 100) / 100}% {Math.abs(residTotal - 100) < 0.01 ? '✓' : '(must equal 100%)'}
          </div>
        )}
        {errors['will_info.residuary_distribution'] && <div className="text-danger small mt-2">{errors['will_info.residuary_distribution']}</div>}
      </div>
    );
  };

  // ============================================================================
  // CHILDREN TRUSTS PAGE (Minor Child plans only)
  // ============================================================================
  const renderChildrenTrustsPage = () => (
    <div className="poa-page">
      <h2>{getStepNumber('children_trusts')}. Children's Trust Provisions</h2>
      <p className="text-muted">Configure trust provisions for your minor children.</p>

      <div className="mb-3">
        <label className="form-label">Age for Outright Distribution</label>
        <select
          className="form-select"
          value={formData.will_info?.distribution_age || '25'}
          onChange={(e) => updateFormData('will_info', 'distribution_age', e.target.value)}
        >
          <option value="18">18 years old</option>
          <option value="21">21 years old</option>
          <option value="25">25 years old (Recommended)</option>
          <option value="30">30 years old</option>
          <option value="35">35 years old</option>
        </select>
        <small className="text-muted">
          At this age, your children will receive their inheritance outright.
          Until then, it will be held in trust.
        </small>
      </div>

      <div className="mb-3">
        <label className="form-label">Trustee for Children's Trust</label>
        <select
          className="form-select"
          value={formData.will_info?.children_trustee || ''}
          onChange={(e) => updateFormData('will_info', 'children_trustee', e.target.value)}
        >
          <option value="">Select trustee...</option>
          {(formData.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, i) => (
            <option key={i} value={`${party.first_name} ${party.surname}`.trim() || party.entity_name}>
              {party.type_of_party === 'An entity' ? party.entity_name : `${party.first_name} ${party.surname}`.trim()}
            </option>
          ))}
        </select>
      </div>

      <div className="mb-3">
        <label className="form-label">Allow education distributions before distribution age?</label>
        <div className="form-check">
          <input
            className="form-check-input"
            type="checkbox"
            checked={formData.will_info?.allow_education_distributions === true}
            onChange={(e) => updateFormData('will_info', 'allow_education_distributions', e.target.checked)}
          />
          <label className="form-check-label">
            Yes, the trustee may distribute funds for education expenses
          </label>
        </div>
      </div>

      <div className="alert alert-info">
        <i className="fas fa-info-circle me-2"></i>
        <strong>Why a Children's Trust?</strong> Holding assets in trust until a certain age protects your children
        from making poor financial decisions when they're young and inexperienced.
      </div>
    </div>
  );

  const renderReviewPage = () => renderListPage(PAGES.review, 'review');

  const renderCurrentPage = () => {
    const pageName = pages[currentPage];
    switch (pageName) {
      // Common pages
      case 'start': return renderStartPage();
      case 'personal_info': return renderPersonalInfoPage();
      case 'spouse_info': return renderSecondPrincipalPage();
      case 'children': return renderChildrenPage();
      case 'agents': return renderOtherPartiesPage();
      case 'plan_contents': return renderPlanContentsPage();
      // POA pages
      case 'fpoa': return renderFPOAPage();
      case 'hcpoa': return renderHCPOAPage();
      case 'hcd': return renderHCDPage();
      // Trust pages
      case 'rlt': return renderRLTPage();
      case 'dor': return renderDORPage();
      // Will pages
      case 'executors': return renderExecutorsPage();
      case 'guardians': return renderGuardiansPage();
      case 'will_distribution': return renderWillDistributionPage();
      // Minor child pages
      case 'children_trusts': return renderChildrenTrustsPage();
      // Review
      case 'review': return renderReviewPage();
      default: return <div>Page not found: {pageName}</div>;
    }
  };

  const progress = ((currentPage + 1) / pages.length) * 100;

  // Compact, single-row pagination model: first page, a small window around the
  // current page, and the last page, with any gaps collapsed to an ellipsis.
  // Replaces the old block of 12 labeled buttons that wrapped onto three rows.
  const stepWindow: (number | 'gap')[] = (() => {
    const total = pages.length;
    const show = new Set<number>([0, total - 1, currentPage - 1, currentPage, currentPage + 1]);
    const items: (number | 'gap')[] = [];
    let prev = -1;
    for (let i = 0; i < total; i++) {
      if (!show.has(i) || i < 0 || i >= total) continue;
      if (prev >= 0 && i - prev > 1) items.push('gap');
      items.push(i);
      prev = i;
    }
    return items;
  })();

  // Hold the form back until the edit-access check resolves, so an expired user
  // never even sees the editable form.
  if (isAuthenticated && !accessChecked) {
    return (
      <div className="poa-form-page">
        <div className="container py-5 text-center">
          <div className="spinner-border text-primary" role="status">
            <span className="visually-hidden">Loading...</span>
          </div>
        </div>
      </div>
    );
  }

  // Editing period is over — show a locked screen with a way to extend access
  // instead of the form itself.
  if (accessExpired) {
    return (
      <div className="poa-form-page">
        <div className="container py-5">
          <div className="row justify-content-center">
            <div className="col-lg-8">
              <div className="card border-0 shadow-sm">
                <div className="card-body text-center p-5">
                  <i className="fas fa-lock mb-3" style={{ fontSize: '2.5rem', color: '#dc3545' }}></i>
                  <h3 className="mb-3">Editing period expired</h3>
                  <p className="text-muted mb-4">{accessMessage}</p>
                  <div className="d-flex gap-2 justify-content-center flex-wrap">
                    <a href="/checkout?product=1367" className="btn btn-primary">Extend Access</a>
                    <a href="/my-account" className="btn btn-outline-secondary">Back to Dashboard</a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const price = fillNow ? (couple ? fillNow.priceCouple : fillNow.priceSolo) : 0;

  return (
    <div className={`poa-form-page${fillNow ? ' fill-now-page' : ''}`}>
      <div className={fillNow ? 'container-fluid fill-now-container py-4' : 'container py-4'}>
        <div className="row justify-content-center">
          <div className={fillNow ? 'col-12' : 'col-lg-10'}>
            {fillNow && (
              <div className="fill-now-intro">
                <p className="lf-eyebrow">Live preview for Louisiana families</p>
                <h1>{fillNow.title}</h1>
                <p className="mb-1">
                  {fillNow.lede} These are the same questions and the same documents as the paid plan. Pages and
                  wording stay locked until you pay; your finished documents are ready to sign.
                </p>
                <div className="fill-now-who" role="group" aria-label="Who is this plan for">
                  <button
                    type="button"
                    className={!couple ? 'active' : undefined}
                    onClick={() => chooseCouple(false)}
                  >
                    {fillNow.soloLabel} &middot; ${fillNow.priceSolo}
                  </button>
                  <button
                    type="button"
                    className={couple ? 'active' : undefined}
                    onClick={() => chooseCouple(true)}
                  >
                    {fillNow.coupleLabel} &middot; ${fillNow.priceCouple}
                  </button>
                </div>
                <FillNowReminder plan={fillNow.slug} couple={couple} />
              </div>
            )}

            {/* Editing Submission Notice */}
            {fillNow ? null : submissionId ? (
              <div className="alert alert-info mb-4">
                <strong onClick={handleTitleClick} style={{ cursor: 'default' }}>
                  Editing Submission
                  {submissionNumber != null && (
                    <span className="ms-2 badge bg-primary">
                      #GP-{String(submissionNumber).padStart(6, '0')}
                    </span>
                  )}
                </strong>
                <p className="mb-0 mt-1">
                  You are editing an existing form submission. Your progress is automatically saved as you move between pages.
                  Changes will be finalized when you complete the form. <a href="/my-account">Back to Dashboard</a>
                </p>
              </div>
            ) : (
              <div className="alert alert-light border mb-4" onClick={handleTitleClick} style={{ cursor: 'default' }}>
                <strong>
                  New Submission
                  {submissionNumber != null && (
                    <span className="ms-2 badge bg-primary">
                      #GP-{String(submissionNumber).padStart(6, '0')}
                    </span>
                  )}
                </strong>
                <p className="mb-0 mt-1">
                  Your progress will be saved as you move between pages.
                </p>
              </div>
            )}

            {/* Intake mode toggle: Guided Form vs. AI Attorney. Both edit the
                same formData; this only swaps which UI shows. */}
            {!fillNow && (
            <div className="d-flex justify-content-center mb-4">
              <div className="btn-group poa-mode-toggle" role="group" aria-label="Intake mode">
                <button
                  type="button"
                  className={`btn ${mode === 'form' ? 'btn-primary' : 'btn-outline-primary'}`}
                  onClick={() => setMode('form')}
                >
                  <i className="fas fa-list me-2"></i>Guided Form
                </button>
                <button
                  type="button"
                  className={`btn ${mode === 'ai' ? 'btn-primary' : 'btn-outline-primary'}`}
                  onClick={() => setMode('ai')}
                >
                  <i className="fas fa-comments me-2"></i>Talk to an Attorney (AI)
                </button>
              </div>
            </div>
            )}

            {/* Progress Bar (guided form only) */}
            {mode === 'form' && (
            <div className="poa-progress mb-4">
              <div className="poa-pagination-label">
                Step {currentPage + 1} of {pages.length} — {getPageDisplayName(pages[currentPage])}
              </div>
              <div className="poa-pagination">
                <button
                  type="button"
                  className="poa-page-arrow"
                  onClick={() => setCurrentPage(Math.max(0, currentPage - 1))}
                  disabled={currentPage === 0}
                  aria-label="Previous step"
                >
                  <i className="fas fa-chevron-left"></i>
                </button>
                {stepWindow.map((item, i) =>
                  item === 'gap' ? (
                    <span key={`gap-${i}`} className="poa-page-gap">…</span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={`poa-page ${item === currentPage ? 'active' : ''} ${item < currentPage ? 'completed' : ''}`}
                      onClick={() => setCurrentPage(item)}
                      title={getPageDisplayName(pages[item])}
                      aria-current={item === currentPage ? 'step' : undefined}
                    >
                      {item + 1}
                    </button>
                  )
                )}
                <button
                  type="button"
                  className="poa-page-arrow"
                  onClick={() => setCurrentPage(Math.min(pages.length - 1, currentPage + 1))}
                  disabled={currentPage === pages.length - 1}
                  aria-label="Next step"
                >
                  <i className="fas fa-chevron-right"></i>
                </button>
              </div>
              <div className="progress" style={{ height: '4px' }}>
                <div className="progress-bar bg-success" style={{ width: `${progress}%` }}></div>
              </div>
            </div>
            )}

            {/* Save Message */}
            {saveMessage && (
              <div className={`alert ${saveMessage.includes('success') || saveMessage.includes('saved') ? 'alert-success' : 'alert-danger'} mb-3`}>
                <strong>{saveMessage.includes('success') || saveMessage.includes('saved') ? '✓ ' : '⚠ '}</strong>
                {saveMessage}
              </div>
            )}

            <div className={fillNow ? 'fill-now-layout' : undefined}>
            {/* Form Content */}
            <div className={`poa-form-container card ${mode === 'ai' ? 'ai-mode' : ''}`}>
              <div className="card-body p-4">
                {mode === 'ai' ? (
                  <AIAttorneyChat
                    formType={formType}
                    formData={formData}
                    onApplyPatch={applyAiPatch}
                    onSwitchToForm={() => setMode('form')}
                  />
                ) : (
                  renderCurrentPage()
                )}
              </div>
              {mode === 'ai' ? (
                <div className="card-footer d-flex justify-content-end align-items-center">
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => handleSave('inprogress')}
                    disabled={isSaving}
                  >
                    {isSaving ? (
                      <><span className="spinner-border spinner-border-sm me-2"></span>Saving...</>
                    ) : (
                      <><i className="fas fa-save me-2"></i>Save Progress</>
                    )}
                  </button>
                </div>
              ) : (
              <div className="card-footer d-flex justify-content-between align-items-center">
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={prevPage}
                  disabled={currentPage === 0}
                >
                  <i className="fas fa-arrow-left me-2"></i> Previous
                </button>

                <div className="d-flex gap-2">
                  {!fillNow && (
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => handleSave('inprogress')}
                    disabled={isSaving}
                  >
                    {isSaving ? (
                      <><span className="spinner-border spinner-border-sm me-2"></span>Saving...</>
                    ) : (
                      <><i className="fas fa-save me-2"></i>Save Progress</>
                    )}
                  </button>
                  )}

                  {currentPage < pages.length - 1 ? (
                    <button type="button" className="btn btn-primary" onClick={nextPage}>
                      Next <i className="fas fa-arrow-right ms-2"></i>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={handleSubmit}
                      disabled={isSubmitting}
                    >
                      {isSubmitting ? (
                        <><span className="spinner-border spinner-border-sm me-2"></span>{fillNow ? 'Starting your order...' : 'Submitting...'}</>
                      ) : fillNow ? (
                        <><i className="fas fa-lock-open me-2"></i>Pay &amp; get my documents &middot; ${price}</>
                      ) : (
                        <><i className="fas fa-check me-2"></i>Submit Form</>
                      )}
                    </button>
                  )}
                </div>
              </div>
              )}
            </div>
            {fillNow && (
              <aside className="fill-now-preview" aria-label="Live preview of your documents">
                <DocPreviewPane formType={formType} formData={formData} pageKey={pages[currentPage]} />
              </aside>
            )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default POAForm;
