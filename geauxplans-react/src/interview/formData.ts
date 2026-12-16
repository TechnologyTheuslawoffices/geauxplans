/**
 * The interview's plans (which pages each shows), the shape of its answers,
 * the answers a new interview starts with, and a full sample interview.
 */

// Form type configurations - each plan has specific pages
export const FORM_TYPES: Record<string, { title: string; pages: string[]; planType: string }> = {
  // POA Plans
  powerOfAttorneyForm: {
    title: 'Power of Attorney Supplement for One Person',
    pages: ['start', 'personal_info', 'agents', 'plan_contents', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'poa',
  },
  powerOfAttorneyForm2Person: {
    title: 'Power of Attorney Supplement for Two Persons',
    pages: ['start', 'personal_info', 'agents', 'plan_contents', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'poa_couple',
  },

  // Trust-Based Plans
  trustBasedEstatePlanSolo: {
    title: 'Trust-Based Estate Plan for One Person',
    pages: ['start', 'personal_info', 'children', 'agents', 'plan_contents', 'executors', 'rlt', 'dor', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'single_trust',
  },
  trustBasedEstatePlan2Person: {
    title: 'Trust-Based Estate Plan for 2 Persons',
    pages: ['start', 'personal_info', 'spouse_info', 'children', 'agents', 'plan_contents', 'executors', 'rlt', 'dor', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'joint_trust',
  },

  // Will-Based Plans
  willBasedEstatePlan: {
    title: 'Will-Based Estate Plan',
    pages: ['start', 'personal_info', 'children', 'agents', 'executors', 'guardians', 'will_distribution', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'will_based',
  },
  willBasedEstatePlan2Person: {
    title: 'Will-Based Estate Plan for 2 Persons',
    pages: ['start', 'personal_info', 'spouse_info', 'children', 'agents', 'executors', 'guardians', 'will_distribution', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'will_based_couple',
  },

  // Minor Child-Centered Plans
  minorChildEstatePlan: {
    title: 'Minor Child-Centered Estate Plan',
    pages: ['start', 'personal_info', 'children', 'guardians', 'children_trusts', 'agents', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'minor_child',
  },
  minorChildEstatePlan2Person: {
    title: 'Minor Child-Centered Estate Plan for 2 Persons',
    pages: ['start', 'personal_info', 'spouse_info', 'children', 'guardians', 'children_trusts', 'agents', 'fpoa', 'hcpoa', 'hcd', 'review'],
    planType: 'minor_child_couple',
  },
};


export interface Party {
  id: string;
  type_of_party: 'An individual person' | 'An entity' | '';
  first_name: string;
  middle_name: string;
  surname: string;
  suffix: string;
  date_of_birth: string;
  gender: string;
  is_an_agent?: string; // 'Yes' | 'No' — will this person be named a Financial/Healthcare Agent?
  relationship_with_person: string;
  last_4_ssn_digits: string;
  entity_name: string;
  entity_type: string;
  last_4_ein_digits: string;
  same_address_as_person_granting_power_of_attorney: boolean;
  street_address: string;
  street_address_2: string;
  city: string;
  state: string;
  zip: string;
  parish: string;
  signers: Array<{
    first_name: string;
    middle_name: string;
    surname: string;
    suffix: string;
    title: string;
  }>;
}

export interface FormData {
  // Top-level Knackly fields
  esign: boolean;
  married: boolean;
  children_as_agents: boolean;
  children: Array<{
    first_name: string;
    middle_name: string;
    surname: string;
    suffix: string;
    date_of_birth: string;
    gender: string;
    parentage: string;   // 'Joint' | 'Client' | 'Spouse' (2-person plans only)
    same_address_as_parent: boolean;
    street_address: string;
    street_address_2: string;
    city: string;
    state: string;
    zip: string;
    parish: string;
    phone_number: string;
    last_4_ssn_digits: string;
    deceased: boolean;
    disinherit: boolean;
  }>;
  governing_law: string;
  personal_info: {
    first_name: string;
    middle_name: string;
    surname: string;
    suffix: string;
    date_of_birth: string;
    gender: string;
    street_address: string;
    street_address_2: string;
    city: string;
    state: string;
    zip: string;
    parish: string;
    phone_number: string;
    last_4_ssn_digits: string;
  };
  spouse_info: {
    first_name: string;
    middle_name: string;
    surname: string;
    suffix: string;
    date_of_birth: string;
    gender: string;
    phone_number: string;
    last_4_ssn_digits: string;
    same_address_as_primary: boolean;
    street_address: string;
    street_address_2: string;
    city: string;
    state: string;
    zip: string;
    parish: string;
  };
  people_or_entities_who_will_serve_as_agents: {
    parties: Party[];
  };
  fpoa: {
    springing_poa: string;  // 'Yes' = springing (on incapacity), 'No' = immediate
    revoke_prior_poa: string;  // 'Yes' or 'No'
    fpoa_initial_agents: {
      person_to_serve: string;
      second_coagent_person_to_serve: string;
      agents_serve_alone: string;  // 'Yes' or 'No' - can each agent act independently
    };
    has_appointer_successor_agents: string;
    successor_agents: Array<{
      successor_agent_to_serve: string;
      second_successor_coagent_to_serve: string;
      agents_serve_alone: string;
    }>;
  };
  // Spouse FPOA (for 2-person forms)
  spouse_fpoa: {
    springing_poa: string;
    revoke_prior_poa: string;
    fpoa_initial_agents: {
      person_to_serve: string;
      second_coagent_person_to_serve: string;
      agents_serve_alone: string;
    };
    has_appointer_successor_agents: string;
    successor_agents: Array<{
      successor_agent_to_serve: string;
      second_successor_coagent_to_serve: string;
      agents_serve_alone: string;
    }>;
  };
  hcpoa: {
    springing_poa: string;  // 'Yes' = springing (on incapacity), 'No' = immediate
    revoke_prior_poa: string;  // 'Yes' or 'No'
    wish_to_be_organ_donor: string;
    wish_to_donate_body_to_science: string;
    no_blood_transfusion: string;  // 'Yes' or 'No'
    hcpoa_initial_agents: {
      person_to_serve: string;
      second_coagent_person_to_serve: string;
      agents_serve_alone: string;
    };
    has_appointed_successor_agents: string;
    successor_agents: Array<{
      successor_agent_to_serve: string;
      second_successor_coagent_to_serve: string;
      agents_serve_alone: string;
    }>;
  };
  // Spouse HCPOA (for 2-person forms)
  spouse_hcpoa: {
    springing_poa: string;
    revoke_prior_poa: string;
    wish_to_be_organ_donor: string;
    wish_to_donate_body_to_science: string;
    no_blood_transfusion: string;
    hcpoa_initial_agents: {
      person_to_serve: string;
      second_coagent_person_to_serve: string;
      agents_serve_alone: string;
    };
    has_appointed_successor_agents: string;
    successor_agents: Array<{
      successor_agent_to_serve: string;
      second_successor_coagent_to_serve: string;
      agents_serve_alone: string;
    }>;
  };
  hcd: {
    life_support_option: string;
    client_hcds: string[];
    extend_hcd: string;  // 'Yes' or 'No' - extend beyond default period
    hcd_days: number;  // Number of days if extended
    hcd_sooner_longer: string;  // 'sooner' or 'longer'
  };
  // Spouse HCD (for 2-person forms)
  spouse_hcd: {
    life_support_option: string;
    spouse_hcds: string[];
    extend_hcd: string;
    hcd_days: number;
    hcd_sooner_longer: string;
  };
  trust_info: {
    settlor_as_trustee: boolean;
    // Successor trustees (WP repeatable group), gated by a Yes/No like the
    // successor executors / agents / tutors.
    has_successor_trustees: string;
    trustees: Array<{ trustee_to_serve: string; second_trustee_person_to_serve: string }>;
    // Trust specific bequests (WP)
    has_specific_bequests: boolean;
    specific_bequests: Array<{ recipient: string; description: string; multiple_recipients: string; second_recipient: string }>;
    // Final trust distributions (WP) — backend residuary contract shape
    distributions_equal: boolean;
    residuary_distribution: Array<{
      recipient: string;
      share_percent: string;
      how_receive: string;
      trust_until_age: string;
      // Nested "In Trust" detail (age-based trust for this beneficiary). All
      // optional so existing/mocked rows without them still typecheck.
      distribution_ages?: string[];        // one or more mandatory distribution ages
      initial_trustee?: string;            // initial trustee of this beneficiary's trust
      initial_co_trustee?: string;         // co-trustee serving alongside the initial trustee
      has_successor_trustees?: string;     // 'Yes' | 'No'
      successor_trustees?: Array<{ person_to_serve: string; second_person_to_serve: string }>; // ordered successor trustees (+ co-trustee)
      pay_for_education?: string;          // 'Yes' | 'No'
      include_trade_schools?: string;      // 'Yes' | 'No'
    }>;
    // Marital trust option (two-person plans)
    marital_trust_type: string;
    // Tutor / Under-Tutor for minor children (WP)
    appoint_tutor: boolean;
    tutor: string;
    under_tutor: string;
    has_successor_tutors: string;
    successor_tutors: Array<{ successor_tutor_to_serve: string }>;
  };
  // Donation of Residence (Act of Donation to Trust of Principal Residence)
  dor: {
    parish_where_home_is_located: string;
    have_full_legal_description_for_home: string;
    full_legal_description: string;
  };
  will_info: {
    // Executors (WP repeatable groups)
    initial_executors: Array<{ initial_executor: string; co_executor: string }>;
    has_successor_executors: string;
    successor_executors: Array<{ successor_agent_to_serve: string; second_successor_coagent_to_serve: string }>;
    // Derived single values kept for backend compatibility
    primary_executor: string;
    successor_executor: string;
    // Spouse's own pourover-will executors (2-person plans only), mirroring the
    // client fields above exactly as spouse_fpoa / spouse_hcpoa mirror theirs.
    spouse_initial_executors: Array<{ initial_executor: string; co_executor: string }>;
    spouse_has_successor_executors: string;
    spouse_successor_executors: Array<{ successor_agent_to_serve: string; second_successor_coagent_to_serve: string }>;
    spouse_primary_executor: string;
    spouse_successor_executor: string;
    // Sole-executor shortcuts: does one principal name the other as sole executor?
    name_second_principal_as_executor: string; // client's will: 'Yes' | 'No' | ''
    name_first_principal_as_executor: string;  // spouse's will: 'Yes' | 'No' | ''
    primary_guardian: string;
    backup_guardian: string;
    has_specific_bequests: boolean;
    specific_bequests: Array<{ recipient: string; description: string; multiple_recipients: string; second_recipient: string }>;
    distributions_equal: boolean;
    residuary_distribution: Array<{
      recipient: string;
      share_percent: string;
      how_receive: string;
      trust_until_age: string;
      // Nested "In Trust" detail (age-based trust for this beneficiary). All
      // optional so existing/mocked rows without them still typecheck.
      distribution_ages?: string[];        // one or more mandatory distribution ages
      initial_trustee?: string;            // initial trustee of this beneficiary's trust
      initial_co_trustee?: string;         // co-trustee serving alongside the initial trustee
      has_successor_trustees?: string;     // 'Yes' | 'No'
      successor_trustees?: Array<{ person_to_serve: string; second_person_to_serve: string }>; // ordered successor trustees (+ co-trustee)
      pay_for_education?: string;          // 'Yes' | 'No'
      include_trade_schools?: string;      // 'Yes' | 'No'
    }>;
    distribution_age: string;
    children_trustee: string;
    allow_education_distributions: boolean;
  };
}

export const initialFormData: FormData = {
  // Top-level Knackly fields
  esign: false,
  married: false,
  children_as_agents: false,
  children: [],
  governing_law: 'Louisiana',
  personal_info: {
    first_name: '',
    middle_name: '',
    surname: '',
    suffix: '',
    date_of_birth: '',
    gender: '',
    street_address: '',
    street_address_2: '',
    city: '',
    state: 'Louisiana',
    zip: '',
    parish: '',
    phone_number: '',
    last_4_ssn_digits: '',
  },
  spouse_info: {
    first_name: '',
    middle_name: '',
    surname: '',
    suffix: '',
    date_of_birth: '',
    gender: '',
    phone_number: '',
    last_4_ssn_digits: '',
    same_address_as_primary: true,
    street_address: '',
    street_address_2: '',
    city: '',
    state: 'Louisiana',
    zip: '',
    parish: '',
  },
  people_or_entities_who_will_serve_as_agents: {
    parties: [],
  },
  fpoa: {
    springing_poa: 'No',  // Default to immediate POA
    revoke_prior_poa: 'No',
    fpoa_initial_agents: {
      person_to_serve: '',
      second_coagent_person_to_serve: '',
      agents_serve_alone: 'Yes',  // Default to agents can act independently
    },
    has_appointer_successor_agents: '',
    successor_agents: [],
  },
  spouse_fpoa: {
    springing_poa: 'No',
    revoke_prior_poa: 'No',
    fpoa_initial_agents: {
      person_to_serve: '',
      second_coagent_person_to_serve: '',
      agents_serve_alone: 'Yes',
    },
    has_appointer_successor_agents: '',
    successor_agents: [],
  },
  hcpoa: {
    springing_poa: 'No',
    revoke_prior_poa: 'No',
    wish_to_be_organ_donor: '',
    wish_to_donate_body_to_science: '',
    no_blood_transfusion: 'No',
    hcpoa_initial_agents: {
      person_to_serve: '',
      second_coagent_person_to_serve: '',
      agents_serve_alone: 'Yes',
    },
    has_appointed_successor_agents: '',
    successor_agents: [],
  },
  spouse_hcpoa: {
    springing_poa: 'No',
    revoke_prior_poa: 'No',
    wish_to_be_organ_donor: '',
    wish_to_donate_body_to_science: '',
    no_blood_transfusion: 'No',
    hcpoa_initial_agents: {
      person_to_serve: '',
      second_coagent_person_to_serve: '',
      agents_serve_alone: 'Yes',
    },
    has_appointed_successor_agents: '',
    successor_agents: [],
  },
  hcd: {
    life_support_option: '',
    client_hcds: [],
    extend_hcd: 'No',
    hcd_days: 7,
    hcd_sooner_longer: '',
  },
  spouse_hcd: {
    life_support_option: '',
    spouse_hcds: [],
    extend_hcd: 'No',
    hcd_days: 7,
    hcd_sooner_longer: '',
  },
  trust_info: {
    settlor_as_trustee: true,
    has_successor_trustees: '',
    trustees: [],
    has_specific_bequests: false,
    specific_bequests: [],
    distributions_equal: true,
    residuary_distribution: [],
    marital_trust_type: '',
    appoint_tutor: false,
    tutor: '',
    under_tutor: '',
    has_successor_tutors: '',
    successor_tutors: [],
  },
  dor: {
    parish_where_home_is_located: '',
    have_full_legal_description_for_home: '',
    full_legal_description: '',
  },
  will_info: {
    initial_executors: [],
    has_successor_executors: '',
    successor_executors: [],
    primary_executor: '',
    successor_executor: '',
    spouse_initial_executors: [],
    spouse_has_successor_executors: '',
    spouse_successor_executors: [],
    spouse_primary_executor: '',
    spouse_successor_executor: '',
    name_second_principal_as_executor: '',
    name_first_principal_as_executor: '',
    primary_guardian: '',
    backup_guardian: '',
    has_specific_bequests: false,
    specific_bequests: [],
    distributions_equal: true,
    residuary_distribution: [],
    distribution_age: '25',
    children_trustee: '',
    allow_education_distributions: true,
  },
};

export const createEmptyParty = (): Party => ({
  id: `party_${Date.now()}`,
  type_of_party: '',
  first_name: '',
  middle_name: '',
  surname: '',
  suffix: '',
  date_of_birth: '',
  gender: '',
  is_an_agent: '',
  relationship_with_person: '',
  last_4_ssn_digits: '',
  entity_name: '',
  entity_type: '',
  last_4_ein_digits: '',
  same_address_as_person_granting_power_of_attorney: false,
  street_address: '',
  street_address_2: '',
  city: '',
  state: '',
  zip: '',
  parish: '',
  signers: [],
});

// ============================================================================
// TEST DATA FOR PREFILL - Covers all scenarios for POA 2-Person
// ============================================================================
export const TEST_PREFILL_DATA: FormData = {
  esign: true,
  married: true,
  children_as_agents: true,
  children: [
    { first_name: 'Emily', middle_name: '', surname: 'Smith', suffix: '', date_of_birth: '2010-04-12', gender: '', parentage: 'Joint', same_address_as_parent: true, street_address: '', street_address_2: '', city: '', state: '', zip: '', parish: '', phone_number: '', last_4_ssn_digits: '', deceased: false, disinherit: false },
  ],
  governing_law: 'Louisiana',
  personal_info: {
    first_name: 'John',
    middle_name: 'Michael',
    surname: 'Smith',
    suffix: 'Jr.',
    date_of_birth: '1975-06-15',
    gender: 'Male',
    street_address: '123 Main Street',
    street_address_2: 'Suite 100',
    city: 'Baton Rouge',
    state: 'Louisiana',
    zip: '70801',
    parish: 'East Baton Rouge',
    phone_number: '(225) 555-1234',
    last_4_ssn_digits: '1234',
  },
  spouse_info: {
    first_name: 'Jane',
    middle_name: 'Marie',
    surname: 'Smith',
    suffix: '',
    date_of_birth: '1978-03-22',
    gender: 'Female',
    phone_number: '(225) 555-5678',
    last_4_ssn_digits: '5678',
    same_address_as_primary: true,
    street_address: '',
    street_address_2: '',
    city: '',
    state: 'Louisiana',
    zip: '',
    parish: '',
  },
  people_or_entities_who_will_serve_as_agents: {
    parties: [
      // Agent 1: Individual (child)
      {
        id: 'party_1',
        type_of_party: 'An individual person',
        first_name: 'Robert',
        middle_name: 'James',
        surname: 'Smith',
        suffix: '',
        date_of_birth: '1998-09-10',
        gender: 'Male',
        relationship_with_person: 'Son',
        last_4_ssn_digits: '9876',
        entity_name: '',
        entity_type: '',
        last_4_ein_digits: '',
        same_address_as_person_granting_power_of_attorney: false,
        street_address: '456 Oak Avenue',
        street_address_2: '',
        city: 'New Orleans',
        state: 'Louisiana',
        zip: '70112',
        parish: 'Orleans',
        signers: [],
      },
      // Agent 2: Individual (child)
      {
        id: 'party_2',
        type_of_party: 'An individual person',
        first_name: 'Emily',
        middle_name: 'Rose',
        surname: 'Johnson',
        suffix: '',
        date_of_birth: '2000-12-05',
        gender: 'Female',
        relationship_with_person: 'Daughter',
        last_4_ssn_digits: '5432',
        entity_name: '',
        entity_type: '',
        last_4_ein_digits: '',
        same_address_as_person_granting_power_of_attorney: false,
        street_address: '789 Pine Road',
        street_address_2: 'Apt 3B',
        city: 'Lafayette',
        state: 'Louisiana',
        zip: '70501',
        parish: 'Lafayette',
        signers: [],
      },
      // Agent 3: Entity (bank/trust company)
      {
        id: 'party_3',
        type_of_party: 'An entity',
        first_name: '',
        middle_name: '',
        surname: '',
        suffix: '',
        date_of_birth: '',
        gender: '',
        relationship_with_person: '',
        last_4_ssn_digits: '',
        entity_name: 'First National Trust Company',
        entity_type: 'trust',
        last_4_ein_digits: '4321',
        same_address_as_person_granting_power_of_attorney: false,
        street_address: '100 Financial Plaza',
        street_address_2: 'Floor 25',
        city: 'Baton Rouge',
        state: 'Louisiana',
        zip: '70802',
        parish: 'East Baton Rouge',
        signers: [
          {
            first_name: 'William',
            middle_name: 'T.',
            surname: 'Davis',
            suffix: '',
            title: 'Trust Officer',
          },
        ],
      },
      // Agent 4: Another individual (friend/trusted person)
      {
        id: 'party_4',
        type_of_party: 'An individual person',
        first_name: 'Michael',
        middle_name: 'Andrew',
        surname: 'Williams',
        suffix: 'III',
        date_of_birth: '1970-04-18',
        gender: 'Male',
        relationship_with_person: 'Friend',
        last_4_ssn_digits: '7890',
        entity_name: '',
        entity_type: '',
        last_4_ein_digits: '',
        same_address_as_person_granting_power_of_attorney: false,
        street_address: '555 Elm Street',
        street_address_2: '',
        city: 'Shreveport',
        state: 'Louisiana',
        zip: '71101',
        parish: 'Caddo',
        signers: [],
      },
    ],
  },
  // Client FPOA - Simplified (hidden fields use defaults)
  fpoa: {
    springing_poa: 'No',  // HIDDEN: defaults to No (immediate)
    revoke_prior_poa: 'No',  // HIDDEN: defaults to No
    fpoa_initial_agents: {
      person_to_serve: 'spouse',  // Spouse as primary agent
      second_coagent_person_to_serve: '',  // HIDDEN: defaults to none
      agents_serve_alone: 'Yes',  // HIDDEN: defaults to Yes
    },
    has_appointer_successor_agents: 'No',  // HIDDEN: defaults to No
    successor_agents: [],  // HIDDEN: no successors
  },
  // Spouse FPOA - Simplified (hidden fields use defaults)
  spouse_fpoa: {
    springing_poa: 'No',  // HIDDEN: defaults to No (immediate)
    revoke_prior_poa: 'No',  // HIDDEN: defaults to No
    fpoa_initial_agents: {
      person_to_serve: 'Emily Rose Johnson',
      second_coagent_person_to_serve: '',  // HIDDEN: defaults to none
      agents_serve_alone: 'Yes',  // HIDDEN: defaults to Yes
    },
    has_appointer_successor_agents: 'No',  // HIDDEN: defaults to No
    successor_agents: [],  // HIDDEN: no successors
  },
  // Client HCPOA - Simplified (hidden fields use defaults)
  hcpoa: {
    springing_poa: 'No',  // HIDDEN: defaults to No
    revoke_prior_poa: 'No',  // HIDDEN: defaults to No
    wish_to_be_organ_donor: 'Yes',
    wish_to_donate_body_to_science: 'No',
    no_blood_transfusion: 'No',  // HIDDEN: defaults to No (allow transfusions)
    hcpoa_initial_agents: {
      person_to_serve: 'spouse',  // Use 'spouse' to select spouse from dropdown
      second_coagent_person_to_serve: '',  // HIDDEN: defaults to none
      agents_serve_alone: 'Yes',  // HIDDEN: defaults to Yes
    },
    has_appointed_successor_agents: 'No',  // HIDDEN: defaults to No
    successor_agents: [],  // HIDDEN: no successors
  },
  // Spouse HCPOA - Simplified (hidden fields use defaults)
  spouse_hcpoa: {
    springing_poa: 'No',  // HIDDEN: defaults to No
    revoke_prior_poa: 'No',  // HIDDEN: defaults to No
    wish_to_be_organ_donor: 'No',
    wish_to_donate_body_to_science: 'Yes',
    no_blood_transfusion: 'No',  // HIDDEN: defaults to No (allow transfusions)
    hcpoa_initial_agents: {
      person_to_serve: 'client',  // Use 'client' to select client (my spouse) from dropdown
      second_coagent_person_to_serve: '',  // HIDDEN: defaults to none
      agents_serve_alone: 'Yes',  // HIDDEN: defaults to Yes
    },
    has_appointed_successor_agents: 'No',  // HIDDEN: defaults to No
    successor_agents: [],  // HIDDEN: no successors
  },
  // Client HCD - Simplified (hidden fields use defaults)
  hcd: {
    life_support_option: 'CHOOSE',  // 'WITHDRAW' or 'CHOOSE'
    client_hcds: ['Nutr', 'Hydr'],  // Options: 'Nutr', 'Hydr'
    extend_hcd: 'No',  // HIDDEN: defaults to No (standard period)
    hcd_days: 7,  // HIDDEN: defaults to 7
    hcd_sooner_longer: '',  // HIDDEN: defaults to empty
  },
  // Spouse HCD - Simplified (hidden fields use defaults)
  spouse_hcd: {
    life_support_option: 'WITHDRAW',  // 'WITHDRAW' or 'CHOOSE'
    spouse_hcds: [],  // No specific options when WITHDRAW
    extend_hcd: 'No',  // HIDDEN: defaults to No
    hcd_days: 7,  // HIDDEN: defaults to 7
    hcd_sooner_longer: '',  // HIDDEN: defaults to empty
  },
  // Trust info (for trust-based plans)
  trust_info: {
    settlor_as_trustee: true,
    has_successor_trustees: 'Yes',
    trustees: [
      { trustee_to_serve: 'Robert James Smith', second_trustee_person_to_serve: '' },
    ],
    has_specific_bequests: true,
    specific_bequests: [
      { recipient: 'Emily Rose Johnson', description: 'Jewelry collection', multiple_recipients: 'No', second_recipient: '' },
    ],
    distributions_equal: false,
    residuary_distribution: [
      { recipient: 'Robert James Smith', share_percent: '50', how_receive: 'Outright', trust_until_age: '' },
      { recipient: 'Emily Rose Johnson', share_percent: '50', how_receive: 'In Trust', trust_until_age: '25' },
    ],
    marital_trust_type: 'NoMarital',
    appoint_tutor: false,
    tutor: '',
    under_tutor: '',
    has_successor_tutors: '',
    successor_tutors: [],
  },
  // Donation of Residence
  dor: {
    parish_where_home_is_located: 'Orleans',
    have_full_legal_description_for_home: 'Yes, I have the complete legal description',
    full_legal_description: 'Lot 12, Square 5, Faubourg Marigny, City of New Orleans, Orleans Parish, Louisiana.',
  },
  // Will info (for will-based plans)
  will_info: {
    initial_executors: [
      { initial_executor: 'Robert James Smith', co_executor: '' },
    ],
    has_successor_executors: 'Yes',
    successor_executors: [
      { successor_agent_to_serve: 'Emily Rose Johnson', second_successor_coagent_to_serve: '' },
    ],
    primary_executor: 'Robert James Smith',
    successor_executor: 'Emily Rose Johnson',
    spouse_initial_executors: [],
    spouse_has_successor_executors: '',
    spouse_successor_executors: [],
    spouse_primary_executor: '',
    spouse_successor_executor: '',
    name_second_principal_as_executor: '',
    name_first_principal_as_executor: '',
    primary_guardian: 'Michael Andrew Williams III',
    backup_guardian: 'Emily Rose Johnson',
    has_specific_bequests: true,
    specific_bequests: [
      { recipient: 'Emily Rose Johnson', description: 'My jewelry collection.', multiple_recipients: 'No', second_recipient: '' },
    ],
    distributions_equal: false,
    residuary_distribution: [
      { recipient: 'Emily Rose Johnson', share_percent: '100', how_receive: 'Outright', trust_until_age: '' },
    ],
    distribution_age: '25',
    children_trustee: 'First National Trust Company',
    allow_education_distributions: true,
  },
};
