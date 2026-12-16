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
import { SUFFIX_OPTIONS, RELATIONSHIP_OPTIONS, ENTITY_TYPE_OPTIONS, ENTITY_ROLE_OPTIONS, US_STATES, getCountiesForState, handlePhoneChange } from '../interview/lists';
import { FORM_TYPES, initialFormData, TEST_PREFILL_DATA, createEmptyParty, type FormData, type Party } from '../interview/formData';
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

// Page display names for progress bar
const PAGE_NAMES: Record<string, string> = {
  start: 'Start',
  personal_info: 'Personal',
  spouse_info: 'Second Person',
  children: 'Children',
  agents: 'Other Parties',
  plan_contents: 'Contents',
  // POA Pages
  fpoa: 'FPOA',
  hcpoa: 'HCPOA',
  hcd: 'HCD',
  // Trust Pages
  rlt: 'RLT',
  dor: 'DOR',
  // Will Pages
  executors: 'Executors',
  guardians: 'Guardians',
  will_distribution: 'Distribution',
  // Minor Child Pages
  children_trusts: 'Children Trusts',
  // Review
  review: 'Review',
};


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
  const hasOtherParties: string = ui.hasOtherParties;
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
  const getStepNumber = (pageKey: string): number => {
    const key = pageKey === 'children' || pageKey === 'spouse_info' ? 'personal_info' : pageKey;
    const numbered = pages.filter((p) => p !== 'spouse_info' && p !== 'children');
    const idx = numbered.indexOf(key);
    return idx >= 0 ? idx + 1 : 0;
  };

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


  // Set married flag based on form type
  // For POA forms: always false (matching WordPress behavior)
  // For Trust/Will forms: true for 2-person plans
  useEffect(() => {
    const isTwoPerson = formType.includes('2Person');
    const isPOA = formType.includes('powerOfAttorney');

    // POA forms always have married = false per WordPress
    // Trust/Will forms set married based on 2-person status
    const marriedValue = isPOA ? false : isTwoPerson;

    setFormData(prev => ({
      ...prev,
      married: marriedValue,
    }));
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

  const addParty = () => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: [...(prev.people_or_entities_who_will_serve_as_agents?.parties || []), createEmptyParty()],
      },
    }));
  };

  const removeParty = (index: number) => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: (prev.people_or_entities_who_will_serve_as_agents?.parties || []).filter((_, i) => i !== index),
      },
    }));
  };

  // Children roster helpers
  const addChild = () => {
    setFormData(prev => ({
      ...prev,
      children: [
        ...(prev.children || []),
        { first_name: '', middle_name: '', surname: '', suffix: '', date_of_birth: '', gender: '', parentage: 'Joint', same_address_as_parent: true, street_address: '', street_address_2: '', city: '', state: '', zip: '', parish: '', phone_number: '', last_4_ssn_digits: '', deceased: false, disinherit: false },
      ],
    }));
  };

  const removeChild = (index: number) => {
    setFormData(prev => ({
      ...prev,
      children: (prev.children || []).filter((_, i) => i !== index),
    }));
  };

  const updateChild = (index: number, field: keyof FormData['children'][number], value: any) => {
    setFormData(prev => ({
      ...prev,
      children: (prev.children || []).map((child, i) =>
        i === index ? { ...child, [field]: value } : child
      ),
    }));
  };

  // Successor agent helper functions
  const addSuccessorAgent = (poaType: 'fpoa' | 'hcpoa' | 'spouse_fpoa' | 'spouse_hcpoa') => {
    setFormData(prev => ({
      ...prev,
      [poaType]: {
        ...prev[poaType],
        successor_agents: [
          ...(prev[poaType].successor_agents || []),
          { successor_agent_to_serve: '', second_successor_coagent_to_serve: '', agents_serve_alone: '' }
        ],
      },
    }));
  };

  const removeSuccessorAgent = (poaType: 'fpoa' | 'hcpoa' | 'spouse_fpoa' | 'spouse_hcpoa', index: number) => {
    setFormData(prev => ({
      ...prev,
      [poaType]: {
        ...prev[poaType],
        successor_agents: (prev[poaType].successor_agents || []).filter((_, i) => i !== index),
      },
    }));
  };

  const updateSuccessorAgent = (poaType: 'fpoa' | 'hcpoa' | 'spouse_fpoa' | 'spouse_hcpoa', index: number, field: string, value: string) => {
    setFormData(prev => ({
      ...prev,
      [poaType]: {
        ...prev[poaType],
        successor_agents: (prev[poaType].successor_agents || []).map((agent, i) =>
          i === index ? { ...agent, [field]: value } : agent
        ),
      },
    }));
  };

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

  // Executor options for a given principal's pourover will. The "other
  // principal" (the spouse for the client's will, the client for the spouse's)
  // is a selectable option; the backend `findPartyId` resolves those display
  // names to client/spouse ids, so no id plumbing is needed here.
  const getExecutorOptions = (principal: ExecutorPrincipal = 'client'): string[] => {
    const pi = formData.personal_info;
    const si = formData.spouse_info;
    const clientName = [pi.first_name, pi.middle_name, pi.surname].filter(Boolean).join(' ');
    const spouseName = [si.first_name, si.middle_name, si.surname].filter(Boolean).join(' ');
    const otherName = principal === 'spouse' ? clientName : spouseName;
    return Array.from(new Set([otherName, ...getBeneficiaryOptions()].filter(Boolean)));
  };

  // Agent dropdown pool for the FPOA/HCPOA pages. WordPress lists EVERY person
  // entered — all parties on the Agents step PLUS all children — and does not
  // gate them behind any flag.
  //
  // NOTE: We removed the "Will this person be named as a Financial Agent or
  // Healthcare Agent?" (Yes/No) question from the Agents page, so the old
  // `is_an_agent === 'Yes'` filter that used to narrow this list is gone and the
  // full pool is offered. To restore that gate later, re-add the question in
  // renderOtherPartiesPage and filter `parties` by `p.is_an_agent === 'Yes'`.
  const getAgentPartyOptions = (): Party[] => {
    const parties = formData.people_or_entities_who_will_serve_as_agents?.parties || [];
    const childParties: Party[] = (formData.children || []).map((c, i) => ({
      ...createEmptyParty(),
      id: `child_${i}`,
      type_of_party: 'An individual person',
      first_name: c.first_name || '',
      middle_name: c.middle_name || '',
      surname: c.surname || '',
      suffix: c.suffix || '',
    }));
    return [...parties, ...childParties];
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

  // ---- Will/Pourover: initial + successor executors groups ----
  // primary_executor / successor_executor are kept in sync for the backend contract.
  // Generalized over principal so a 2-person plan can drive each spouse's own
  // pourover-will section; call sites default to the client.
  type ExecutorPrincipal = 'client' | 'spouse';
  const execFields = (principal: ExecutorPrincipal) => principal === 'spouse'
    ? {
        initial: 'spouse_initial_executors' as const,
        successor: 'spouse_successor_executors' as const,
        primarySingle: 'spouse_primary_executor' as const,
        successorSingle: 'spouse_successor_executor' as const,
      }
    : {
        initial: 'initial_executors' as const,
        successor: 'successor_executors' as const,
        primarySingle: 'primary_executor' as const,
        successorSingle: 'successor_executor' as const,
      };
  const syncExecutorSingles = (info: FormData['will_info'], principal: ExecutorPrincipal = 'client'): FormData['will_info'] => {
    const f = execFields(principal);
    return {
      ...info,
      [f.primarySingle]: (info[f.initial] as Array<{ initial_executor: string }>)?.[0]?.initial_executor || '',
      [f.successorSingle]: (info[f.successor] as Array<{ successor_agent_to_serve: string }>)?.[0]?.successor_agent_to_serve || '',
    };
  };
  const addInitialExecutor = (principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.initial]: [...(prev.will_info[f.initial] as any[] || []), { initial_executor: '', co_executor: '' }] }, principal) };
  });
  const removeInitialExecutor = (index: number, principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.initial]: (prev.will_info[f.initial] as any[] || []).filter((_, i) => i !== index) }, principal) };
  });
  const updateInitialExecutor = (index: number, field: 'initial_executor' | 'co_executor', value: string, principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.initial]: (prev.will_info[f.initial] as any[] || []).map((e, i) => i === index ? { ...e, [field]: value } : e) }, principal) };
  });
  const addSuccessorExecutor = (principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.successor]: [...(prev.will_info[f.successor] as any[] || []), { successor_agent_to_serve: '', second_successor_coagent_to_serve: '' }] }, principal) };
  });
  const removeSuccessorExecutor = (index: number, principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.successor]: (prev.will_info[f.successor] as any[] || []).filter((_, i) => i !== index) }, principal) };
  });
  const updateSuccessorExecutor = (index: number, field: 'successor_agent_to_serve' | 'second_successor_coagent_to_serve', value: string, principal: ExecutorPrincipal = 'client') => setFormData(prev => {
    const f = execFields(principal);
    return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.successor]: (prev.will_info[f.successor] as any[] || []).map((e, i) => i === index ? { ...e, [field]: value } : e) }, principal) };
  });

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

  const updateParty = (index: number, field: string, value: any) => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: (prev.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, i) =>
          i === index ? { ...party, [field]: value } : party
        ),
      },
    }));
  };

  // Signer management for entity parties
  const addSigner = (partyIndex: number) => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: (prev.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, i) =>
          i === partyIndex
            ? {
                ...party,
                signers: [
                  ...(party.signers || []),
                  { first_name: '', middle_name: '', surname: '', suffix: '', title: '' },
                ],
              }
            : party
        ),
      },
    }));
  };

  const updateSigner = (partyIndex: number, signerIndex: number, field: string, value: string) => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: (prev.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, i) =>
          i === partyIndex
            ? {
                ...party,
                signers: (party.signers || []).map((signer, si) =>
                  si === signerIndex ? { ...signer, [field]: value } : signer
                ),
              }
            : party
        ),
      },
    }));
  };

  const removeSigner = (partyIndex: number, signerIndex: number) => {
    setFormData(prev => ({
      ...prev,
      people_or_entities_who_will_serve_as_agents: {
        parties: (prev.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, i) =>
          i === partyIndex
            ? {
                ...party,
                signers: (party.signers || []).filter((_, si) => si !== signerIndex),
              }
            : party
        ),
      },
    }));
  };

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

    if (pageName === 'agents') {
      // Other Parties is optional: selecting "No" (or adding at least one party)
      // lets the user continue. Only block if they haven't answered and haven't
      // added anyone.
      const partyCount = (formData.people_or_entities_who_will_serve_as_agents?.parties || []).length;
      if (hasOtherParties !== 'No' && partyCount === 0) {
        newErrors['agents'] = 'Add at least one party, or select "No".';
      }
    }

    if (pageName === 'executors') {
      const wi = formData.will_info;
      const isTwoPerson = formType.includes('2Person');
      // Each principal is satisfied by either the sole-executor shortcut === 'Yes'
      // or a named initial executor.
      const clientOk = wi.name_second_principal_as_executor === 'Yes'
        || Boolean((wi.initial_executors || [])[0]?.initial_executor);
      if (!clientOk) {
        newErrors['will_info.initial_executors'] = 'Select at least one Executor.';
      }
      if (isTwoPerson) {
        const spouseOk = wi.name_first_principal_as_executor === 'Yes'
          || Boolean((wi.spouse_initial_executors || [])[0]?.initial_executor);
        if (!spouseOk) {
          newErrors['will_info.spouse_initial_executors'] = 'Select at least one Executor.';
        }
      }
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

    if (pageName === 'dor') {
      const dor = formData.dor;
      if (!dor.parish_where_home_is_located) {
        newErrors['dor.parish_where_home_is_located'] = 'Parish or county is required.';
      }
      if (dor.have_full_legal_description_for_home === 'Yes, I have the complete legal description' &&
          !String(dor.full_legal_description || '').trim()) {
        newErrors['dor.full_legal_description'] = 'Enter the full legal description.';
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

  // Get page display name based on form type (POA uses "Principal 2" instead of "Spouse")
  const getPageDisplayName = (page: string): string => {
    const isPOA = formType.includes('powerOfAttorney');
    if (page === 'spouse_info') {
      return isPOA ? 'Principal 2' : 'Second Person';
    }
    return PAGE_NAMES[page] || page;
  };

  const renderStartPage = () => renderListPage(PAGES.start, 'start');

  const renderPersonalInfoPage = () => renderListPage(PAGES.personal_info, 'personal_info');

  const renderSecondPrincipalPage = () => renderListPage(PAGES.spouse_info, 'spouse_info');

  const renderPlanContentsPage = () => renderListPage(PAGES.plan_contents, 'plan_contents');

  // De-dup for the agent dropdowns (FPOA/HCPOA, both principals): a person named
  // in one agent slot is removed from the other dropdowns, mirroring the
  // executor fix, so the same person can't be initial agent AND co-agent AND a
  // successor. Stored values are party display names or the synthetic
  // "spouse"/"client" tokens, so those de-dupe too.
  const takenAgentSet = (
    initial: { person_to_serve?: string; second_coagent_person_to_serve?: string } | undefined,
    successors: Array<{ successor_agent_to_serve?: string; second_successor_coagent_to_serve?: string }> | undefined,
  ): Set<string> => {
    const taken = new Set<string>();
    if (initial?.person_to_serve) taken.add(initial.person_to_serve);
    if (initial?.second_coagent_person_to_serve) taken.add(initial.second_coagent_person_to_serve);
    (successors || []).forEach((a) => {
      if (a.successor_agent_to_serve) taken.add(a.successor_agent_to_serve);
      if (a.second_successor_coagent_to_serve) taken.add(a.second_successor_coagent_to_serve);
    });
    return taken;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filterAgentParties = (parties: any[], current: string, taken: Set<string>): any[] =>
    parties.filter((p) => {
      const dn = getPartyDisplayName(p);
      return dn === current || !taken.has(dn);
    });

  const renderFPOAPage = () => {
    // Full pool: all Agents-step parties + all children (see getAgentPartyOptions).
    const agentParties = getAgentPartyOptions();
    const takenFpoaClient = takenAgentSet(formData.fpoa.fpoa_initial_agents, formData.fpoa.successor_agents);
    const takenFpoaSpouse = takenAgentSet(formData.spouse_fpoa.fpoa_initial_agents, formData.spouse_fpoa.successor_agents);
    const isTwoPerson = formType.includes('2Person');
    const isPOA = formType.includes('powerOfAttorney');
    const secondPersonLabel = isPOA ? 'Second Principal' : 'Second Person';
    const getSecondPersonName = () => formData.spouse_info.first_name || secondPersonLabel;

    return (
      <div className="poa-page">
        <h2>{getStepNumber('fpoa')}. Financial Power of Attorney</h2>
        <p className="text-muted mb-3">
          A Financial Power of Attorney (FPOA) is a legal document that allows an individual to designate another
          person to make financial decisions for him or her when he or she cannot make decisions for himself or herself.
        </p>
        <p className="text-muted mb-3">
          Your agent's powers will include the full power to act and transact business on your behalf, including, but
          not limited to, purchasing and selling assets, establishing legal entities, such as trusts and limited
          liability companies, making and accepting donations, participating in legal proceedings, and virtually any
          other legal act that you could personally undertake.
        </p>
        <h4 className="mt-4 mb-3">{getPrincipalFullName()}'s Financial Power of Attorney</h4>
        <p className="text-muted mb-3">
          Choose {getPrincipalFullName()}'s Agents for the Financial Power of Attorney (the person {getPrincipalFullName()} wants
          to make financial decisions for them if they are incapacitated). {getPrincipalFullName()} may select a Co-Agent to
          serve at the same time as the Initial Agent.
        </p>
        <p className="text-muted mb-3">Decisions of Co-Agents will be made jointly by mutual consent.</p>
        <div className="alert alert-light border mb-4">
          <strong>If you do not see the name of the person or entity you wish to designate as an Agent:</strong>
          <div className="d-flex align-items-center mt-2 flex-wrap">
            <span>Return to Step 3</span>
            <span className="mx-2">&rarr;</span>
            <span>Select "yes" that the person will serve as Financial Agent or Medical Agent</span>
            <span className="mx-2">&rarr;</span>
            <span>Add the last 4 digits of the SSN or EIN as appropriate.</span>
            <span className="ms-2 text-success">&#10003;</span>
          </div>
        </div>

        <p className="mb-3">Select the Initial Agent(s) for {getPrincipalFullName()}'s Financial Power of Attorney:</p>
        <div className="card mb-3">
          <div
            className="card-header bg-primary text-white d-flex justify-content-between align-items-center"
            style={{ cursor: 'pointer' }}
            onClick={() => toggleAgentPanel('fpoa-client')}
          >
            <span>Initial Agent(s)</span>
            <span>{collapsedAgentPanels['fpoa-client'] ? '+' : '−'}</span>
          </div>
          <div className={`card-body ${collapsedAgentPanels['fpoa-client'] ? 'd-none' : ''}`}>
            <div className="row">
              <div className="col-md-6 mb-3">
                <label className="form-label">Select the person you want to serve:</label>
                <select
                  className="form-select"
                  value={formData.fpoa.fpoa_initial_agents.person_to_serve}
                  onChange={(e) => updateNestedFormData('fpoa.fpoa_initial_agents.person_to_serve', e.target.value)}
                >
                  <option value="">Select Agent...</option>
                  {isTwoPerson && (formData.fpoa.fpoa_initial_agents.person_to_serve === 'spouse' || !takenFpoaClient.has('spouse')) && (
                    <option value="spouse">{getSecondPersonName()}</option>
                  )}
                  {filterAgentParties(agentParties, formData.fpoa.fpoa_initial_agents.person_to_serve, takenFpoaClient).map((party) => (
                    <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-6 mb-3">
                <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve at the same time as the Initial Agent, select them here:</label>
                <select
                  className="form-select"
                  value={formData.fpoa.fpoa_initial_agents.second_coagent_person_to_serve}
                  onChange={(e) => updateNestedFormData('fpoa.fpoa_initial_agents.second_coagent_person_to_serve', e.target.value)}
                >
                  <option value="">None</option>
                  {filterAgentParties(agentParties, formData.fpoa.fpoa_initial_agents.second_coagent_person_to_serve, takenFpoaClient).map((party) => (
                    <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                  ))}
                </select>
              </div>
            </div>
            {formData.fpoa.fpoa_initial_agents.second_coagent_person_to_serve && (
              <div className="mb-3">
                <label className="form-label">Can each agent act independently?</label>
                <div>
                  <div className="form-check form-check-inline">
                    <input
                      type="radio"
                      className="form-check-input"
                      name="fpoa_serve_alone"
                      value="Yes"
                      checked={formData.fpoa.fpoa_initial_agents.agents_serve_alone === 'Yes'}
                      onChange={(e) => updateNestedFormData('fpoa.fpoa_initial_agents.agents_serve_alone', e.target.value)}
                    />
                    <label className="form-check-label">Yes - Each agent can act alone</label>
                  </div>
                  <div className="form-check form-check-inline">
                    <input
                      type="radio"
                      className="form-check-input"
                      name="fpoa_serve_alone"
                      value="No"
                      checked={formData.fpoa.fpoa_initial_agents.agents_serve_alone === 'No'}
                      onChange={(e) => updateNestedFormData('fpoa.fpoa_initial_agents.agents_serve_alone', e.target.value)}
                    />
                    <label className="form-check-label">No - Agents must act together</label>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mb-3">
          <label className="form-label">Will Successor Agent(s) be appointed for {getPrincipalFullName()}'s Financial Power of Attorney?</label>
          <div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="fpoa_successors"
                value="Yes"
                checked={formData.fpoa.has_appointer_successor_agents === 'Yes'}
                onChange={(e) => updateNestedFormData('fpoa.has_appointer_successor_agents', e.target.value)}
              />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="fpoa_successors"
                value="No"
                checked={formData.fpoa.has_appointer_successor_agents === 'No'}
                onChange={(e) => updateNestedFormData('fpoa.has_appointer_successor_agents', e.target.value)}
              />
              <label className="form-check-label">No</label>
            </div>
          </div>
        </div>

        {/* Successor Agents Section - appears when Yes is selected */}
        {formData.fpoa.has_appointer_successor_agents === 'Yes' && (
          <>
            <p className="text-muted mb-2">
              The successor agents will serve if all of the initial Agents are unable to serve.
              These successor Agents will serve in the order they are entered.
              Successor agents are not required, but are usually recommended.
            </p>
            <p className="mb-3">Select the successor agents for {getPrincipalFullName()}'s Financial Power of Attorney:</p>

            {(formData.fpoa.successor_agents || []).map((agent, index) => (
              <div key={index} className="card mb-2">
                <div className="card-header bg-primary text-white d-flex justify-content-between align-items-center">
                  <span>{getOrdinalLabel(index)} Successor Agent(s)</span>
                  <div>
                    <button
                      type="button"
                      className="btn btn-sm btn-link text-white"
                      onClick={() => removeSuccessorAgent('fpoa', index)}
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div className="card-body">
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Select the person you want to serve:</label>
                      <select
                        className="form-select"
                        value={agent.successor_agent_to_serve || ''}
                        onChange={(e) => updateSuccessorAgent('fpoa', index, 'successor_agent_to_serve', e.target.value)}
                      >
                        <option value="">Select Agent...</option>
                        {filterAgentParties(agentParties, agent.successor_agent_to_serve || '', takenFpoaClient).map((party) => (
                          <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve as Successor Agent, select them here:</label>
                      <select
                        className="form-select"
                        value={agent.second_successor_coagent_to_serve || ''}
                        onChange={(e) => updateSuccessorAgent('fpoa', index, 'second_successor_coagent_to_serve', e.target.value)}
                      >
                        <option value="">None</option>
                        {filterAgentParties(agentParties, agent.second_successor_coagent_to_serve || '', takenFpoaClient).map((party) => (
                          <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <button
              type="button"
              className="btn btn-outline-primary mb-3"
              onClick={() => addSuccessorAgent('fpoa')}
            >
              + Add {getOrdinalLabel((formData.fpoa.successor_agents || []).length)} Successor Agent(s)
            </button>
          </>
        )}

        {/* Second Principal FPOA Section for 2-person forms */}
        {isTwoPerson && (
          <>
            <hr className="my-5" />
            <h4 className="mb-3">{getSecondPersonName()}'s Financial Power of Attorney</h4>
            <p className="text-muted mb-3">
              Choose {getSecondPersonName()}'s Agents for the Financial Power of Attorney (the person {getSecondPersonName()} wants
              to make financial decisions for them if they are incapacitated). {getSecondPersonName()} may select a Co-Agent to
              serve at the same time as the Initial Agent.
            </p>
            <p className="text-muted mb-3">Decisions of Co-Agents will be made jointly by mutual consent.</p>

            <p className="mb-3">Select the Initial Agent(s) for {getSecondPersonName()}'s Financial Power of Attorney:</p>
            <div className="card mb-3">
              <div
                className="card-header bg-primary text-white d-flex justify-content-between align-items-center"
                style={{ cursor: 'pointer' }}
                onClick={() => toggleAgentPanel('fpoa-spouse')}
              >
                <span>Initial Agent(s)</span>
                <span>{collapsedAgentPanels['fpoa-spouse'] ? '+' : '−'}</span>
              </div>
              <div className={`card-body ${collapsedAgentPanels['fpoa-spouse'] ? 'd-none' : ''}`}>
                <div className="row">
                  <div className="col-md-6 mb-3">
                    <label className="form-label">Select the person you want to serve:</label>
                    <select
                      className="form-select"
                      value={formData.spouse_fpoa.fpoa_initial_agents.person_to_serve}
                      onChange={(e) => updateNestedFormData('spouse_fpoa.fpoa_initial_agents.person_to_serve', e.target.value)}
                    >
                      <option value="">Select Agent...</option>
                      {(formData.spouse_fpoa.fpoa_initial_agents.person_to_serve === 'client' || !takenFpoaSpouse.has('client')) && (
                        <option value="client">{formData.personal_info.first_name || 'First Principal'} ({isPOA ? 'First Principal' : 'First Person'})</option>
                      )}
                      {filterAgentParties(agentParties, formData.spouse_fpoa.fpoa_initial_agents.person_to_serve, takenFpoaSpouse).map((party) => (
                        <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6 mb-3">
                    <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve at the same time as the Initial Agent, select them here:</label>
                    <select
                      className="form-select"
                      value={formData.spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve}
                      onChange={(e) => updateNestedFormData('spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve', e.target.value)}
                    >
                      <option value="">None</option>
                      {filterAgentParties(agentParties, formData.spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve, takenFpoaSpouse).map((party) => (
                        <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {formData.spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve && (
                  <div className="mb-3">
                    <label className="form-label">Can each agent act independently?</label>
                    <div>
                      <div className="form-check form-check-inline">
                        <input
                          type="radio"
                          className="form-check-input"
                          name="spouse_fpoa_serve_alone"
                          value="Yes"
                          checked={formData.spouse_fpoa.fpoa_initial_agents.agents_serve_alone === 'Yes'}
                          onChange={(e) => updateNestedFormData('spouse_fpoa.fpoa_initial_agents.agents_serve_alone', e.target.value)}
                        />
                        <label className="form-check-label">Yes - Each agent can act alone</label>
                      </div>
                      <div className="form-check form-check-inline">
                        <input
                          type="radio"
                          className="form-check-input"
                          name="spouse_fpoa_serve_alone"
                          value="No"
                          checked={formData.spouse_fpoa.fpoa_initial_agents.agents_serve_alone === 'No'}
                          onChange={(e) => updateNestedFormData('spouse_fpoa.fpoa_initial_agents.agents_serve_alone', e.target.value)}
                        />
                        <label className="form-check-label">No - Agents must act together</label>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mb-3">
              <label className="form-label">Will Successor Agent(s) be appointed for {getSecondPersonName()}'s Financial Power of Attorney?</label>
              <div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_fpoa_successors"
                    value="Yes"
                    checked={formData.spouse_fpoa.has_appointer_successor_agents === 'Yes'}
                    onChange={(e) => updateNestedFormData('spouse_fpoa.has_appointer_successor_agents', e.target.value)}
                  />
                  <label className="form-check-label">Yes</label>
                </div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_fpoa_successors"
                    value="No"
                    checked={formData.spouse_fpoa.has_appointer_successor_agents === 'No'}
                    onChange={(e) => updateNestedFormData('spouse_fpoa.has_appointer_successor_agents', e.target.value)}
                  />
                  <label className="form-check-label">No</label>
                </div>
              </div>
            </div>

            {/* Spouse FPOA Successor Agents Section */}
            {formData.spouse_fpoa.has_appointer_successor_agents === 'Yes' && (
              <>
                <p className="text-muted mb-2">
                  The successor agents will serve if all of the initial Agents are unable to serve.
                  These successor Agents will serve in the order they are entered.
                </p>
                <p className="mb-3">Select the successor agents for {getSecondPersonName()}'s Financial Power of Attorney:</p>

                {(formData.spouse_fpoa.successor_agents || []).map((agent, index) => (
                  <div key={index} className="card mb-2">
                    <div className="card-header bg-primary text-white d-flex justify-content-between align-items-center">
                      <span>{getOrdinalLabel(index)} Successor Agent(s)</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-white"
                        onClick={() => removeSuccessorAgent('spouse_fpoa', index)}
                      >
                        ×
                      </button>
                    </div>
                    <div className="card-body">
                      <div className="row">
                        <div className="col-md-6 mb-3">
                          <label className="form-label">Select the person you want to serve:</label>
                          <select
                            className="form-select"
                            value={agent.successor_agent_to_serve || ''}
                            onChange={(e) => updateSuccessorAgent('spouse_fpoa', index, 'successor_agent_to_serve', e.target.value)}
                          >
                            <option value="">Select Agent...</option>
                            {(agent.successor_agent_to_serve === 'client' || !takenFpoaSpouse.has('client')) && (
                              <option value="client">{formData.personal_info.first_name || 'Client'} ({isPOA ? 'First Principal' : 'First Person'})</option>
                            )}
                            {filterAgentParties(agentParties, agent.successor_agent_to_serve || '', takenFpoaSpouse).map((party) => (
                              <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                            ))}
                          </select>
                        </div>
                        <div className="col-md-6 mb-3">
                          <label className="form-label">If you want to appoint a Co-Agent as Successor, select them here:</label>
                          <select
                            className="form-select"
                            value={agent.second_successor_coagent_to_serve || ''}
                            onChange={(e) => updateSuccessorAgent('spouse_fpoa', index, 'second_successor_coagent_to_serve', e.target.value)}
                          >
                            <option value="">None</option>
                            {filterAgentParties(agentParties, agent.second_successor_coagent_to_serve || '', takenFpoaSpouse).map((party) => (
                              <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  className="btn btn-outline-primary mb-3"
                  onClick={() => addSuccessorAgent('spouse_fpoa')}
                >
                  + Add {getOrdinalLabel((formData.spouse_fpoa.successor_agents || []).length)} Successor Agent(s)
                </button>
              </>
            )}
          </>
        )}
      </div>
    );
  };

  const renderHCPOAPage = () => {
    // Full pool: all Agents-step parties + all children (see getAgentPartyOptions).
    const agentParties = getAgentPartyOptions();
    const takenHcpoaClient = takenAgentSet(formData.hcpoa.hcpoa_initial_agents, formData.hcpoa.successor_agents);
    const takenHcpoaSpouse = takenAgentSet(formData.spouse_hcpoa.hcpoa_initial_agents, formData.spouse_hcpoa.successor_agents);
    const isTwoPerson = formType.includes('2Person');
    const isPOA = formType.includes('powerOfAttorney');
    const secondPersonLabel = isPOA ? 'Second Principal' : 'Second Person';
    const getSecondPersonName = () => formData.spouse_info.first_name || secondPersonLabel;

    return (
      <div className="poa-page">
        <h2>{getStepNumber('hcpoa')}. Healthcare Power of Attorney</h2>
        <p className="text-muted mb-3">
          A Health Care Power of Attorney (HCPOA) is a legal document that allows an individual to designate another
          person to make medical decisions for him or her when he or she cannot make decisions for himself or herself.
        </p>
        <p className="text-muted mb-3">
          In other words it names someone who stands in your shoes and tells the doctors what to do or what not do for
          you. A person need not be terminally ill, elderly, or facing high risk activities to execute a HCPOA. Health
          care decisions include the power to consent, refuse consent or withdraw consent to any type of medical care,
          treatment, service or procedure. A HCPOA is also referred to as health care proxy, medical power of attorney
          and Durable Power of Attorney for Health Care.
        </p>

        <h4 className="mt-4 mb-3">{getPrincipalFullName()}'s Healthcare Power of Attorney</h4>

        <div className="mb-3">
          <label className="form-label">Does {getPrincipalFullName()} wish to be an organ donor?</label>
          <div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="organ_donor"
                value="Yes"
                checked={formData.hcpoa.wish_to_be_organ_donor === 'Yes'}
                onChange={(e) => updateNestedFormData('hcpoa.wish_to_be_organ_donor', e.target.value)}
              />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="organ_donor"
                value="No"
                checked={formData.hcpoa.wish_to_be_organ_donor === 'No'}
                onChange={(e) => updateNestedFormData('hcpoa.wish_to_be_organ_donor', e.target.value)}
              />
              <label className="form-check-label">No</label>
            </div>
          </div>
        </div>

        <div className="mb-4">
          <label className="form-label">Does {getPrincipalFullName()} wish to donate their body to science?</label>
          <div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="donate_science"
                value="Yes"
                checked={formData.hcpoa.wish_to_donate_body_to_science === 'Yes'}
                onChange={(e) => updateNestedFormData('hcpoa.wish_to_donate_body_to_science', e.target.value)}
              />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="donate_science"
                value="No"
                checked={formData.hcpoa.wish_to_donate_body_to_science === 'No'}
                onChange={(e) => updateNestedFormData('hcpoa.wish_to_donate_body_to_science', e.target.value)}
              />
              <label className="form-check-label">No</label>
            </div>
          </div>
        </div>

        <p className="text-muted mb-3">
          Choose {getPrincipalFullName()}'s Agents for the Healthcare Power of Attorney (the person{' '}
          {getPrincipalFullName()} wants to make health care decisions for them if they are incapacitated).{' '}
          {getPrincipalFullName()} may select a Co-Agent to serve at the same time as the Agent.
        </p>
        <p className="text-muted mb-3">Decisions of Co-Agents will be made jointly by mutual consent.</p>

        <p className="mb-3">Select the Agent(s) for {getPrincipalFullName()}'s Health Care Power of Attorney:</p>
        <div className="card mb-3">
          <div
            className="card-header bg-primary text-white d-flex justify-content-between align-items-center"
            style={{ cursor: 'pointer' }}
            onClick={() => toggleAgentPanel('hcpoa-client')}
          >
            <span>Initial Agent(s)</span>
            <span>{collapsedAgentPanels['hcpoa-client'] ? '+' : '−'}</span>
          </div>
          <div className={`card-body ${collapsedAgentPanels['hcpoa-client'] ? 'd-none' : ''}`}>
            <div className="row">
              <div className="col-md-6 mb-3">
                <label className="form-label">Select the person you want to serve:</label>
                <select
                  className="form-select"
                  value={formData.hcpoa.hcpoa_initial_agents.person_to_serve}
                  onChange={(e) => updateNestedFormData('hcpoa.hcpoa_initial_agents.person_to_serve', e.target.value)}
                >
                  <option value="">Select Agent...</option>
                  {isTwoPerson && (formData.hcpoa.hcpoa_initial_agents.person_to_serve === 'spouse' || !takenHcpoaClient.has('spouse')) && (
                    <option value="spouse">{getSecondPersonName()}</option>
                  )}
                  {filterAgentParties(agentParties, formData.hcpoa.hcpoa_initial_agents.person_to_serve, takenHcpoaClient).map((party) => (
                    <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-6 mb-3">
                <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve at the same time as the Initial Agent, select them here:</label>
                <select
                  className="form-select"
                  value={formData.hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve}
                  onChange={(e) => updateNestedFormData('hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve', e.target.value)}
                >
                  <option value="">None</option>
                  {filterAgentParties(agentParties, formData.hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve, takenHcpoaClient).map((party) => (
                    <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                  ))}
                </select>
              </div>
            </div>
            {formData.hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve && (
              <div className="mb-3">
                <label className="form-label">Can each agent act independently?</label>
                <div>
                  <div className="form-check form-check-inline">
                    <input
                      type="radio"
                      className="form-check-input"
                      name="hcpoa_serve_alone"
                      value="Yes"
                      checked={formData.hcpoa.hcpoa_initial_agents.agents_serve_alone === 'Yes'}
                      onChange={(e) => updateNestedFormData('hcpoa.hcpoa_initial_agents.agents_serve_alone', e.target.value)}
                    />
                    <label className="form-check-label">Yes - Each can act alone</label>
                  </div>
                  <div className="form-check form-check-inline">
                    <input
                      type="radio"
                      className="form-check-input"
                      name="hcpoa_serve_alone"
                      value="No"
                      checked={formData.hcpoa.hcpoa_initial_agents.agents_serve_alone === 'No'}
                      onChange={(e) => updateNestedFormData('hcpoa.hcpoa_initial_agents.agents_serve_alone', e.target.value)}
                    />
                    <label className="form-check-label">No - Must act together</label>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mb-3">
          <label className="form-label">Will Successor Agent(s) be appointed for {getPrincipalFullName()}'s Healthcare Power of Attorney?</label>
          <div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="hcpoa_successors"
                value="Yes"
                checked={formData.hcpoa.has_appointed_successor_agents === 'Yes'}
                onChange={(e) => updateNestedFormData('hcpoa.has_appointed_successor_agents', e.target.value)}
              />
              <label className="form-check-label">Yes</label>
            </div>
            <div className="form-check form-check-inline">
              <input
                type="radio"
                className="form-check-input"
                name="hcpoa_successors"
                value="No"
                checked={formData.hcpoa.has_appointed_successor_agents === 'No'}
                onChange={(e) => updateNestedFormData('hcpoa.has_appointed_successor_agents', e.target.value)}
              />
              <label className="form-check-label">No</label>
            </div>
          </div>
        </div>

        {/* Successor Agents Section - appears when Yes is selected */}
        {formData.hcpoa.has_appointed_successor_agents === 'Yes' && (
          <>
            <p className="text-muted mb-2">
              The successor agents will serve if all of the initial Agents are unable to serve.
              These successor Agents will serve in the order they are entered.
              Successor agents are not required, but are usually recommended.
            </p>
            <p className="mb-3">Select the successor agents for {getPrincipalFullName()}'s Healthcare Power of Attorney:</p>

            {(formData.hcpoa.successor_agents || []).map((agent, index) => (
              <div key={index} className="card mb-2">
                <div className="card-header bg-primary text-white d-flex justify-content-between align-items-center">
                  <span>{getOrdinalLabel(index)} Successor Agent(s)</span>
                  <div>
                    <button
                      type="button"
                      className="btn btn-sm btn-link text-white"
                      onClick={() => removeSuccessorAgent('hcpoa', index)}
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div className="card-body">
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Select the person you want to serve:</label>
                      <select
                        className="form-select"
                        value={agent.successor_agent_to_serve || ''}
                        onChange={(e) => updateSuccessorAgent('hcpoa', index, 'successor_agent_to_serve', e.target.value)}
                      >
                        <option value="">Select Agent...</option>
                        {filterAgentParties(agentParties, agent.successor_agent_to_serve || '', takenHcpoaClient).map((party) => (
                          <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve as Successor Agent, select them here:</label>
                      <select
                        className="form-select"
                        value={agent.second_successor_coagent_to_serve || ''}
                        onChange={(e) => updateSuccessorAgent('hcpoa', index, 'second_successor_coagent_to_serve', e.target.value)}
                      >
                        <option value="">None</option>
                        {filterAgentParties(agentParties, agent.second_successor_coagent_to_serve || '', takenHcpoaClient).map((party) => (
                          <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <button
              type="button"
              className="btn btn-outline-primary mb-3"
              onClick={() => addSuccessorAgent('hcpoa')}
            >
              + Add {getOrdinalLabel((formData.hcpoa.successor_agents || []).length)} Successor Agent(s)
            </button>
          </>
        )}

        {/* Second Principal HCPOA Section for 2-person forms */}
        {isTwoPerson && (
          <>
            <hr className="my-5" />
            <h4 className="mb-3">{getSecondPersonName()}'s Healthcare Power of Attorney</h4>

            <div className="mb-3">
              <label className="form-label">Does {getSecondPersonName()} wish to be an organ donor?</label>
              <div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_organ_donor"
                    value="Yes"
                    checked={formData.spouse_hcpoa.wish_to_be_organ_donor === 'Yes'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.wish_to_be_organ_donor', e.target.value)}
                  />
                  <label className="form-check-label">Yes</label>
                </div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_organ_donor"
                    value="No"
                    checked={formData.spouse_hcpoa.wish_to_be_organ_donor === 'No'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.wish_to_be_organ_donor', e.target.value)}
                  />
                  <label className="form-check-label">No</label>
                </div>
              </div>
            </div>

            <div className="mb-4">
              <label className="form-label">Does {getSecondPersonName()} wish to donate their body to science?</label>
              <div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_donate_science"
                    value="Yes"
                    checked={formData.spouse_hcpoa.wish_to_donate_body_to_science === 'Yes'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.wish_to_donate_body_to_science', e.target.value)}
                  />
                  <label className="form-check-label">Yes</label>
                </div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_donate_science"
                    value="No"
                    checked={formData.spouse_hcpoa.wish_to_donate_body_to_science === 'No'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.wish_to_donate_body_to_science', e.target.value)}
                  />
                  <label className="form-check-label">No</label>
                </div>
              </div>
            </div>

            <p className="text-muted mb-3">
              Choose {getSecondPersonName()}'s Agents for the Healthcare Power of Attorney (the person{' '}
              {getSecondPersonName()} wants to make health care decisions for them if they are incapacitated).{' '}
              {getSecondPersonName()} may select a Co-Agent to serve at the same time as the Agent.
            </p>
            <p className="text-muted mb-3">Decisions of Co-Agents will be made jointly by mutual consent.</p>

            <p className="mb-3">Select the Agent(s) for {getSecondPersonName()}'s Health Care Power of Attorney:</p>
            <div className="card mb-3">
              <div
                className="card-header bg-primary text-white d-flex justify-content-between align-items-center"
                style={{ cursor: 'pointer' }}
                onClick={() => toggleAgentPanel('hcpoa-spouse')}
              >
                <span>Initial Agent(s)</span>
                <span>{collapsedAgentPanels['hcpoa-spouse'] ? '+' : '−'}</span>
              </div>
              <div className={`card-body ${collapsedAgentPanels['hcpoa-spouse'] ? 'd-none' : ''}`}>
                <div className="row">
                  <div className="col-md-6 mb-3">
                    <label className="form-label">Select the person you want to serve:</label>
                    <select
                      className="form-select"
                      value={formData.spouse_hcpoa.hcpoa_initial_agents.person_to_serve}
                      onChange={(e) => updateNestedFormData('spouse_hcpoa.hcpoa_initial_agents.person_to_serve', e.target.value)}
                    >
                      <option value="">Select Agent...</option>
                      {(formData.spouse_hcpoa.hcpoa_initial_agents.person_to_serve === 'client' || !takenHcpoaSpouse.has('client')) && (
                        <option value="client">{formData.personal_info.first_name || 'First Principal'} ({isPOA ? 'First Principal' : 'First Person'})</option>
                      )}
                      {filterAgentParties(agentParties, formData.spouse_hcpoa.hcpoa_initial_agents.person_to_serve, takenHcpoaSpouse).map((party) => (
                        <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6 mb-3">
                    <label className="form-label">If you want to appoint a second person (a Co-Agent) to serve at the same time as the Initial Agent, select them here:</label>
                    <select
                      className="form-select"
                      value={formData.spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve}
                      onChange={(e) => updateNestedFormData('spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve', e.target.value)}
                    >
                      <option value="">None</option>
                      {filterAgentParties(agentParties, formData.spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve, takenHcpoaSpouse).map((party) => (
                        <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {formData.spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve && (
                  <div className="mb-3">
                    <label className="form-label">Can each agent act independently?</label>
                    <div>
                      <div className="form-check form-check-inline">
                        <input
                          type="radio"
                          className="form-check-input"
                          name="spouse_hcpoa_serve_alone"
                          value="Yes"
                          checked={formData.spouse_hcpoa.hcpoa_initial_agents.agents_serve_alone === 'Yes'}
                          onChange={(e) => updateNestedFormData('spouse_hcpoa.hcpoa_initial_agents.agents_serve_alone', e.target.value)}
                        />
                        <label className="form-check-label">Yes - Each can act alone</label>
                      </div>
                      <div className="form-check form-check-inline">
                        <input
                          type="radio"
                          className="form-check-input"
                          name="spouse_hcpoa_serve_alone"
                          value="No"
                          checked={formData.spouse_hcpoa.hcpoa_initial_agents.agents_serve_alone === 'No'}
                          onChange={(e) => updateNestedFormData('spouse_hcpoa.hcpoa_initial_agents.agents_serve_alone', e.target.value)}
                        />
                        <label className="form-check-label">No - Must act together</label>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mb-3">
              <label className="form-label">Will Successor Agent(s) be appointed for {getSecondPersonName()}'s Healthcare Power of Attorney?</label>
              <div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_hcpoa_successors"
                    value="Yes"
                    checked={formData.spouse_hcpoa.has_appointed_successor_agents === 'Yes'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.has_appointed_successor_agents', e.target.value)}
                  />
                  <label className="form-check-label">Yes</label>
                </div>
                <div className="form-check form-check-inline">
                  <input
                    type="radio"
                    className="form-check-input"
                    name="spouse_hcpoa_successors"
                    value="No"
                    checked={formData.spouse_hcpoa.has_appointed_successor_agents === 'No'}
                    onChange={(e) => updateNestedFormData('spouse_hcpoa.has_appointed_successor_agents', e.target.value)}
                  />
                  <label className="form-check-label">No</label>
                </div>
              </div>
            </div>

            {/* Spouse HCPOA Successor Agents Section */}
            {formData.spouse_hcpoa.has_appointed_successor_agents === 'Yes' && (
              <>
                <p className="text-muted mb-2">
                  The successor agents will serve if all of the initial Agents are unable to serve.
                  These successor Agents will serve in the order they are entered.
                </p>
                <p className="mb-3">Select the successor agents for {getSecondPersonName()}'s Healthcare Power of Attorney:</p>

                {(formData.spouse_hcpoa.successor_agents || []).map((agent, index) => (
                  <div key={index} className="card mb-2">
                    <div className="card-header bg-primary text-white d-flex justify-content-between align-items-center">
                      <span>{getOrdinalLabel(index)} Successor Agent(s)</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-white"
                        onClick={() => removeSuccessorAgent('spouse_hcpoa', index)}
                      >
                        ×
                      </button>
                    </div>
                    <div className="card-body">
                      <div className="row">
                        <div className="col-md-6 mb-3">
                          <label className="form-label">Select the person you want to serve:</label>
                          <select
                            className="form-select"
                            value={agent.successor_agent_to_serve || ''}
                            onChange={(e) => updateSuccessorAgent('spouse_hcpoa', index, 'successor_agent_to_serve', e.target.value)}
                          >
                            <option value="">Select Agent...</option>
                            {(agent.successor_agent_to_serve === 'client' || !takenHcpoaSpouse.has('client')) && (
                              <option value="client">{formData.personal_info.first_name || 'Client'} ({isPOA ? 'First Principal' : 'First Person'})</option>
                            )}
                            {filterAgentParties(agentParties, agent.successor_agent_to_serve || '', takenHcpoaSpouse).map((party) => (
                              <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                            ))}
                          </select>
                        </div>
                        <div className="col-md-6 mb-3">
                          <label className="form-label">If you want to appoint a Co-Agent as Successor, select them here:</label>
                          <select
                            className="form-select"
                            value={agent.second_successor_coagent_to_serve || ''}
                            onChange={(e) => updateSuccessorAgent('spouse_hcpoa', index, 'second_successor_coagent_to_serve', e.target.value)}
                          >
                            <option value="">None</option>
                            {filterAgentParties(agentParties, agent.second_successor_coagent_to_serve || '', takenHcpoaSpouse).map((party) => (
                              <option key={party.id} value={getPartyDisplayName(party)}>{getPartyDisplayName(party)}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  className="btn btn-outline-primary mb-3"
                  onClick={() => addSuccessorAgent('spouse_hcpoa')}
                >
                  + Add {getOrdinalLabel((formData.spouse_hcpoa.successor_agents || []).length)} Successor Agent(s)
                </button>
              </>
            )}
          </>
        )}
      </div>
    );
  };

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

  const renderOtherPartiesPage = () => (
    <div className="poa-page">
      <h2>{getStepNumber('agents')}. Other Parties</h2>
      <p className="text-muted">
        If you want to include anyone else in your estate plan (other than yourself or if children are listed in Step 2),
        enter their information here. These may be individuals or entities that serve a specific role or receive a specific gift.
      </p>

      <div className="alert alert-info mb-4">
        <p className="mb-2"><strong>This section is used to identify people or organizations who will:</strong></p>
        <ul className="mb-0">
          <li>Serve as a <strong>Trustee</strong> (manage a trust for beneficiaries)</li>
          <li>Serve as an <strong>Executor</strong> (handle your estate after your passing)</li>
          <li>Act as a <strong>Financial Agent</strong> (make financial decisions under a Power of Attorney)</li>
          <li>Act as a <strong>Healthcare Agent</strong> (make medical decisions if you are unable)</li>
          <li>Receive a <strong>Gift or Inheritance</strong> (beneficiaries not already listed)</li>
          <li>Serve in any other estate planning role not covered earlier</li>
        </ul>
      </div>

      <p>
        For example, you might wish to name your niece as the Executor of your Will and also leave a portion of your estate
        to a charity. In this case, you would list both your niece and the charity in this section as separate entries.
      </p>

      <div className="alert alert-warning mb-4">
        <strong>NOTE:</strong> Do not re-add or duplicate anyone already named in Step 2. You may select these persons for any of the above roles.
      </div>

      <div className="mb-4">
        <label className="form-label">
          <strong>Are there any other family members, friends, or individuals – other than anyone already named in Step 2 – that you'd like to name in your estate plan?</strong>
        </label>
        <div>
          <div className="form-check">
            <input
              type="radio"
              className="form-check-input"
              name="has_other_parties"
              value="Yes"
              checked={hasOtherParties === 'Yes'}
              onChange={() => setHasOtherParties('Yes')}
            />
            <label className="form-check-label">Yes</label>
          </div>
          <div className="form-check">
            <input
              type="radio"
              className="form-check-input"
              name="has_other_parties"
              value="No"
              checked={hasOtherParties === 'No'}
              onChange={(e) => setHasOtherParties(e.target.value)}
            />
            <label className="form-check-label">No</label>
          </div>
        </div>
      </div>

      {hasOtherParties === 'Yes' && (
        <button type="button" className="btn btn-outline-primary mb-4" onClick={addParty}>
          <i className="fas fa-plus me-2"></i> Add Party
        </button>
      )}

      {hasOtherParties === 'Yes' && (formData.people_or_entities_who_will_serve_as_agents?.parties || []).length > 0 && (
        <>
          {(formData.people_or_entities_who_will_serve_as_agents?.parties || []).map((party, index) => (
            <div key={party.id} className="card mb-3">
              <div className="card-header d-flex justify-content-between align-items-center">
                <strong>{getPartyDisplayName(party) || `Agent ${index + 1}`}</strong>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger"
                  onClick={() => removeParty(index)}
                >
                  <i className="fas fa-trash"></i> Remove
                </button>
              </div>
              <div className="card-body">
                <div className="mb-3">
                  <label className="form-label">Type of Party <span className="text-danger">*</span></label>
                  <div>
                    <div className="form-check form-check-inline">
                      <input
                        type="radio"
                        className="form-check-input"
                        name={`party_type_${index}`}
                        value="An individual person"
                        checked={party.type_of_party === 'An individual person'}
                        onChange={(e) => updateParty(index, 'type_of_party', e.target.value)}
                      />
                      <label className="form-check-label">An individual person</label>
                    </div>
                    <div className="form-check form-check-inline">
                      <input
                        type="radio"
                        className="form-check-input"
                        name={`party_type_${index}`}
                        value="An entity"
                        checked={party.type_of_party === 'An entity'}
                        onChange={(e) => updateParty(index, 'type_of_party', e.target.value)}
                      />
                      <label className="form-check-label">An entity (company, trust, etc.)</label>
                    </div>
                  </div>
                </div>

                {party.type_of_party === 'An individual person' && (
                  <>
                    <div className="row mb-3">
                      <div className="col-md-4">
                        <label className="form-label">First Name <span className="text-danger">*</span></label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.first_name}
                          onChange={(e) => updateParty(index, 'first_name', e.target.value)}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Middle Name</label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.middle_name}
                          onChange={(e) => updateParty(index, 'middle_name', e.target.value)}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Last Name <span className="text-danger">*</span></label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.surname}
                          onChange={(e) => updateParty(index, 'surname', e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="row mb-3">
                      <div className="col-md-4">
                        <label className="form-label">Date of Birth <span className="text-danger">*</span></label>
                        <input
                          type="date"
                          className="form-control"
                          value={party.date_of_birth}
                          onChange={(e) => updateParty(index, 'date_of_birth', e.target.value)}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Gender <span className="text-danger">*</span></label>
                        <select
                          className="form-select"
                          value={party.gender}
                          onChange={(e) => updateParty(index, 'gender', e.target.value)}
                        >
                          <option value="">Select...</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Relationship <span className="text-danger">*</span></label>
                        <select
                          className="form-select"
                          value={party.relationship_with_person}
                          onChange={(e) => updateParty(index, 'relationship_with_person', e.target.value)}
                        >
                          <option value="">Select...</option>
                          {RELATIONSHIP_OPTIONS.map((rel) => (
                            <option key={rel} value={rel}>{rel}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {/*
                      REMOVED (per request): the "Will this person be named as a
                      Financial Agent or Healthcare Agent?" (Yes/No) question that
                      set party.is_an_agent. The FPOA/HCPOA dropdowns now list every
                      party + child (see getAgentPartyOptions) instead of gating on
                      is_an_agent === 'Yes'. To restore, re-add the radio group here
                      bound to updateParty(index, 'is_an_agent', ...) and re-apply
                      the filter in getAgentPartyOptions.
                    */}
                    <div className="row mb-3">
                      <div className="col-md-4">
                        <label className="form-label">Last 4 SSN Digits <span className="text-danger">*</span></label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.last_4_ssn_digits}
                          onChange={(e) => updateParty(index, 'last_4_ssn_digits', e.target.value.replace(/\D/g, ''))}
                          maxLength={4}
                        />
                      </div>
                    </div>
                  </>
                )}

                {party.type_of_party === 'An entity' && (
                  <>
                    <div className="row mb-3">
                      <div className="col-md-8">
                        <label className="form-label">Entity Name <span className="text-danger">*</span></label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.entity_name}
                          onChange={(e) => updateParty(index, 'entity_name', e.target.value)}
                          placeholder="e.g., ABC Company, LLC"
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Last 4 EIN Digits</label>
                        <input
                          type="text"
                          className="form-control"
                          value={party.last_4_ein_digits}
                          onChange={(e) => updateParty(index, 'last_4_ein_digits', e.target.value.replace(/\D/g, ''))}
                          maxLength={4}
                        />
                      </div>
                    </div>

                    <div className="row mb-3">
                      <div className="col-md-6">
                        <label className="form-label">Entity Type <span className="text-danger">*</span></label>
                        <select
                          className="form-select"
                          value={party.entity_type}
                          onChange={(e) => updateParty(index, 'entity_type', e.target.value)}
                        >
                          <option value="">Select Entity Type...</option>
                          {ENTITY_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Authorized Signers for Entity */}
                    <div className="mb-3">
                      <label className="form-label">
                        <strong>Signers</strong>
                        <span className="text-muted ms-2">- these must be one or more individuals who are authorized to sign on behalf of the entity.</span>
                      </label>

                      {(party.signers || []).map((signer, signerIndex) => (
                        <div key={signerIndex} className="card card-body bg-light mb-2">
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <strong>
                              {[signer.first_name, signer.middle_name, signer.surname, signer.suffix]
                                .map((s) => (s || '').trim())
                                .filter(Boolean)
                                .join(' ') || 'Signer'}
                            </strong>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={() => removeSigner(index, signerIndex)}
                            >
                              <i className="fas fa-times"></i>
                            </button>
                          </div>
                          <div className="row">
                            <div className="col-md-4 mb-2">
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Name"
                                value={signer.first_name}
                                onChange={(e) => updateSigner(index, signerIndex, 'first_name', e.target.value)}
                              />
                            </div>
                            <div className="col-md-4 mb-2">
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Middle name"
                                value={signer.middle_name}
                                onChange={(e) => updateSigner(index, signerIndex, 'middle_name', e.target.value)}
                              />
                            </div>
                            <div className="col-md-4 mb-2">
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Surname"
                                value={signer.surname}
                                onChange={(e) => updateSigner(index, signerIndex, 'surname', e.target.value)}
                              />
                            </div>
                            <div className="col-md-4 mb-2">
                              <select
                                className="form-select form-select-sm"
                                value={signer.suffix}
                                onChange={(e) => updateSigner(index, signerIndex, 'suffix', e.target.value)}
                              >
                                <option value="">Suffix, if any</option>
                                {SUFFIX_OPTIONS.map((sfx) => (
                                  <option key={sfx} value={sfx}>{sfx}</option>
                                ))}
                              </select>
                            </div>
                            <div className="col-md-8 mb-2">
                              <select
                                className="form-select form-select-sm"
                                value={signer.title}
                                onChange={(e) => updateSigner(index, signerIndex, 'title', e.target.value)}
                              >
                                <option value="">Company Title / Position for Signing</option>
                                {ENTITY_ROLE_OPTIONS.map((role) => (
                                  <option key={role} value={role}>{role}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        onClick={() => addSigner(index)}
                      >
                        <i className="fas fa-plus me-1"></i>
                        Add Signer
                      </button>
                    </div>
                  </>
                )}

                <div className="mb-3">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={party.same_address_as_person_granting_power_of_attorney}
                      onChange={(e) => updateParty(index, 'same_address_as_person_granting_power_of_attorney', e.target.checked)}
                    />
                    <label className="form-check-label">Same address as {getPrincipalFullName()}</label>
                  </div>
                </div>

                {!party.same_address_as_person_granting_power_of_attorney && (
                  <div className="row mb-3">
                    <div className="col-md-6">
                      <label className="form-label">Street Address</label>
                      <input
                        type="text"
                        className="form-control"
                        value={party.street_address}
                        onChange={(e) => updateParty(index, 'street_address', e.target.value)}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">Street Address 2</label>
                      <input
                        type="text"
                        className="form-control"
                        value={party.street_address_2}
                        onChange={(e) => updateParty(index, 'street_address_2', e.target.value)}
                      />
                    </div>
                    <div className="col-md-3 mt-2">
                      <label className="form-label">City</label>
                      <input
                        type="text"
                        className="form-control"
                        value={party.city}
                        onChange={(e) => updateParty(index, 'city', e.target.value)}
                      />
                    </div>
                    <div className="col-md-3 mt-2">
                      <label className="form-label">State</label>
                      <select
                        className="form-select"
                        value={party.state}
                        onChange={(e) => updateParty(index, 'state', e.target.value)}
                      >
                        <option value="">Select State...</option>
                        {US_STATES.map((st) => (
                          <option key={st.abbrev} value={st.value}>{st.value}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-3 mt-2">
                      <label className="form-label">ZIP Code</label>
                      <input
                        type="text"
                        className="form-control"
                        value={party.zip}
                        onChange={(e) => updateParty(index, 'zip', e.target.value)}
                        maxLength={5}
                      />
                    </div>
                    <div className="col-md-3 mt-2">
                      <label className="form-label">
                        {party.state === 'Louisiana' ? 'Parish' : 'County'}
                      </label>
                      {getCountiesForState(party.state || '').length > 0 ? (
                        <select
                          className="form-select"
                          value={party.parish}
                          onChange={(e) => updateParty(index, 'parish', e.target.value)}
                        >
                          <option value="">Select {party.state === 'Louisiana' ? 'Parish' : 'County'}...</option>
                          {getCountiesForState(party.state || '').map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="form-control"
                          value={party.parish}
                          onChange={(e) => updateParty(index, 'parish', e.target.value)}
                          placeholder={party.state ? `Enter county` : 'Select state first'}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );

  // ============================================================================
  // CHILDREN PAGE (Trust, Will, Minor Child plans)
  // ============================================================================
  const renderChildrenPage = () => {
    const isTwoPersonPlan = formType.includes('2Person');
    const fullNameOf = (p?: { first_name?: string; middle_name?: string; surname?: string; suffix?: string }) =>
      [p?.first_name, p?.middle_name, p?.surname, p?.suffix].map(s => (s || '').trim()).filter(Boolean).join(' ');
    const firstPersonName = fullNameOf(formData.personal_info) || 'the first person';
    const secondPersonName = fullNameOf(formData.spouse_info) || 'the second person';
    const childrenQuestion = isTwoPersonPlan
      ? `Does ${firstPersonName} or ${secondPersonName} have any children whatsoever - whether born or legally adopted?`
      : 'Does the person creating this Trust-Based Plan have any children whatsoever – whether born or legally adopted?';

    return (
    <div className="poa-page">
      <h2>{getStepNumber('children')}. Children</h2>
      <p className="text-muted">Enter information for all children here:</p>

      <div className="mb-3">
        <label className="form-label">{childrenQuestion} <span className="text-danger">*</span></label>
        <div className="form-check">
          <input
            className="form-check-input"
            type="radio"
            name="hasChildren"
            id="hasChildrenYes"
            value="yes"
            checked={formData.children_as_agents === true}
            onChange={() => updateNestedFormData('children_as_agents', true)}
          />
          <label className="form-check-label" htmlFor="hasChildrenYes">Yes</label>
        </div>
        <div className="form-check">
          <input
            className="form-check-input"
            type="radio"
            name="hasChildren"
            id="hasChildrenNo"
            value="no"
            checked={formData.children_as_agents === false}
            onChange={() => updateNestedFormData('children_as_agents', false)}
          />
          <label className="form-check-label" htmlFor="hasChildrenNo">No</label>
        </div>
      </div>

      {formData.children_as_agents && (
        <div className="children-roster">
          {(formData.children || []).map((child, index) => {
            const isTwoPerson = formType.includes('2Person');
            const fullName = (p?: { first_name?: string; middle_name?: string; surname?: string; suffix?: string }) =>
              [p?.first_name, p?.middle_name, p?.surname, p?.suffix].map(s => (s || '').trim()).filter(Boolean).join(' ');
            const clientName = fullName(formData.personal_info) || 'Principal';
            const spouseName = fullName(formData.spouse_info) || 'Second Person';
            return (
              <div key={index} className="card mb-3">
                <div className="card-body">
                  <div className="d-flex justify-content-between align-items-center mb-3">
                    <h5 className="mb-0">{fullName(child) || `Child ${index + 1}`}</h5>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-danger"
                      onClick={() => removeChild(index)}
                    >
                      Remove
                    </button>
                  </div>

                  {isTwoPerson && (
                    <div className="mb-3">
                      <label className="form-label">
                        Select whether this is a child of {clientName} only, {spouseName} only, or both spouses together:
                      </label>
                      <select
                        className="form-select"
                        value={child.parentage}
                        onChange={(e) => updateChild(index, 'parentage', e.target.value)}
                      >
                        <option value="Joint">{clientName} and {spouseName} together</option>
                        <option value="Client">{clientName}</option>
                        <option value="Spouse">{spouseName}</option>
                      </select>
                    </div>
                  )}

                  <h5 className="mt-3">Personal Information of the child</h5>
                  <p className="text-muted">Enter the personal information about the child:</p>

                  <div className="row">
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Name</label>
                      <input
                        type="text"
                        className="form-control"
                        value={child.first_name}
                        onChange={(e) => updateChild(index, 'first_name', e.target.value)}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Middle name</label>
                      <input
                        type="text"
                        className="form-control"
                        value={child.middle_name}
                        onChange={(e) => updateChild(index, 'middle_name', e.target.value)}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Surname</label>
                      <input
                        type="text"
                        className="form-control"
                        value={child.surname}
                        onChange={(e) => updateChild(index, 'surname', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="row">
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Suffix, if any</label>
                      <input
                        type="text"
                        className="form-control"
                        value={child.suffix}
                        onChange={(e) => updateChild(index, 'suffix', e.target.value)}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Date of birth</label>
                      <input
                        type="date"
                        className="form-control"
                        value={child.date_of_birth}
                        onChange={(e) => updateChild(index, 'date_of_birth', e.target.value)}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Gender</label>
                      <select
                        className="form-select"
                        value={child.gender}
                        onChange={(e) => updateChild(index, 'gender', e.target.value)}
                      >
                        <option value="">Select...</option>
                        <option value="male">male</option>
                        <option value="female">female</option>
                        <option value="non-binary">non-binary</option>
                      </select>
                    </div>
                  </div>

                  <div className="mb-3">
                    <div className="form-check">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        id={`child-same-address-${index}`}
                        checked={child.same_address_as_parent}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFormData(prev => {
                            const children = [...(prev.children || [])];
                            const src = prev.personal_info;
                            children[index] = {
                              ...children[index],
                              same_address_as_parent: checked,
                              ...(checked ? {
                                street_address: src.street_address,
                                street_address_2: src.street_address_2,
                                city: src.city,
                                state: src.state,
                                zip: src.zip,
                                parish: src.parish,
                              } : {}),
                            };
                            return { ...prev, children };
                          });
                        }}
                      />
                      <label className="form-check-label" htmlFor={`child-same-address-${index}`}>
                        Check here if this child has the same address as {clientName}
                      </label>
                    </div>
                  </div>

                  {!child.same_address_as_parent && (
                    <>
                      <div className="row mb-3">
                        <div className="col-md-6">
                          <label className="form-label">Street Address</label>
                          <input
                            type="text"
                            className="form-control"
                            value={child.street_address}
                            onChange={(e) => updateChild(index, 'street_address', e.target.value)}
                          />
                        </div>
                        <div className="col-md-6">
                          <label className="form-label">Second line of street address, if any (Apt. or Suite No.)</label>
                          <input
                            type="text"
                            className="form-control"
                            value={child.street_address_2}
                            onChange={(e) => updateChild(index, 'street_address_2', e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="row mb-3">
                        <div className="col-md-3">
                          <label className="form-label">City</label>
                          <input
                            type="text"
                            className="form-control"
                            value={child.city}
                            onChange={(e) => updateChild(index, 'city', e.target.value)}
                          />
                        </div>
                        <div className="col-md-3">
                          <label className="form-label">State</label>
                          <select
                            className="form-select"
                            value={child.state}
                            onChange={(e) => updateChild(index, 'state', e.target.value)}
                          >
                            <option value="">Select State...</option>
                            {US_STATES.map((st) => (
                              <option key={st.abbrev} value={st.value}>{st.value}</option>
                            ))}
                          </select>
                        </div>
                        <div className="col-md-3">
                          <label className="form-label">Zip</label>
                          <input
                            type="text"
                            className="form-control"
                            value={child.zip}
                            onChange={(e) => updateChild(index, 'zip', e.target.value)}
                            maxLength={5}
                          />
                        </div>
                        <div className="col-md-3">
                          <label className="form-label">Parish or County</label>
                          {getCountiesForState(child.state).length > 0 ? (
                            <select
                              className="form-select"
                              value={child.parish}
                              onChange={(e) => updateChild(index, 'parish', e.target.value)}
                            >
                              <option value="">Select {child.state === 'Louisiana' ? 'Parish' : 'County'}...</option>
                              {getCountiesForState(child.state).map((p) => (
                                <option key={p} value={p}>{p}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              className="form-control"
                              value={child.parish}
                              onChange={(e) => updateChild(index, 'parish', e.target.value)}
                              placeholder={child.state ? 'Enter county' : 'Select state first'}
                            />
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="row mb-3">
                    <div className="col-md-6">
                      <label className="form-label">Phone Number</label>
                      <input
                        type="tel"
                        className="form-control"
                        value={child.phone_number}
                        onChange={(e) => updateChild(index, 'phone_number', handlePhoneChange(e.target.value))}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">Last 4 digits SSN</label>
                      <input
                        type="text"
                        className="form-control"
                        value={child.last_4_ssn_digits}
                        onChange={(e) => updateChild(index, 'last_4_ssn_digits', e.target.value.replace(/\D/g, ''))}
                        maxLength={4}
                      />
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label">Is this child deceased?</label>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name={`deceased-${index}`}
                        id={`deceased-yes-${index}`}
                        checked={child.deceased === true}
                        onChange={() => updateChild(index, 'deceased', true)}
                      />
                      <label className="form-check-label" htmlFor={`deceased-yes-${index}`}>Yes</label>
                    </div>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name={`deceased-${index}`}
                        id={`deceased-no-${index}`}
                        checked={child.deceased === false}
                        onChange={() => updateChild(index, 'deceased', false)}
                      />
                      <label className="form-check-label" htmlFor={`deceased-no-${index}`}>No</label>
                    </div>
                  </div>

                  <div className="mb-2">
                    <label className="form-label">
                      Should this child be intentionally omitted from your estate plan (receive nothing from your estate)?
                    </label>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name={`disinherit-${index}`}
                        id={`disinherit-yes-${index}`}
                        checked={child.disinherit === true}
                        onChange={() => updateChild(index, 'disinherit', true)}
                      />
                      <label className="form-check-label" htmlFor={`disinherit-yes-${index}`}>Yes</label>
                    </div>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name={`disinherit-${index}`}
                        id={`disinherit-no-${index}`}
                        checked={child.disinherit === false}
                        onChange={() => updateChild(index, 'disinherit', false)}
                      />
                      <label className="form-check-label" htmlFor={`disinherit-no-${index}`}>No</label>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          <button type="button" className="btn btn-outline-primary" onClick={addChild}>
            <i className="fas fa-plus me-2"></i>
            Add Child
          </button>
        </div>
      )}
    </div>
    );
  };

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
  const renderDORPage = () => {
    const dor = formData.dor;
    const hasLegal = dor.have_full_legal_description_for_home;
    return (
      <div className="poa-page">
        <h2>{getStepNumber('dor')}. Donation of Residence</h2>
        <p className="text-muted">
          The process of transferring assets into your trust is commonly referred to as "trust funding." In order for
          your trust to function properly and avoid probate, it must be properly funded with your assets.
        </p>
        <p className="text-muted">
          As part of your GeauxPlans Trust-Based Estate Plan, we will prepare one Act of Donation for a Louisiana
          residence—specifically, Louisiana immovable property (real estate). This deed will include a reserved usufruct
          in favor of the donor(s), meaning you retain the right to use and enjoy the home during your lifetime. This
          approach is designed to preserve the Louisiana homestead exemption and support seamless integration into your
          Revocable Living Trust.
        </p>
        <p className="text-muted">
          <strong>Please note:</strong> This deed is limited to property located in Louisiana. Out-of-state real estate
          is not eligible for this donation deed and may require alternative or supplemental trust funding methods, which
          can be discussed with an attorney or title company.
        </p>

        <h4 className="mt-4 border-bottom pb-2">Act of Donation for Home</h4>

        <div className="mb-3">
          <label className="form-label">In which State is the property located?</label>
          <input type="text" className="form-control" value="Louisiana" readOnly disabled />
        </div>

        <div className="mb-3">
          <label className="form-label">Parish or County <span className="text-danger">*</span></label>
          <input
            type="text"
            className={`form-control ${errors['dor.parish_where_home_is_located'] ? 'is-invalid' : ''}`}
            value={dor.parish_where_home_is_located}
            onChange={(e) => updateFormData('dor', 'parish_where_home_is_located', e.target.value)}
          />
          {errors['dor.parish_where_home_is_located'] && <div className="invalid-feedback">{errors['dor.parish_where_home_is_located']}</div>}
        </div>

        <div className="alert alert-light border">
          <p>
            To complete the Act of Donation, we must include the full legal description of your property. An abbreviated
            version—like the one found on your tax assessor's notice—is not sufficient.
          </p>
          <p className="mb-1">You can typically find the full legal description in documents such as:</p>
          <ul className="mb-2">
            <li>Your original act of sale</li>
            <li>A prior act of donation</li>
            <li>A judgment of possession or other recorded conveyance document</li>
            <li>A previously prepared deed</li>
          </ul>
          <p className="mb-0">
            If you don't currently have the full legal description, select "No". You can still move forward—you can add
            the legal description later as an Exhibit once it becomes available.
          </p>
        </div>

        <div className="mb-3">
          <label className="form-label">Do You Have the Full Legal Description for Your Home? <span className="text-danger">*</span></label>
          <select
            className="form-select"
            value={hasLegal}
            onChange={(e) => updateFormData('dor', 'have_full_legal_description_for_home', e.target.value)}
          >
            <option value="">Select...</option>
            <option value="Yes, I have the complete legal description">Yes, I have the complete legal description</option>
            <option value="No, I do not have a complete legal description">No, I do not have a complete legal description</option>
          </select>
        </div>

        {hasLegal === 'Yes, I have the complete legal description' && (
          <div className="mb-3">
            <label className="form-label">Insert full legal description here: <span className="text-danger">*</span></label>
            <textarea
              className={`form-control ${errors['dor.full_legal_description'] ? 'is-invalid' : ''}`}
              rows={5}
              value={dor.full_legal_description}
              onChange={(e) => updateFormData('dor', 'full_legal_description', e.target.value)}
            />
            {errors['dor.full_legal_description'] && <div className="invalid-feedback">{errors['dor.full_legal_description']}</div>}
          </div>
        )}

        {hasLegal === 'No, I do not have a complete legal description' && (
          <div className="p-3" style={{ backgroundColor: '#FAFAFA' }}>
            <strong>You must complete these steps later:</strong>
            <ul className="mb-0">
              <li>Obtain a copy of your full legal description (from your deed, judgment of possession, or other conveyance document).</li>
              <li>Ensure it is typed or scanned clearly on a separate page labeled <em>Exhibit A</em>.</li>
              <li>This page will be attached to and recorded with your Act of Donation, which references Exhibit A as the source of the legal property description.</li>
            </ul>
          </div>
        )}
      </div>
    );
  };

  // ============================================================================
  // EXECUTORS PAGE (Will &amp; Trust plans)
  // ============================================================================
  const renderExecutorsPage = () => {
    const wi = formData.will_info;
    const isTrust = formType.includes('trustBased');
    const isTwoPerson = formType.includes('2Person');

    const clientName = getPrincipalFullName();
    const spouseName = [formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname]
      .filter(Boolean).join(' ') || 'Second Person';

    const renderExecutorSection = (principal: ExecutorPrincipal) => {
      const isSpouse = principal === 'spouse';
      const f = execFields(principal);
      const name = isSpouse ? spouseName : clientName;
      const otherName = isSpouse ? clientName : spouseName;
      const options = getExecutorOptions(principal);
      const initialExecs = (wi[f.initial] as Array<{ initial_executor: string; co_executor: string }>) || [];
      const successorExecs = (wi[f.successor] as Array<{ successor_agent_to_serve: string; second_successor_coagent_to_serve: string }>) || [];
      const hasSuccessorField = isSpouse ? 'spouse_has_successor_executors' : 'has_successor_executors';
      const hasSuccessor = wi[hasSuccessorField] as string;
      const shortcutField = isSpouse ? 'name_first_principal_as_executor' : 'name_second_principal_as_executor';
      const shortcut = wi[shortcutField] as string;
      const errorKey = isSpouse ? 'will_info.spouse_initial_executors' : 'will_info.initial_executors';

      // A person may hold only one executor slot. Exclude names already chosen
      // in any other initial/co/successor slot from the other dropdowns, while
      // keeping a select's own current value selectable so it still displays.
      const takenExecutorNames = (): Set<string> => {
        const taken = new Set<string>();
        initialExecs.forEach((e) => {
          if (e.initial_executor) taken.add(e.initial_executor);
          if (e.co_executor) taken.add(e.co_executor);
        });
        successorExecs.forEach((e) => {
          if (e.successor_agent_to_serve) taken.add(e.successor_agent_to_serve);
          if (e.second_successor_coagent_to_serve) taken.add(e.second_successor_coagent_to_serve);
        });
        return taken;
      };
      const execOptions = (current: string): string[] => {
        const taken = takenExecutorNames();
        return options.filter((n) => n === current || !taken.has(n));
      };

      const setShortcutYes = () => {
        updateNestedFormData(`will_info.${shortcutField}`, 'Yes');
        setFormData(prev => ({
          ...prev,
          will_info: syncExecutorSingles(
            { ...prev.will_info, [f.initial]: [{ initial_executor: otherName, co_executor: '' }] },
            principal,
          ),
        }));
      };
      const setShortcutNo = () => {
        updateNestedFormData(`will_info.${shortcutField}`, 'No');
        setFormData(prev => {
          const rows = (prev.will_info[f.initial] as Array<{ initial_executor: string; co_executor: string }>) || [];
          const cleared = rows.map((r) => r.initial_executor === otherName ? { ...r, initial_executor: '' } : r);
          return { ...prev, will_info: syncExecutorSingles({ ...prev.will_info, [f.initial]: cleared }, principal) };
        });
      };

      return (
        <React.Fragment key={principal}>
          {/* ---- Initial Executors ---- */}
          <h4 className="mt-4 border-bottom pb-2">Executors in {name}'s Will</h4>
          <p className="text-muted">
            The Executor(s) are the person or people {name} wants to manage the distribution of {name}'s estate after
            having passed.
          </p>
          <p className="text-muted">
            {name} may select Co-Executors (more than one person) to serve at the same time. Decisions of Co-Executors
            would be made jointly by mutual consent.
          </p>
          <p className="text-muted">
            This {isTrust ? 'Pourover Will' : 'Will'} provides for Independent Administration, which means {name}'s
            Executors will have the ability to act without pre-approval or permission of a Court.
          </p>
          <p className="text-muted">
            The initial Executor will serve first; you may select one initial Executor to serve alone, or two initial
            Co-Executors to serve at the same time.
          </p>
          {isTrust && (
            <p className="text-muted">
              Please understand that a probate will not be required and you will not need the Pourover Will or to appoint
              an Executor if your Revocable Trust is properly funded, so these appointments are simply a safety measure.
            </p>
          )}

          {/* ---- Sole-executor shortcut (2-person only) ---- */}
          {isTwoPerson && (
            <div className="mb-3">
              <label className="form-label">Does {name} want to name {otherName} as their sole executor, if {otherName} survives them?</label>
              <div>
                <div className="form-check form-check-inline">
                  <input className="form-check-input" type="radio" name={`soleExec_${principal}`} checked={shortcut === 'Yes'} onChange={setShortcutYes} />
                  <label className="form-check-label">Yes</label>
                </div>
                <div className="form-check form-check-inline">
                  <input className="form-check-input" type="radio" name={`soleExec_${principal}`} checked={shortcut === 'No'} onChange={setShortcutNo} />
                  <label className="form-check-label">No</label>
                </div>
              </div>
            </div>
          )}

          {(!isTwoPerson || shortcut === 'No') && (
            <>
              <label className="form-label fw-bold">Executors for {name}'s Will:</label>
              <div className="card mb-3">
                <div
                  className="card-header bg-primary text-white d-flex justify-content-between align-items-center"
                  style={{ cursor: 'pointer' }}
                  onClick={() => toggleAgentPanel(`exec-${principal}`)}
                >
                  <span>Select Executors Below</span>
                  <span>{collapsedAgentPanels[`exec-${principal}`] ? '+' : '−'}</span>
                </div>
                <div className={`card-body ${collapsedAgentPanels[`exec-${principal}`] ? 'd-none' : ''}`}>
                  {initialExecs.map((ex, index) => (
                    <div key={index} className="border rounded p-3 mb-3">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <span className="fw-bold">{getOrdinalLabel(index)} Initial Executor</span>
                        <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => removeInitialExecutor(index, principal)}>×</button>
                      </div>
                      <div className="row">
                        <div className="col-md-6 mb-3">
                          <label className="form-label">Select the person you want to serve as Initial Executor:</label>
                          <select className="form-select" value={ex.initial_executor} onChange={(e) => updateInitialExecutor(index, 'initial_executor', e.target.value, principal)}>
                            <option value="">Select Executor...</option>
                            {execOptions(ex.initial_executor).map((n) => (<option key={n} value={n}>{n}</option>))}
                          </select>
                        </div>
                        <div className="col-md-6 mb-3">
                          <label className="form-label">If you want to appoint a second person to serve at the same time as the Initial Agent, select them here:</label>
                          <select className="form-select" value={ex.co_executor} onChange={(e) => updateInitialExecutor(index, 'co_executor', e.target.value, principal)}>
                            <option value="">None</option>
                            {execOptions(ex.co_executor).map((n) => (<option key={n} value={n}>{n}</option>))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                  <button type="button" className="btn btn-outline-primary mb-2" onClick={() => addInitialExecutor(principal)}>+ Add Initial Executor</button>
                  {errors[errorKey] && <div className="text-danger small mb-2">{errors[errorKey]}</div>}

                  {/* ---- Successor Executors (inside the same accordion) ---- */}
                  <hr className="my-3" />
                  <p className="text-muted">
                    The successor Executors will serve if all of the initial Executors are unable to serve. These successor
                    Executors will serve in the order they are entered. Successor Executors are not required, but are usually
                    recommended.
                  </p>
                  <label className="form-label">Do you want to appoint successor Executors for {name}'s Will?</label>
                  <div className="mb-3">
                    <div className="form-check form-check-inline">
                      <input className="form-check-input" type="radio" name={`hasSuccessorExecutors_${principal}`} checked={hasSuccessor === 'Yes'} onChange={() => updateFormData('will_info', hasSuccessorField, 'Yes')} />
                      <label className="form-check-label">Yes</label>
                    </div>
                    <div className="form-check form-check-inline">
                      <input className="form-check-input" type="radio" name={`hasSuccessorExecutors_${principal}`} checked={hasSuccessor === 'No'} onChange={() => updateFormData('will_info', hasSuccessorField, 'No')} />
                      <label className="form-check-label">No</label>
                    </div>
                  </div>

                  {hasSuccessor === 'Yes' && (
                    <div>
                      {successorExecs.map((ex, index) => (
                        <div key={index} className="border rounded p-3 mb-3">
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="fw-bold">{getOrdinalLabel(index)} Successor Executor</span>
                            <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => removeSuccessorExecutor(index, principal)}>×</button>
                          </div>
                          <div className="row">
                            <div className="col-md-6 mb-3">
                              <label className="form-label">Select the person you want to serve:</label>
                              <select className="form-select" value={ex.successor_agent_to_serve} onChange={(e) => updateSuccessorExecutor(index, 'successor_agent_to_serve', e.target.value, principal)}>
                                <option value="">Select Executor...</option>
                                {execOptions(ex.successor_agent_to_serve).map((n) => (<option key={n} value={n}>{n}</option>))}
                              </select>
                            </div>
                            <div className="col-md-6 mb-3">
                              <label className="form-label">If you want to appoint a second person to serve as Successor Executor, select them here:</label>
                              <select className="form-select" value={ex.second_successor_coagent_to_serve} onChange={(e) => updateSuccessorExecutor(index, 'second_successor_coagent_to_serve', e.target.value, principal)}>
                                <option value="">None</option>
                                {execOptions(ex.second_successor_coagent_to_serve).map((n) => (<option key={n} value={n}>{n}</option>))}
                              </select>
                            </div>
                          </div>
                        </div>
                      ))}
                      <button type="button" className="btn btn-outline-primary" onClick={() => addSuccessorExecutor(principal)}>+ Add Successor Executor</button>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </React.Fragment>
      );
    };

    return (
      <div className="poa-page">
        {isTrust ? (
          <>
            <h2>{getStepNumber('executors')}. Pourover Last Will and Testament</h2>
            <p className="text-muted">
              A Pourover Last Will and Testament is an ancillary document that accompanies a trust-based estate plan.
              Its primary function is to serve as a legal "catch-all," ensuring that any probate assets not transferred
              to your trust during your lifetime are "poured over" into your trust at death, through the probate process.
            </p>
            <p className="text-muted">
              Assets governed by beneficiary designation—such as life insurance policies, retirement accounts, and
              annuities—are considered non-probate assets. These do not pass through your Will, and instead go directly
              to the named beneficiaries. The Pourover Will only applies to probate assets, meaning assets that are not
              titled in the name of your trust and not governed by a beneficiary designation at the time of your death.
            </p>
            <p className="text-muted">
              Think of it like a decanter: properly funded trusts handle the distribution of most of your estate, but
              if anything is left out, the Pourover Will acts as a legal mechanism to transfer those remaining assets
              into the trust through probate.
            </p>
            <p className="text-muted">
              A well-funded trust typically avoids the need for a Pourover Will entirely. However, we include it as a
              precautionary measure—a legal backstop to keep your trust at the center of your estate plan.
            </p>
            <p className="text-muted">
              The only decision you need to make for your Pourover Will is the selection of your Independent Executor.
              This is the person responsible for opening a Louisiana succession, if necessary, to transfer omitted assets
              into your Revocable Living Trust.
            </p>
          </>
        ) : (
          <>
            <h2>{getStepNumber('executors')}. Executors</h2>
            <p className="text-muted">
              Your Executor is responsible for administering your estate—opening a Louisiana succession if necessary,
              paying debts and taxes, and distributing your assets according to your Will.
            </p>
          </>
        )}

        {renderExecutorSection('client')}
        {isTwoPerson && renderExecutorSection('spouse')}
      </div>
    );
  };

  // ============================================================================
  // GUARDIANS PAGE (Will & Minor Child plans)
  // ============================================================================
  const renderGuardiansPage = () => {
    const guardianOptions = getBeneficiaryOptions();
    return (
      <div className="poa-page">
        <h2>{getStepNumber('guardians')}. Tutor and Under-Tutor (Legal Guardian for Minor Children)</h2>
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

        <h4 className="mt-4 border-bottom pb-2">Tutor and Under-Tutor</h4>

        <div className="mb-3">
          <label className="form-label">Select the tutor for Your Minor Children</label>
          <select
            className="form-select"
            value={formData.will_info?.primary_guardian || ''}
            onChange={(e) => updateFormData('will_info', 'primary_guardian', e.target.value)}
          >
            <option value="">Select Tutor...</option>
            {availableOptions(guardianOptions, [formData.will_info?.backup_guardian || ''], formData.will_info?.primary_guardian || '').map((n) => (<option key={n} value={n}>{n}</option>))}
          </select>
          <small className="text-muted">
            This is your first-choice guardian to care for your minor children if you pass away while they are under
            age 18.
          </small>
        </div>

        <div className="mb-3">
          <label className="form-label">Select the Under-Tutor for Your Minor Children</label>
          <select
            className="form-select"
            value={formData.will_info?.backup_guardian || ''}
            onChange={(e) => updateFormData('will_info', 'backup_guardian', e.target.value)}
          >
            <option value="">Select Under-Tutor...</option>
            {availableOptions(guardianOptions, [formData.will_info?.primary_guardian || ''], formData.will_info?.backup_guardian || '').map((n) => (<option key={n} value={n}>{n}</option>))}
          </select>
          <small className="text-muted">This person must approve certain actions taken by the Tutor.</small>
        </div>
      </div>
    );
  };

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

  // Calculate warning formulas based on form data
  const getWarnings = (): { type: 'warning' | 'info'; message: string }[] => {
    const warnings: { type: 'warning' | 'info'; message: string }[] = [];
    const isTwoPerson = formType.includes('2Person');
    const parties = formData.people_or_entities_who_will_serve_as_agents?.parties || [];

    // AddressWarningTF - Check if address is incomplete
    const client = formData.personal_info;
    if (!client.street_address || !client.city || !client.state || !client.zip) {
      warnings.push({
        type: 'warning',
        message: 'Your address information appears incomplete. Please review the Personal Information page.',
      });
    }

    // Spouse address warning for 2-person forms
    if (isTwoPerson) {
      const spouse = formData.spouse_info;
      if (spouse && !spouse.same_address_as_primary && (!spouse.street_address || !spouse.city || !spouse.state || !spouse.zip)) {
        warnings.push({
          type: 'warning',
          message: "Second person's address information appears incomplete. Please review the Personal Information page.",
        });
      }
    }

    // No agents warning
    if (parties.length === 0) {
      warnings.push({
        type: 'warning',
        message: 'You have not added any agents. At least one agent is required for your documents.',
      });
    }

    // FPOA agent selection warning
    if (!formData.fpoa?.fpoa_initial_agents?.person_to_serve) {
      warnings.push({
        type: 'warning',
        message: 'No initial Financial POA agent selected. Please review the FPOA page.',
      });
    }

    // HCPOA agent selection warning
    if (!formData.hcpoa?.hcpoa_initial_agents?.person_to_serve) {
      warnings.push({
        type: 'warning',
        message: 'No initial Healthcare POA agent selected. Please review the HCPOA page.',
      });
    }

    // Successor agents info
    const hasSuccessorFPOA = formData.fpoa?.successor_agents?.length > 0;
    const hasSuccessorHCPOA = formData.hcpoa?.successor_agents?.length > 0;
    if (!hasSuccessorFPOA && !hasSuccessorHCPOA) {
      warnings.push({
        type: 'info',
        message: 'Consider naming successor agents in case your primary agents are unable to serve.',
      });
    }

    return warnings;
  };

  const renderReviewPage = () => {
    const warnings = getWarnings();
    const hasErrors = warnings.some(w => w.type === 'warning');
    const isTwoPerson = formType.includes('2Person');
    const isTrustPlan = formType.includes('trustBased');
    const isWillPlan = formType.includes('willBased') || formType.includes('minorChild');
    const agents = formData.people_or_entities_who_will_serve_as_agents?.parties || [];

    // Helper to get life support choice label
    const getLifeSupportLabel = (option: string) => {
      switch (option) {
        case 'ALL': return 'Use all life-sustaining measures';
        case 'NONE': return 'Withhold all life-sustaining measures';
        case 'CHOOSE': return 'Selectively withhold specific measures';
        default: return 'Not selected';
      }
    };

    // Helper to get HCD choices. Only Nutrition and Hydration are still asked;
    // any other codes (e.g. legacy 'Vent'/'CPR' from older saved records) are
    // filtered out so removed options never surface in the review.
    const getHCDChoices = (choices: string[]) => {
      const labels: Record<string, string> = {
        'Nutr': 'Nutrition/Feeding Tube',
        'Hydr': 'Hydration',
      };
      return choices.filter(c => c in labels).map(c => labels[c]).join(', ') || 'None selected';
    };

    return (
      <div className="poa-page">
        <h2>{getStepNumber('review')}. Review</h2>
        <p className="text-muted mb-2">
          You have completed all sections of the form. Please review your information and click "Submit Form" when ready.
        </p>
        <p className="text-muted mb-4">
          After submission, your documents will be generated and available for download.
        </p>

        {/* Warnings Section */}
        {warnings.length > 0 && (
          <div className="mb-4">
            <h5>
              <i className="fas fa-exclamation-triangle me-2 text-warning"></i>
              Notices
            </h5>
            {warnings.map((warning, index) => (
              <div
                key={index}
                className={`alert ${warning.type === 'warning' ? 'alert-warning' : 'alert-info'} d-flex align-items-center`}
              >
                <i className={`fas ${warning.type === 'warning' ? 'fa-exclamation-circle' : 'fa-info-circle'} me-2`}></i>
                {warning.message}
              </div>
            ))}
          </div>
        )}

        {/* ===== SECTION 1: PERSONAL INFORMATION ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Personal Information</h4>
        <div className="row">
          {/* Principal Info */}
          <div className="col-md-6 mb-3">
            <div className="card h-100">
              <div className="card-header bg-primary text-white">
                <strong>{getPrincipalFullName()}</strong>
                <button
                  type="button"
                  className="btn btn-link btn-sm float-end p-0 text-white"
                  onClick={() => setCurrentPage(pages.indexOf('personal_info'))}
                >
                  Edit
                </button>
              </div>
              <div className="card-body">
                <p className="mb-1"><strong>Name:</strong> {getPrincipalFullName()}</p>
                <p className="mb-1"><strong>Date of Birth:</strong> {formData.personal_info.date_of_birth || 'Not provided'}</p>
                <p className="mb-1"><strong>Gender:</strong> {formData.personal_info.gender || 'Not provided'}</p>
                <p className="mb-1"><strong>Phone:</strong> {formData.personal_info.phone_number || 'Not provided'}</p>
                <p className="mb-1"><strong>Address:</strong> {formData.personal_info.street_address || 'Not provided'}</p>
                <p className="mb-1"><strong>City/State/Zip:</strong> {formData.personal_info.city}, {formData.personal_info.state} {formData.personal_info.zip}</p>
                <p className="mb-0"><strong>Parish/County:</strong> {formData.personal_info.parish || 'Not provided'}</p>
              </div>
            </div>
          </div>

          {/* Second Principal / Spouse Info (if 2-person) */}
          {isTwoPerson && (
            <div className="col-md-6 mb-3">
              <div className="card h-100">
                <div className="card-header bg-primary text-white">
                  <strong>{formType.includes('powerOfAttorney') ? 'Second Principal' : 'Second Person'}</strong>
                  <button
                    type="button"
                    className="btn btn-link btn-sm float-end p-0 text-white"
                    onClick={() => setCurrentPage(pages.indexOf('spouse_info'))}
                  >
                    Edit
                  </button>
                </div>
                <div className="card-body">
                  <p className="mb-1"><strong>Name:</strong> {formData.spouse_info?.first_name} {formData.spouse_info?.middle_name} {formData.spouse_info?.surname} {formData.spouse_info?.suffix}</p>
                  <p className="mb-1"><strong>Date of Birth:</strong> {formData.spouse_info?.date_of_birth || 'Not provided'}</p>
                  <p className="mb-1"><strong>Gender:</strong> {formData.spouse_info?.gender || 'Not provided'}</p>
                  <p className="mb-1"><strong>Phone:</strong> {formData.spouse_info?.phone_number || 'Not provided'}</p>
                  <p className="mb-0"><strong>Same Address:</strong> {formData.spouse_info?.same_address_as_primary ? 'Yes' : 'No'}</p>
                  {!formData.spouse_info?.same_address_as_primary && (
                    <>
                      <p className="mb-1 mt-2"><strong>Address:</strong> {formData.spouse_info?.street_address}</p>
                      <p className="mb-0"><strong>City/State/Zip:</strong> {formData.spouse_info?.city}, {formData.spouse_info?.state} {formData.spouse_info?.zip}</p>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ===== SECTION 2: CHILDREN ===== */}
        {pages.includes('children') && (
          <>
            <h4 className="mt-4 mb-3 border-bottom pb-2">Children</h4>
            <div className="row">
              <div className="col-12 mb-3">
                <div className="card">
                  <div className="card-header">
                    <strong>Children Information</strong>
                    <button
                      type="button"
                      className="btn btn-link btn-sm float-end p-0"
                      onClick={() => setCurrentPage(pages.indexOf('children'))}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="card-body">
                    <p className="mb-2"><strong>Has Children:</strong> {formData.children_as_agents ? 'Yes' : 'No'}</p>
                    {formData.children_as_agents && (formData.children || []).length > 0 && (
                      <ul className="mb-0">
                        {(formData.children || []).map((child, idx) => (
                          <li key={idx}>
                            {child.first_name} {child.surname}
                            {formType.includes('2Person') && child.parentage && ` - ${child.parentage === 'Joint' ? 'Both persons' : child.parentage === 'Client' ? "First person's child" : "Second person's child"}`}
                            {child.date_of_birth && ` (DOB: ${child.date_of_birth})`}
                            {child.deceased && ' - deceased'}
                            {child.disinherit && ' - omitted from estate'}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ===== SECTION 3: AGENTS ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Agents & Fiduciaries</h4>
        <div className="row">
          <div className="col-12 mb-3">
            <div className="card">
              <div className="card-header">
                <strong>All Designated Agents ({agents.length})</strong>
                <button
                  type="button"
                  className="btn btn-link btn-sm float-end p-0"
                  onClick={() => setCurrentPage(pages.indexOf('agents'))}
                >
                  Edit
                </button>
              </div>
              <div className="card-body">
                {agents.length === 0 ? (
                  <p className="text-muted mb-0">No agents added yet.</p>
                ) : (
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Type</th>
                          <th>Relationship</th>
                          <th>Location</th>
                        </tr>
                      </thead>
                      <tbody>
                        {agents.map((agent, idx) => (
                          <tr key={idx}>
                            <td>{agent.type_of_party === 'An entity' ? agent.entity_name : `${agent.first_name} ${agent.surname}`}</td>
                            <td>{agent.type_of_party || 'Individual'}</td>
                            <td>{agent.relationship_with_person || '-'}</td>
                            <td>{agent.city ? `${agent.city}, ${agent.state}` : '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ===== SECTION 4: TRUST DETAILS (Trust Plans Only) ===== */}
        {isTrustPlan && (
          <>
            <h4 className="mt-4 mb-3 border-bottom pb-2">Revocable Living Trust</h4>
            <div className="row">
              <div className="col-md-6 mb-3">
                <div className="card h-100">
                  <div className="card-header">
                    <strong>Trustees & Distribution</strong>
                    <button
                      type="button"
                      className="btn btn-link btn-sm float-end p-0"
                      onClick={() => setCurrentPage(pages.indexOf('rlt'))}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="card-body">
                    <p className="mb-1"><strong>Successor Trustees:</strong>{' '}
                      {(formData.trust_info?.trustees || [])
                        .map(t => [t.trustee_to_serve, t.second_trustee_person_to_serve].filter(Boolean).join(' & '))
                        .filter(Boolean).join('; ') || 'None named'}</p>
                    {isTwoPerson && (
                      <p className="mb-1"><strong>Marital Trust:</strong> {formData.trust_info?.marital_trust_type || 'Not selected'}</p>
                    )}
                    <p className="mb-1"><strong>Distributions Equal:</strong> {formData.trust_info?.distributions_equal ? 'Yes' : 'No'}</p>
                    <p className="mb-1"><strong>Residuary Beneficiaries:</strong>{' '}
                      {(formData.trust_info?.residuary_distribution || [])
                        .map(d => `${d.recipient || '(unnamed)'}${formData.trust_info?.distributions_equal ? '' : ` (${d.share_percent || 0}%)`}${d.how_receive === 'In Trust' ? ` in trust to age ${d.trust_until_age || '?'}` : ''}`)
                        .join('; ') || 'None named'}</p>
                    {formData.trust_info?.has_specific_bequests && (
                      <p className="mb-0"><strong>Specific Bequests:</strong> {(formData.trust_info?.specific_bequests || []).length} listed</p>
                    )}
                  </div>
                </div>
              </div>
              <div className="col-md-6 mb-3">
                <div className="card h-100">
                  <div className="card-header">
                    <strong>Tutor & Donation of Residence</strong>
                    <button
                      type="button"
                      className="btn btn-link btn-sm float-end p-0"
                      onClick={() => setCurrentPage(pages.indexOf('dor'))}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="card-body">
                    <p className="mb-1"><strong>Appoint Tutor:</strong> {formData.trust_info?.appoint_tutor ? 'Yes' : 'No'}</p>
                    {formData.trust_info?.appoint_tutor && (
                      <>
                        <p className="mb-1"><strong>Tutor:</strong> {formData.trust_info?.tutor || 'Not selected'}</p>
                        <p className="mb-1"><strong>Under-Tutor:</strong> {formData.trust_info?.under_tutor || 'Not selected'}</p>
                      </>
                    )}
                    <p className="mb-1"><strong>Parish of Residence:</strong> {formData.dor?.parish_where_home_is_located || 'Not provided'}</p>
                    <p className="mb-0"><strong>Legal Description:</strong> {formData.dor?.have_full_legal_description_for_home || 'Not provided'}</p>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ===== EXECUTORS (Will & Trust plans — trust plans have a pourover will) ===== */}
        {pages.includes('executors') && (
          <>
            <h4 className="mt-4 mb-3 border-bottom pb-2">Executors</h4>
            <div className="row">
              <div className={isTwoPerson ? 'col-md-6 mb-3' : 'col-12 mb-3'}>
                <div className="card h-100">
                  <div className="card-header">
                    <strong>Executors in {getPrincipalFullName()}'s Will</strong>
                    <button
                      type="button"
                      className="btn btn-link btn-sm float-end p-0"
                      onClick={() => setCurrentPage(pages.indexOf('executors'))}
                    >
                      Edit
                    </button>
                  </div>
                  <div className="card-body">
                    {(() => {
                      const wi = formData.will_info;
                      const inits = (wi?.initial_executors || []).filter((e) => e.initial_executor);
                      const succs = (wi?.successor_executors || []).filter((e) => e.successor_agent_to_serve);
                      const lines: Array<{ label: string; value: string }> = [];
                      if (inits.length) {
                        inits.forEach((e, i) => lines.push({
                          label: `Initial Executor${inits.length > 1 ? ` ${i + 1}` : ''}`,
                          value: e.co_executor ? `${e.initial_executor} (with ${e.co_executor})` : e.initial_executor,
                        }));
                      } else {
                        lines.push({ label: 'Initial Executor', value: 'Not selected' });
                      }
                      succs.forEach((e, i) => lines.push({
                        label: `Successor Executor${succs.length > 1 ? ` ${i + 1}` : ''}`,
                        value: e.second_successor_coagent_to_serve
                          ? `${e.successor_agent_to_serve} (with ${e.second_successor_coagent_to_serve})`
                          : e.successor_agent_to_serve,
                      }));
                      return lines.map((ln, i) => (
                        <p key={i} className={i === lines.length - 1 ? 'mb-0' : 'mb-1'}>
                          <strong>{ln.label}:</strong> {ln.value}
                        </p>
                      ));
                    })()}
                  </div>
                </div>
              </div>
              {isTwoPerson && (
                <div className="col-md-6 mb-3">
                  <div className="card h-100">
                    <div className="card-header">
                      <strong>Executors in {[formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname].filter(Boolean).join(' ') || 'Second Person'}'s Will</strong>
                      <button
                        type="button"
                        className="btn btn-link btn-sm float-end p-0"
                        onClick={() => setCurrentPage(pages.indexOf('executors'))}
                      >
                        Edit
                      </button>
                    </div>
                    <div className="card-body">
                      {(() => {
                        const wi = formData.will_info;
                        const inits = (wi?.spouse_initial_executors || []).filter((e) => e.initial_executor);
                        const succs = (wi?.spouse_successor_executors || []).filter((e) => e.successor_agent_to_serve);
                        const lines: Array<{ label: string; value: string }> = [];
                        if (inits.length) {
                          inits.forEach((e, i) => lines.push({
                            label: `Initial Executor${inits.length > 1 ? ` ${i + 1}` : ''}`,
                            value: e.co_executor ? `${e.initial_executor} (with ${e.co_executor})` : e.initial_executor,
                          }));
                        } else {
                          lines.push({ label: 'Initial Executor', value: 'Not selected' });
                        }
                        succs.forEach((e, i) => lines.push({
                          label: `Successor Executor${succs.length > 1 ? ` ${i + 1}` : ''}`,
                          value: e.second_successor_coagent_to_serve
                            ? `${e.successor_agent_to_serve} (with ${e.second_successor_coagent_to_serve})`
                            : e.successor_agent_to_serve,
                        }));
                        return lines.map((ln, i) => (
                          <p key={i} className={i === lines.length - 1 ? 'mb-0' : 'mb-1'}>
                            <strong>{ln.label}:</strong> {ln.value}
                          </p>
                        ));
                      })()}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* ===== SECTION 5: WILL DETAILS (Will Plans Only) ===== */}
        {isWillPlan && (
          <>
            <h4 className="mt-4 mb-3 border-bottom pb-2">Will Details</h4>
            <div className="row">
              <div className="col-md-6 mb-3">
                <div className="card h-100">
                  <div className="card-header">
                    <strong>Guardians (for minor children)</strong>
                    {pages.includes('guardians') && (
                      <button
                        type="button"
                        className="btn btn-link btn-sm float-end p-0"
                        onClick={() => setCurrentPage(pages.indexOf('guardians'))}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  <div className="card-body">
                    <p className="mb-1"><strong>Primary Guardian:</strong> {formData.will_info?.primary_guardian || 'Not selected'}</p>
                    <p className="mb-0"><strong>Backup Guardian:</strong> {formData.will_info?.backup_guardian || 'Not selected'}</p>
                  </div>
                </div>
              </div>
              <div className="col-12 mb-3">
                <div className="card">
                  <div className="card-header">
                    <strong>Distribution</strong>
                  </div>
                  <div className="card-body">
                    <p className="mb-1"><strong>Residuary Distribution:</strong>{' '}
                      {(formData.will_info?.residuary_distribution || []).length > 0
                        ? (formData.will_info?.distributions_equal
                            ? `Equally among ${(formData.will_info?.residuary_distribution || []).map((d) => d.recipient).filter(Boolean).join(', ')}`
                            : (formData.will_info?.residuary_distribution || []).map((d) => `${d.recipient || '—'} (${d.share_percent || '0'}%)`).join(', '))
                        : 'Not specified'}
                    </p>
                    {formData.will_info?.has_specific_bequests && (formData.will_info?.specific_bequests || []).length > 0 && (
                      <p className="mb-1"><strong>Specific Bequests:</strong> {(formData.will_info?.specific_bequests || []).map((b) => `${b.description || '—'} → ${b.recipient || '—'}`).join('; ')}</p>
                    )}
                    <p className="mb-1"><strong>Distribution Age:</strong> {formData.will_info?.distribution_age || '25'} years old</p>
                    <p className="mb-1"><strong>Children's Trustee:</strong> {formData.will_info?.children_trustee || 'Not selected'}</p>
                    <p className="mb-0"><strong>Allow Education Distributions:</strong> {formData.will_info?.allow_education_distributions ? 'Yes' : 'No'}</p>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ===== SECTION 6: FPOA DETAILS ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Financial Power of Attorney (FPOA)</h4>
        <div className="row">
          <div className="col-md-6 mb-3">
            <div className="card h-100">
              <div className="card-header">
                <strong>{getPrincipalFullName()}'s FPOA</strong>
                <button
                  type="button"
                  className="btn btn-link btn-sm float-end p-0"
                  onClick={() => setCurrentPage(pages.indexOf('fpoa'))}
                >
                  Edit
                </button>
              </div>
              <div className="card-body">
                <p className="mb-1"><strong>Primary Agent:</strong> {formData.fpoa?.fpoa_initial_agents?.person_to_serve || 'Not selected'}</p>
                {formData.fpoa?.fpoa_initial_agents?.second_coagent_person_to_serve && (
                  <p className="mb-1"><strong>Co-Agent:</strong> {formData.fpoa.fpoa_initial_agents.second_coagent_person_to_serve}</p>
                )}
                <p className="mb-0"><strong>Agents Act Independently:</strong> {formData.fpoa?.fpoa_initial_agents?.agents_serve_alone === 'Yes' ? 'Yes' : 'No (must act together)'}</p>
              </div>
            </div>
          </div>
          {isTwoPerson && (
            <div className="col-md-6 mb-3">
              <div className="card h-100">
                <div className="card-header">
                  <strong>{[formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname].filter(Boolean).join(' ') || 'Second Person'}'s FPOA</strong>
                </div>
                <div className="card-body">
                  <p className="mb-1"><strong>Primary Agent:</strong> {formData.spouse_fpoa?.fpoa_initial_agents?.person_to_serve || 'Not selected'}</p>
                  {formData.spouse_fpoa?.fpoa_initial_agents?.second_coagent_person_to_serve && (
                    <p className="mb-1"><strong>Co-Agent:</strong> {formData.spouse_fpoa.fpoa_initial_agents.second_coagent_person_to_serve}</p>
                  )}
                  <p className="mb-0"><strong>Agents Act Independently:</strong> {formData.spouse_fpoa?.fpoa_initial_agents?.agents_serve_alone === 'Yes' ? 'Yes' : 'No'}</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ===== SECTION 7: HCPOA DETAILS ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Healthcare Power of Attorney (HCPOA)</h4>
        <div className="row">
          <div className="col-md-6 mb-3">
            <div className="card h-100">
              <div className="card-header">
                <strong>{getPrincipalFullName()}'s HCPOA</strong>
                <button
                  type="button"
                  className="btn btn-link btn-sm float-end p-0"
                  onClick={() => setCurrentPage(pages.indexOf('hcpoa'))}
                >
                  Edit
                </button>
              </div>
              <div className="card-body">
                <p className="mb-1"><strong>Primary Agent:</strong> {formData.hcpoa?.hcpoa_initial_agents?.person_to_serve || 'Not selected'}</p>
                {formData.hcpoa?.hcpoa_initial_agents?.second_coagent_person_to_serve && (
                  <p className="mb-1"><strong>Co-Agent:</strong> {formData.hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve}</p>
                )}
                <p className="mb-1"><strong>Organ Donor:</strong> {formData.hcpoa?.wish_to_be_organ_donor === 'Yes' ? 'Yes' : formData.hcpoa?.wish_to_be_organ_donor === 'No' ? 'No' : 'Not specified'}</p>
                <p className="mb-0"><strong>Donate Body to Science:</strong> {formData.hcpoa?.wish_to_donate_body_to_science === 'Yes' ? 'Yes' : formData.hcpoa?.wish_to_donate_body_to_science === 'No' ? 'No' : 'Not specified'}</p>
              </div>
            </div>
          </div>
          {isTwoPerson && (
            <div className="col-md-6 mb-3">
              <div className="card h-100">
                <div className="card-header">
                  <strong>{[formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname].filter(Boolean).join(' ') || 'Second Person'}'s HCPOA</strong>
                </div>
                <div className="card-body">
                  <p className="mb-1"><strong>Primary Agent:</strong> {formData.spouse_hcpoa?.hcpoa_initial_agents?.person_to_serve || 'Not selected'}</p>
                  {formData.spouse_hcpoa?.hcpoa_initial_agents?.second_coagent_person_to_serve && (
                    <p className="mb-1"><strong>Co-Agent:</strong> {formData.spouse_hcpoa.hcpoa_initial_agents.second_coagent_person_to_serve}</p>
                  )}
                  <p className="mb-1"><strong>Organ Donor:</strong> {formData.spouse_hcpoa?.wish_to_be_organ_donor === 'Yes' ? 'Yes' : formData.spouse_hcpoa?.wish_to_be_organ_donor === 'No' ? 'No' : 'Not specified'}</p>
                  <p className="mb-0"><strong>Donate Body to Science:</strong> {formData.spouse_hcpoa?.wish_to_donate_body_to_science === 'Yes' ? 'Yes' : 'No'}</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ===== SECTION 8: HCD DETAILS ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Healthcare Directive (Living Will)</h4>
        <div className="row">
          <div className="col-md-6 mb-3">
            <div className="card h-100">
              <div className="card-header">
                <strong>{getPrincipalFullName()}'s Directive</strong>
                <button
                  type="button"
                  className="btn btn-link btn-sm float-end p-0"
                  onClick={() => setCurrentPage(pages.indexOf('hcd'))}
                >
                  Edit
                </button>
              </div>
              <div className="card-body">
                <p className="mb-1"><strong>Life Support Preference:</strong> {getLifeSupportLabel(formData.hcd?.life_support_option)}</p>
                {formData.hcd?.life_support_option === 'CHOOSE' && (
                  <p className="mb-1"><strong>Continue:</strong> {getHCDChoices(formData.hcd?.client_hcds || [])}</p>
                )}
              </div>
            </div>
          </div>
          {isTwoPerson && (
            <div className="col-md-6 mb-3">
              <div className="card h-100">
                <div className="card-header">
                  <strong>{[formData.spouse_info.first_name, formData.spouse_info.middle_name, formData.spouse_info.surname].filter(Boolean).join(' ') || 'Second Person'}'s Directive</strong>
                </div>
                <div className="card-body">
                  <p className="mb-1"><strong>Life Support Preference:</strong> {getLifeSupportLabel(formData.spouse_hcd?.life_support_option)}</p>
                  {formData.spouse_hcd?.life_support_option === 'CHOOSE' && (
                    <p className="mb-1"><strong>Continue:</strong> {getHCDChoices(formData.spouse_hcd?.spouse_hcds || [])}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ===== SECTION 9: DOCUMENTS TO GENERATE ===== */}
        <h4 className="mt-4 mb-3 border-bottom pb-2">Documents to Generate</h4>
        <div className="row">
          <div className="col-12 mb-3">
            <div className="card">
              <div className="card-header bg-success text-white">
                <strong>Your Document Package</strong>
              </div>
              <div className="card-body">
                <div className="row">
                  <div className="col-md-6">
                    <ul className="mb-0">
                      {/* Trust-Based Plan Documents */}
                      {isTrustPlan && (
                        <>
                          <li><i className="fas fa-file-alt me-2 text-primary"></i>Signing Instructions</li>
                          <li><i className="fas fa-folder me-2 text-primary"></i>Estate Planning Portfolio</li>
                          <li><i className="fas fa-file-contract me-2 text-primary"></i>Trust Agreement</li>
                          <li><i className="fas fa-certificate me-2 text-primary"></i>Certificate of Trust</li>
                          <li><i className="fas fa-file-signature me-2 text-primary"></i>Pour-Over Will{isTwoPerson ? ' (x2)' : ''}</li>
                          <li><i className="fas fa-tasks me-2 text-primary"></i>Trust Funding Instructions</li>
                        </>
                      )}
                      {/* Will-Based Plan Documents */}
                      {isWillPlan && (
                        <>
                          <li><i className="fas fa-folder me-2 text-primary"></i>Estate Planning Portfolio</li>
                          <li><i className="fas fa-file-signature me-2 text-primary"></i>Last Will and Testament{isTwoPerson ? ' (x2)' : ''}</li>
                          <li><i className="fas fa-stamp me-2 text-primary"></i>Will Attestation{isTwoPerson ? ' (x2)' : ''}</li>
                        </>
                      )}
                    </ul>
                  </div>
                  <div className="col-md-6">
                    <ul className="mb-0">
                      {/* POA Documents (all plans include these) */}
                      <li><i className="fas fa-hand-holding-usd me-2 text-success"></i>Financial Power of Attorney{isTwoPerson ? ' (x2)' : ''}</li>
                      <li><i className="fas fa-heartbeat me-2 text-success"></i>Healthcare Power of Attorney{isTwoPerson ? ' (x2)' : ''}</li>
                      <li><i className="fas fa-notes-medical me-2 text-success"></i>Healthcare Directive{isTwoPerson ? ' (x2)' : ''}</li>
                      <li><i className="fas fa-shield-alt me-2 text-success"></i>HIPAA Authorization{isTwoPerson ? ' (x2)' : ''}</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Submit Section */}
        <div className={`alert ${hasErrors ? 'alert-warning' : 'alert-success'} mt-4`}>
          <h5>
            <i className={`fas ${hasErrors ? 'fa-exclamation-triangle' : 'fa-check-circle'} me-2`}></i>
            {hasErrors ? 'Please Review Warnings' : 'Ready to Submit'}
          </h5>
          {hasErrors ? (
            <p className="mb-0">Please address the warnings above before submitting. You can still submit, but your documents may be incomplete.</p>
          ) : (
            <p className="mb-0">Your information looks complete. Click "Submit Form" below to generate your documents.</p>
          )}
        </div>
      </div>
    );
  };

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
