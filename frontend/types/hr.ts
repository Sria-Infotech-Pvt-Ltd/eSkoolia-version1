// ─── HR / HRMS TypeScript interfaces ────────────────────────────────────────

export interface DepartmentType {
  id: number | null;   // null for predefined types
  name: string;
  is_predefined: boolean;
  created_at?: string;
}

export interface Department {
  id: number;
  name: string;
  short_code: string;
  dept_type: string;                       // predefined OR custom free-text
  status: "active" | "inactive" | "archived";
  working_days: "Monday - Friday" | "Monday - Saturday" | "All 7 days";
  head_id: number | null;
  deputy_head_id: number | null;
  head_name?: string | null;
  deputy_head_name?: string | null;
  email: string;
  description: string;
  is_active: boolean;
  designation_count?: number;
  staff_count?: number;
  attendance_pct?: number;
  created_at: string;
  updated_at: string;
}

export interface Designation {
  id: number;
  department: number;
  department_name?: string;
  name: string;
  short_code: string;
  status: "active" | "inactive";
  reports_to: "None" | "HOD" | "Principal" | "Vice Principal";
  employment_type: "Full-time" | "Part-time" | "Contract" | "Visiting Guest";
  role_template: "Teacher" | "Admin" | "Support" | "Finance" | "Transport" | "Library";
  /** Access roles actually held by staff with this designation (read-only, from the API). */
  access_roles?: string[];
  grade_level: string;
  sort_order: number;
  staff_count?: number;
  is_active: boolean;
  created_at: string;
}

export interface Qualification {
  degree: string;
  university: string;
  year_of_passing: string;
  specialisation: string;
  percentage_cgpa: string;
}

export interface PreviousEmployer {
  name: string;
  designation_held: string;
  total_experience: string;
  from_date: string;
  to_date: string;
  last_salary: number | null;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  mobile: string;
  alternate_mobile: string;
  email: string;
}

export interface Nominee {
  name: string;
  relationship: string;
  share_pct: number;
}

export interface Staff {
  id: number;
  staff_no: string;
  staff_id?: string;           // alias / serializer computed
  staff_photo?: string | null;
  other_document?: string[];   // name of the uploaded signature
  imported_at?: string | null; // set when added from a spreadsheet, which carries no files
  biometric_rfid: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  full_name?: string;          // computed by serializer
  date_of_birth: string;
  gender: "male" | "female" | "other" | "Male" | "Female" | "Other" | "Prefer not to say";
  blood_group?: string;
  mother_tongue: string;
  religion: string;
  nationality: string;
  department: number | null;
  department_name: string;
  designation: number | null;
  designation_name: string;
  role: number | string | null;
  role_name: string;
  joining_date: string;
  employment_type: "Full-time" | "Part-time" | "Contract" | "Visiting Guest";
  probation_period?: string;   // legacy free-text (deprecated)
  probation_value?: string;    // numeric part: "6"
  probation_unit?: string;     // unit: "days" | "months" | "years"
  probation_end_date?: string; // computed by backend
  reporting_manager: number | null;
  reporting_manager_name: string;
  mobile: string;
  phone_number?: string;       // alias for mobile
  alternate_mobile: string;
  official_email: string;
  personal_email: string;
  whatsapp: string;
  preferred_communication: string;
  address?: string;            // simple flat address field
  city?: string;
  state?: string;
  current_address: string;
  permanent_address: string;
  highest_qualification?: string;
  marital_status?: "single" | "married" | "divorced" | "widowed" | "Single" | "Married" | "Divorced" | "Widowed";
  num_children: number;
  spouse_name: string;
  emergency_contacts: EmergencyContact[];
  nominees: Nominee[];
  aadhaar: string;
  pan: string;
  passport_no: string;
  driving_licence: string;
  uan: string;
  esi_no: string;
  pt_reg: string;
  bank_name: string;
  bank_account_no: string;
  ifsc: string;
  qualifications: Qualification[];
  teaching_certifications: { bed_reg: string; ctet_score: string; subjects_qualified: string };
  previous_employers: PreviousEmployer[];
  medical_fitness_cert: string;
  medical_exam_date: string;
  medical_valid_till: string;
  disability_status: string;
  disability_cert: string;
  disability_pct: string;
  disability_issued_by: string;
  workplace_accommodations: string;
  basic_salary: number;
  hra: number;
  da: number;
  travel_allowance: number;
  medical_allowance: number;
  special_allowance: number;
  custom_allowances: Array<{ name: string; amount: number }>;
  custom_deductions: Array<{ name: string; amount: number }>;
  status: "active" | "inactive" | "probation" | "terminated" | "offboarded";
  photo: string;
  is_present?: boolean | null; // null: not marked today
  classes_subjects: string;
  email: string;
  phone: string;
  created_at: string;
  updated_at: string;
}

