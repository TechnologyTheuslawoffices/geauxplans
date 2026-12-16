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
import { dropRetiredChoices, mergeSaved, runChecks } from '../interview/engine';
import { applyPlanAnswers, pageName, stepNumber } from '../interview/interview';
import { loadLiveInterview } from '../interview/live';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA, type FormData } from '../interview/formData';
import '../styles/poa-form.css';

interface POAFormProps {
  /**
   * Fill Now mode: this interview opened before payment, beside a live locked
   * preview of the documents (data/fillNow.ts). Answers stay in this browser
   * and the last step goes to checkout instead of submitting.
   */
  fillNow?: FillNowPlan;
}

/** Saved answers laid over the starting answers, minus choices no longer offered. */
const loadAnswers = (saved: Partial<FormData>): FormData =>
  dropRetiredChoices(mergeSaved(initialFormData, saved), Object.values(PAGES));

const POAFormInner: React.FC<POAFormProps> = ({ fillNow }) => {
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

  // Merge a partial-FormData patch from the AI attorney into shared state. Reuses
  // mergeSaved (recurses into objects, replaces arrays wholesale),
  // so the attorney's fields land exactly where the guided form reads them.
  const applyAiPatch = useCallback(
    (patch: any) => setFormData((prev) => mergeSaved(prev, patch)),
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
      if (draft) setFormData(loadAnswers(draft));
      setAccessChecked(true);
      return;
    }

    // Answers given in the Fill Now tool before paying, used to start a fresh
    // interview. Never applied over a set already saved on the server.
    const applyFillNowDraft = () => {
      const draft = readFillNowDraft<FormData>(formType);
      if (!draft) return;
      setFormData(loadAnswers(draft));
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
            const mergedData = loadAnswers(savedData);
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

  const validatePage = (pageIndex: number): { valid: boolean; errors: Record<string, string> } => {
    const pageName = pages[pageIndex];
    // Pages drawn from a question list carry their own checks.
    const listPage = PAGES[pageName];
    if (listPage) {
      const listErrors = runChecks(listPage, listCtx(pageName));
      return { valid: Object.keys(listErrors).length === 0, errors: listErrors };
    }
    return { valid: true, errors: {} };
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
    next = dropRetiredChoices(next, Object.values(PAGES));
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
  const renderRLTPage = () => renderListPage(PAGES.rlt, 'rlt');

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
  const renderWillDistributionPage = () => renderListPage(PAGES.will_distribution, 'will_distribution');

  // ============================================================================
  // CHILDREN TRUSTS PAGE (Minor Child plans only)
  // ============================================================================
  const renderChildrenTrustsPage = () => renderListPage(PAGES.children_trusts, 'children_trusts');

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

/** Waits for the live interview (Interview Designer) before the form starts. */
const POAForm: React.FC<POAFormProps> = (props) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    loadLiveInterview().then(() => on && setReady(true));
    return () => {
      on = false;
    };
  }, []);
  if (!ready) {
    return (
      <div className="container py-5 text-center text-muted">
        <div className="spinner-border spinner-border-sm me-2" role="status"></div>
        Loading your interview...
      </div>
    );
  }
  return <POAFormInner {...props} />;
};

export default POAForm;
