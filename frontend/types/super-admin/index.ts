/**
 * Super Admin TypeScript Types
 * 
 * All types used in the super-admin console following the API contracts.
 * Keep in sync with backend Django models.
 */

// ============================================================================
// Pagination & Common Types
// ============================================================================

export interface PaginatedResponse<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
  health_flags_counts?: HealthFlagsCounts;
  status_counts?: StatusCounts;
}

export interface HealthFlagsCounts {
  billing_overdue: number;
  storage_80: number;
  trial_ending: number;
  gstin_missing: number;
  /** Overdue or suspended, each school once. */
  attention?: number;
}

export interface StatusCounts {
  all: number;
  active: number;
  trial: number;
  suspended: number;
  archived: number;
}

export type ApiStatus = 'idle' | 'loading' | 'success' | 'error';

export interface ApiError {
  detail?: string;
  non_field_errors?: string[];
  [key: string]: any;
}

// ============================================================================
// School & Tenant Types
// ============================================================================

export type SchoolStatus = 'pending' | 'provisioning' | 'onboarding' | 'active' | 'trial' | 'suspended' | 'archived';
export type PlanType = 'trial' | 'starter' | 'standard' | 'premium' | 'enterprise' | 'custom';
export type BoardType = 'CBSE' | 'SSC_AP' | 'ICSE' | 'SSC_TG' | 'OTHER';
export type RegionType = 'north' | 'south' | 'east' | 'west' | 'northeast';

export interface SchoolTenant {
  tenant_id: string; // Immutable, unique
  name: string;
  short_code: string;
  subdomain_url: string;
  shard_region: string;
  storage_region: string;
  backup_retention: number; // days
  sso_method: string; // 'native' | 'google' | 'microsoft' | 'saml'
  api_access: boolean;
  plan: PlanType;
  status: SchoolStatus;
  provisioned_at: string | null; // ISO 8601
  created_at?: string;
  updated_at?: string;
  
  // Computed fields for display
  students?: number;
  activeStudents?: number;
  seats?: number;
  staff?: number;
  lastActivity?: string;
  board?: BoardType;
  state?: string;
  region?: RegionType;
  gstin?: string;
  udiseCode?: string;
  udise_code?: string;
  pan?: string;
  brand_color?: string;
  logo_url?: string;
  // Contact & address
  principal_name?: string;
  principal_email?: string;
  principal_phone?: string;
  principal_designation?: string;
  alternate_contact?: string;
  owner_role?: string;
  campus_address?: string;
  city?: string;
  pin_code?: string;
  // Board affiliation
  affiliation_number?: string;
  affiliation_valid_till?: string | null;
  // School identity metadata (extended)
  medium_of_instruction?: string;
  year_established?: number | null;
  motto?: string;
  // Contact & address (extended)
  school_phone?: string;
  school_email?: string;
  website?: string;
  country?: string;
  // Plan & capacity overrides (null/undefined = inherit plan defaults)
  student_seat_limit?: number | null;
  staff_seat_limit?: number | null;
  storage_cap_gb?: number | null;
  trial_days?: number | null;
  go_live_date?: string | null; // ISO date (YYYY-MM-DD)
  trial_ends_at?: string | null;
  billing_cycle?: TenantBillingCycle | null;
  /** Still to be paid on sent invoices, and how much of it is late. */
  due_amount?: number;
  overdue_amount?: number;
  // LLM access
  id?: number;
  llm_enabled?: boolean;
  // School identity metadata
  school_type?: string;
}

export type TenantBillingCycle = 'annual' | 'half_yearly' | 'quarterly' | 'monthly';