export interface StaffDocument {
  id: number;
  staff: number;
  name: string;
  doc_type: string;
  file_url: string;
  status: "uploaded" | "pending" | "requested";
  uploaded_at: string;
}

export type GenderScope = "all" | "male" | "female";

export interface LeaveType {
  id: number;
  school: number;
  name: string;
  max_days_per_year: number;
  is_paid: boolean;
  is_active: boolean;
  is_builtin: boolean;
  is_govt_mandated: boolean;
  created_at: string;
  // Policy fields (LeaveType.POLICY_FIELDS on the backend) — writable via
  // Configure Policy > Leave Types (this screen) and Settings > Leave Policy.
  can_carry_forward: boolean;
  max_carry_forward_days: number;
  carry_forward_type: "limited" | "unlimited";
  carry_forward_expiry_days: number;
  carry_forward_mode: "automatic" | "manual";
  policy_note: string;
  applicable_departments: (string | number)[];
  applicable_designations: (string | number)[];
  applicable_employment_types: string[];
  applicable_gender: GenderScope;
  minimum_service_period: number;
  attachment_required: boolean;
  medical_certificate_required: boolean;
  medical_certificate_after_days: number;
  minimum_notice_period: number;
  max_encashment_days: number;
  minimum_leave_duration: number;
  maximum_leave_duration: number;
  maximum_consecutive_days: number;
  allow_half_day: boolean;
  allow_backdated_leave: boolean;
  maximum_backdated_days: number;
  allow_future_leave: boolean;
  maximum_future_days: number;
  sandwich_leave_enabled: boolean;
  count_holidays_as_leave: boolean;
  count_weekoffs_as_leave: boolean;
  allow_negative_balance: boolean;
  convert_to_lop: boolean;
  allow_leave_cancellation: boolean;
  cancellation_allowed_until: number;
  allow_probation_leave: boolean;
  allow_notice_period_leave: boolean;
  allow_leave_extension: boolean;
  allow_leave_combination: boolean;
}

export interface RoleOption {
  id: number;
  name: string;
  is_active: boolean;
  portal_type?: string;
}

export interface AcademicYearOption {
  id: number;
  name: string;
  is_current: boolean;
  start_date?: string;
  end_date?: string;
}

export interface EntitlementColumn {
  key: string; // "all_staff" or "role:<id>"
  role_id: number | null;
  name: string;
  removable: boolean;
}

export interface EntitlementRow {
  leave_type: LeaveType;
  entitlements: Record<string, number>; // column key -> days; missing key = "—" (not entitled)
}

export interface EntitlementMatrixResponse {
  academic_year: AcademicYearOption | null;
  columns: EntitlementColumn[];
  rows: EntitlementRow[];
}

export interface ApprovalChainPolicy {
  id: number;
  school: number;
  designation: number | null;
  designation_name: string; // "All Designations" when designation is null
  department: number | null;
  department_name: string; // "All Departments" when department is null
  l1_approver_role: number | null; // access_control.Role id
  l1_approver_role_name: string;
  l2_approver_role: number | null; // access_control.Role id
  l2_approver_role_name: string;
  l2_trigger_days: number;
  response_window_days: number;
  is_active: boolean;
  /** The school's one rule for all teaching staff, set in Settings > Leave Policy. */
  for_teachers: boolean;
  created_at: string;
  updated_at: string;
}

export interface LeaveApprovalStep {
  id: number;
  sequence: number;
  role_label: string; // snapshot of the approver Role's name at step creation
  approver: number | null; // originally assigned/resolved approver — never rewritten
  approver_name: string;
  acted_by: number | null; // who actually performed the action (may differ from approver on an admin bypass)
  acted_by_name: string;
  status: "pending" | "approved" | "rejected" | "bypassed";
  became_active_at: string;
  acted_at: string | null;
  note: string;
}

export type AbsenceType = "emergency" | "unplanned" | "retroactive" | "";