export interface ProvisionSchoolRequest {
  academic_year_start?: string;
  academic_year_end?: string;
  name: string;
  subdomain_url: string;
  state: string;
  board: BoardType;
  plan: PlanType;
  shard_region?: string;
  storage_region?: string;
  backup_retention?: number;
  sso_method?: string;
  short_code?: string;
  gstin?: string;
  pan?: string;
  udise_code?: string;
  seats?: number;
  brand_color?: string;
  logo_url?: string;
  principal_name?: string;
  principal_email?: string;
  principal_phone?: string;
  principal_designation?: string;
  alternate_contact?: string;
  owner_role?: string;
  campus_address?: string;
  city?: string;
  pin_code?: string;
  affiliation_number?: string;
  affiliation_valid_till?: string | null;
  school_type?: string;
  medium_of_instruction?: string;
  year_established?: number | null;
  // Plan & capacity overrides
  student_seat_limit?: number | null;
  staff_seat_limit?: number | null;
  storage_cap_gb?: number | null;
  trial_days?: number | null;
  go_live_date?: string | null;
  billing_cycle?: TenantBillingCycle | null;
  admin_username?: string;
  admin_password?: string;
  // Optional SMTP configuration — seeded at provisioning time so schools don't
  // have to figure out SMTP setup themselves later in Settings.
  smtp_host?: string;
  smtp_port?: number;
  smtp_username?: string;
  smtp_password?: string;
  smtp_from_email?: string;
  smtp_use_tls?: boolean;
  smtp_sender_name?: string;
}

export interface ProvisionSchoolResponse {
  tenant_id: string;
  status: string;
  message?: string;
  school_id?: number | null;
  admin_username?: string | null;
  admin_password?: string | null;
}

// ============================================================================
// Dashboard Types
// ============================================================================

export interface KPICard {
  label: string;
  value: number | string;
  trend?: number; // percentage change
  trendLabel?: string;
  icon?: string;
}

export interface BoardBreakdown {
  board: BoardType | string;
  count: number;
  percent: number;
}

export interface RecentActivityEvent {
  id: string;
  timestamp: string; // ISO 8601
  actor: string;
  action: string;
  detail: string;
  severity: 'info' | 'warning' | 'error';
  tenantId?: string;
  schoolName?: string;
}

// Synced with views.py DashboardKPIView response — do not add fields not returned by backend
export interface DashboardData {
  totalSchools: number;
  activeSchools: number;
  totalStudents: number;
  activeStudents?: number;
  inactiveStudents?: number;
  totalStaff: number;
  mrr: { current: number; previous: number; trend: number };
  alertCount: number;
  overdueCount?: number;
  blockedCount?: number;
  boardBreakdown: BoardBreakdown[];
  trends: {
    students: number; // percentage
    mrr: number; // percentage
  };
  recentEvents?: RecentActivityEvent[];
  stateBreakdown?: Array<{ state: string; code: string; count: number; students: number }>;
  planBreakdown?: Array<{ plan: string; count: number; mrr: number; students: number }>;
  // Raw API fields (snake_case from backend)
  suspended_schools_count?: number;  // Fix #17 – removed active_schools_count, new_schools_today, api_uptime_percent (dead fields)
  outstanding_amount?: number;
  gstCollected?: number;
}

// ============================================================================
// Billing Types
// ============================================================================

export type InvoiceStatus = 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';

export type InvoicePaymentMethod =
  | 'bank_transfer'
  | 'upi'
  | 'cheque'
  | 'cash'
  | 'razorpay'
  | 'stripe'
  | 'adjustment'
  | 'other';

export interface InvoicePayment {
  id: string;
  amount: number;
  paid_on: string;
  method: InvoicePaymentMethod;
  reference_no?: string;
  notes?: string;
  received_by_username?: string;
  created_at?: string;
  receipt_number?: string | null;
  /** Set when the entry was wrong or the money went back. It stays in the list and no longer counts. */
  reversed_at?: string | null;
  reversed_by_username?: string;
  reversal_reason?: string;
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unit_price: number;
  sac_code: string;
  amount: number;
  gst_percent?: number;
  gst_amount?: number;
}

export interface TaxBreakdown {
  subtotal: number;
  igst?: number;
  cgst?: number;
  sgst?: number;
  total_tax: number;
  grand_total: number;
  gst_percent?: number;
  amount_in_words: string;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  school_name: string;
  tenant_id: string;
  invoice_date: string; // ISO date
  due_date: string; // ISO date
  status: InvoiceStatus;
  
  // Seller info
  seller_name: string;
  seller_gstin: string;
  seller_state: string;
  seller_address?: string;
  
  // Buyer info
  buyer_name: string;
  /** The school's office or principal email, for sending the invoice. */
  buyer_email?: string;
  buyer_gstin: string;
  buyer_state: string;
  buyer_address?: string;
  plan_code?: string;
  /** The days this invoice pays for. */
  period_start?: string | null;
  period_end?: string | null;
  cancel_reason?: string;
  days_overdue?: number;
  
  // Line items
  line_items: InvoiceLineItem[];
  tax_breakdown: TaxBreakdown;
  
  // Metadata
  notes?: string;
  terms_conditions?: string;
  reverse_charge?: boolean;
  created_at?: string;
  updated_at?: string;

  // Partial-payment ledger
  paid_amount?: number;
  due_amount?: number;
  last_payment_on?: string | null;
  payments?: InvoicePayment[];
}

/** Who was really told about an invoice or a reminder. */
export interface Delivery { told: number; emailed: string[]; email_error: string }
export type DeliveredInvoice = Invoice & { delivery?: Delivery | null };

/** The next invoice of a school, worked out from its plan and what it has already been invoiced for. */
export interface InvoiceSuggestion {
  plan_code: string;
  cycle_label: string;
  line: { description: string; sac_code: string; quantity: number; unit_price: number; months: number } | null;
  period_start: string | null;
  period_end: string | null;
  buyer: { name: string; gstin: string; state: string; state_code: string; email: string; address: string };
  gst_percent: number;
  same_state: boolean;
  seller_state: string;
  seller_state_code: string;
  due_date: string;
  terms: string;
  gst_registered: boolean;
  missing_details: string[];
  unpaid: number;
}

export interface SchoolDue {
  tenant_id: string;
  school_name: string;
  status: string;
  due_amount: number;
  overdue_amount: number;
  invoices: number;
  overdue_invoices: number;
  due_date: string;
  days_overdue: number;
  level: 'overdue' | 'soon' | 'later';
}
export interface SchoolRenewal { tenant_id: string; school_name: string; plan: string; next_bill_on: string; amount: number; first: boolean }
export interface PaymentsDueData { owing: SchoolDue[]; renewals: SchoolRenewal[] }

/** eSkoolia's own details and the look of its invoices and receipts. */
export interface BillingFormat {
  company_name: string; address: string; state: string; gst_registered: boolean; gstin: string; pan: string; email: string; phone: string; website: string;
  logo_url: string; template: 'modern' | 'classic' | 'compact'; accent_color: string; invoice_prefix: string; receipt_prefix: string;
  terms: string; footer_note: string; signatory_name: string; signatory_title: string;
  account_name: string; bank_name: string; account_number: string; ifsc: string; upi_id: string; payment_note: string; notice_days: number;
  missing_details: string[];
}

export interface MrrData {
  current_mrr: number;
  previous_mrr: number;
  gst_collected: number;
  outstanding_amount: number;
  at_risk_amount: number;
  trend_percent: number;
  // Extended metrics
  gst_igst?: number;
  gst_cgst_sgst?: number;
  gst_trend_percent?: number;
  gst_month_label?: string;
  outstanding_count?: number;
  outstanding_avg_overdue_days?: number;
  invoices_ytd?: number;
  invoices_paid?: number;
  fiscal_year_label?: string;
  mrr_series?: number[];
  gst_series?: number[];
  outstanding_series?: number[];
  invoices_series?: number[];
  seller_gstin?: string;
  seller_state?: string;
  seller_address?: string;
  seller_name?: string;
  payment_details?: string;
  /** What must be filled in under "Invoice & receipt format" before an invoice can be sent. */
  missing_details?: string[];
  overdue_count?: number;
}