export interface LeaveApplication {
  id: number;
  staff: number;
  staff_name: string;
  staff_role: string;
  staff_grade: string;
  leave_type: number;
  leave_type_name: string;
  from_date: string;
  to_date: string;
  duration: number;
  half_day_type: "AM" | "PM" | "";
  absence_type: AbsenceType;
  reason: string;
  approval_note: string;
  substitute_staff_name: string;
  substitute_staff: number | null;
  status: "pending" | "approved" | "rejected";
  coverage_risk: boolean;
  is_on_behalf: boolean;
  applied_by: number | null;
  applied_by_name: string;
  approved_by: number | null;
  approved_by_name: string;
  approved_via_admin_override: boolean;
  approval_steps: LeaveApprovalStep[];
  projected_l2_role_label: string;
  current_approval_level: string; // "L1" / "L2" / "" (not pending, or no chain)
  days_stuck: number;
  created_at: string;
}

export interface LeaveBalanceRow {
  leave_type_id: number;
  leave_type_name: string;
  // null = no LeaveBalance row exists yet for this staff/type/year (not the
  // same as an available balance of 0) — the drawer must render these
  // distinctly, matching the entitlement matrix's own "—" convention.
  available_days: number | null;
  total_days: number | null;
  used_days: number | null;
}

export interface CoverageImpact {
  department_name: string;
  available: number;
  total: number;
}

export interface LeaveRequestDetail {
  department_name: string;
  leave_balances: LeaveBalanceRow[];
  coverage_impact: CoverageImpact;
  substitute_staff_name: string;
}

export interface LeaveStats {
  pending_approval: number;
  stuck_in_chain: number;
  coverage_at_risk: number;
  applied_today: number;
}

export interface CoverageDayCount {
  date: string;
  approved: number;
  pending: number;
  rejected: number;
}

export interface CoverageDayRecord {
  id: number;
  staff_name: string;
  leave_type_name: string;
}

export interface CoverageDayDetail {
  date: string;
  approved: CoverageDayRecord[];
  pending: CoverageDayRecord[];
}

export interface LeaveBalance {
  leave_type: string;
  code: string;
  entitled: number;
  used: number;
  remaining: number;
}

export interface AttendanceRecord {
  id: number;
  staff: number;
  staff_name: string;
  department: string;
  department_name?: string;     // alternate naming
  designation: string;
  phone: string;
  date: string;
  is_absent: boolean;
  status: "present" | "absent" | "late" | "leave" | "half_day" | "on_leave";
  time_in?: string | null;      // also sign_in_time
  time_out?: string | null;
  lunch_out?: string | null;
  lunch_in?: string | null;
  sign_in_time: string | null;
  lunch: boolean;
  note: string;
  minutes_late: number;
  created_at: string;
}

// A checkable line item — used for both the handover/asset-return checklist
// and the documents-to-issue list, so custom items can be added to either
// while still tracking done/not-done per item.
export interface OffboardingChecklistItem {
  label: string;
  done: boolean;
}

export interface OffboardingRecord {
  id: number;
  staff: number;
  staff_name: string;
  staff_id: string;
  department: string;
  designation: string;
  joining_date: string;
  exit_type: "Resignation" | "Termination" | "Retirement" | "End of Contract" | "Transfer" | "Voluntary Exit" | "";
  exit_reason: string;
  last_working_day: string;
  notice_period_status: "" | "Served" | "Bought Out" | "Waived" | "Partial";
  notice_period_days: number | null;
  exit_interview_conducted: "Pending" | "Scheduled" | "Conducted" | "Waived";
  exit_interview_notes: string;
  interview_date: string | null;
  primary_reason: string;
  handover_checklist: OffboardingChecklistItem[];
  financial_clearance: Record<string, unknown>;
  ff_status: "Pending" | "Processing" | "Cleared";
  salary_dues_cleared: boolean;
  advance_loan: number;
  gratuity_applicable: boolean;
  pf_esi_settlement: "Pending" | "Approved" | "Rejected";
  docs_to_issue: OffboardingChecklistItem[];
  hod_approval: "Pending" | "Approved" | "Rejected";
  principal_approval: "Pending" | "Approved" | "Rejected";
  hr_signoff: "Pending" | "Approved" | "Rejected";
  finance_clearance: "Pending" | "Approved" | "Rejected";
  hr_notes: string;
  status: "initiated" | "in_progress" | "completed";
  is_complete: boolean;
  completed_at: string | null;
  created_at: string;
}

// API pagination wrapper
export interface PaginatedHR<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}