export interface SubscriptionPlan {
  code: string;
  name: string;
  price_inr: number;
  billing_cycle: string;
  popular: boolean;
  description: string;
  features: string[];
  sort_order?: number;
  sac_code?: string;
  // Capacity defaults (used by the Schools UI to auto-fill section 07)
  default_student_seats?: number;
  default_staff_seats?: number;
  default_storage_gb?: number;
  default_trial_days?: number;
  allowed_billing_cycles?: TenantBillingCycle[];
  default_billing_cycle?: TenantBillingCycle;
}

export interface PlansCatalog {
  plans: SubscriptionPlan[];
  gst_percent: number;
  sac_code: string;
  sac_description: string;
  currency: string;
  allowed_billing_cycles?: TenantBillingCycle[];
}

export interface BillingMetrics {
  mrr: MrrData;
  invoices: {
    total_count: number;
    paid_count: number;
    sent_count: number;
    overdue_count: number;
  };
}

// ============================================================================
// Audit Types
// ============================================================================

export type AuditAction =
  | 'school.provision'
  | 'school.update'
  | 'school.archive'
  | 'plan.upgrade'
  | 'plan.downgrade'
  | 'invoice.generated'
  | 'invoice.sent'
  | 'invoice.overdue'
  | 'auth.login'
  | 'auth.logout'
  | 'auth.impersonate'
  | 'api_key.rotate'
  | 'backup.complete'
  | 'migration.start'
  | 'migration.complete'
  | 'migration.rollback'
  | 'policy.updated';

export type AuditSeverity = 'info' | 'warning' | 'critical';

export interface AuditEvent {
  id: string;
  timestamp: string; // ISO 8601
  actor: string;
  actor_ip: string;
  action: AuditAction;
  detail: string;
  severity: AuditSeverity;
  tenant_id?: string;
  school_name?: string;
  affected_fields?: string[];
  before_values?: Record<string, any>;
  after_values?: Record<string, any>;
  status: 'success' | 'partial' | 'failed';
  error_message?: string;
}

// ============================================================================
// Policy Types
// ============================================================================

export type PolicyCategory = 'security' | 'data_isolation' | 'billing' | 'system';

export interface GlobalPolicy {
  id: string;
  key: string; // e.g., 'password.min_length', 'gst.rate'
  category: PolicyCategory;
  description: string;
  value: string | number | boolean;
  value_type: 'string' | 'number' | 'boolean';
  is_toggle: boolean;
  is_overridable: boolean;
  default_value?: string | number | boolean;
  created_at?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface PolicyGroup {
  category: PolicyCategory;
  label: string;
  description: string;
  policies: GlobalPolicy[];
}

export interface UpdatePoliciesRequest {
  [key: string]: string | number | boolean;
}

// ============================================================================
// Feature Flag Types
// ============================================================================

export interface FeatureFlag {
  id: string;
  key: string;
  enabled: boolean;
  tenant_id?: string;
  school_id?: string;
  config?: Record<string, any>;
}

// ============================================================================
// Search & Filter Types
// ============================================================================

export interface SchoolFilters {
  status?: SchoolStatus;
  board?: BoardType;
  plan?: PlanType;
  region?: RegionType;
  state?: string;
  search?: string;
  page?: number;
  page_size?: number;
  health_flag?: string;
  /** Names and details only, without counting the students and staff of every school. */
  brief?: boolean;
}

export interface AuditFilters {
  search?: string;
  actor?: string;
  action?: AuditAction;
  tenant_id?: string;
  severity?: AuditSeverity;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export interface InvoiceFilters {
  /** "due" is everything still to be paid, overdue or not. */
  status?: InvoiceStatus | 'due';
  /** An invoice, receipt or reference number, or a school. */
  search?: string;
  school_name?: string;
  tenant_id?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

// ============================================================================
// Component State Types
// ============================================================================

export interface LoadingState {
  isLoading: boolean;
  error: string | null;
}

export interface FormState {
  isDirty: boolean;
  isSubmitting: boolean;
  errors: Record<string, string>;
  successMessage: string | null;
}

export interface TableState {
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  page: number;
  pageSize: number;
  filters: Record<string, any>;
}
