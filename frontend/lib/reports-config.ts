export type ReportDefinition = {
  key: string;
  title: string;
  endpoint: string;
  filterFields?: ReportFilterField[];
};

export type ReportFilterField = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  placeholder?: string;
  options?: { value: string; label: string }[];
  source?:
    | "classes"
    | "sections"
    | "students"
    | "subjects"
    | "exams"
    | "departments"
    | "designations"
    | "staff"
    | "routes"
    | "vehicles"
    | "books"
    | "categories"
    | "suppliers"
    | "incidents";
  dependsOn?: string[];
};

const selectLookup = (
  key: string,
  label: string,
  source: NonNullable<ReportFilterField["source"]>,
  dependsOn?: string[],
): ReportFilterField => ({
  key,
  label,
  type: "select",
  source,
  dependsOn,
});

const KEYWORD_FILTER: ReportFilterField = { key: "keyword", label: "Keyword", type: "text", placeholder: "Search" };

const DEFAULT_REPORT_FILTERS: ReportFilterField[] = [
  KEYWORD_FILTER,
  { key: "start_date", label: "Start Date", type: "date" },
  { key: "end_date", label: "End Date", type: "date" },
];

const CLASS_SECTION_STUDENT_FILTERS: ReportFilterField[] = [
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  ...DEFAULT_REPORT_FILTERS,
];

const FEE_COLLECTION_FILTERS: ReportFilterField[] = [
  ...CLASS_SECTION_STUDENT_FILTERS,
  {
    key: "method",
    label: "Paid By",
    type: "select",
    options: [
      { value: "", label: "All" },
      { value: "cash", label: "Cash" },
      { value: "bank", label: "Bank Transfer" },
      { value: "online", label: "Online Gateway" },
      { value: "wallet", label: "Wallet" },
      { value: "cheque", label: "Cheque" },
    ],
  },
  {
    key: "status",
    label: "Payment Status",
    type: "select",
    options: [
      { value: "posted", label: "Received" },
      { value: "pending_clearance", label: "Pending Clearance" },
      { value: "pending_reconciliation", label: "Pending Reconciliation" },
      { value: "pending_verification", label: "Pending Verification" },
      { value: "bounced", label: "Bounced" },
      { value: "reversed", label: "Reversed" },
    ],
  },
];

/** For lists of what is true today: they have no date to filter by. */
const STUDENT_LIST_FILTERS: ReportFilterField[] = [
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  {
    key: "gender",
    label: "Gender",
    type: "select",
    options: [
      { value: "", label: "All" },
      { value: "male", label: "Male" },
      { value: "female", label: "Female" },
      { value: "other", label: "Other" },
    ],
  },
  {
    key: "status",
    label: "Status",
    type: "select",
    options: [
      { value: "active", label: "Studying here" },
      { value: "left", label: "Left the school" },
      { value: "inactive", label: "Inactive" },
      { value: "all", label: "Everyone" },
    ],
  },
  KEYWORD_FILTER,
];

const RESULT_SUMMARY_FILTERS: ReportFilterField[] = [
  selectLookup("exam_term_id", "Exam", "exams"),
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  KEYWORD_FILTER,
];

const EXAM_SCOPE_FILTERS: ReportFilterField[] = [
  selectLookup("exam_term_id", "Exam", "exams"),
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  selectLookup("subject_id", "Subject", "subjects"),
  KEYWORD_FILTER,
];

const STAFF_FILTERS: ReportFilterField[] = [
  selectLookup("department_id", "Department", "departments"),
  selectLookup("designation_id", "Designation", "designations", ["department_id"]),
  selectLookup("staff_id", "Staff", "staff", ["department_id", "designation_id"]),
  {
    key: "attendance_type",
    label: "Attendance Type",
    type: "select",
    options: [
      { value: "", label: "All" },
      { value: "P", label: "Present" },
      { value: "A", label: "Absent" },
      { value: "L", label: "Leave" },
      { value: "F", label: "Half Day" },
      { value: "H", label: "Holiday" },
    ],
  },
  ...DEFAULT_REPORT_FILTERS,
];

const TRANSPORT_FILTERS: ReportFilterField[] = [
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("route_id", "Route", "routes"),
  selectLookup("vehicle_id", "Vehicle", "vehicles", ["route_id"]),
  KEYWORD_FILTER,
];

const REPORTS: Record<string, ReportDefinition> = {
  "accounts/fee-collection": {
    key: "accounts/fee-collection",
    title: "Fee Collection",
    endpoint: "/api/v1/reports/accounts/fee-collection/",
    filterFields: FEE_COLLECTION_FILTERS,
  },
  "accounts/expense": {
    key: "accounts/expense",
    title: "Expenses",
    endpoint: "/api/v1/reports/accounts/expense/",
    filterFields: DEFAULT_REPORT_FILTERS,
  },
  "students/list": {
    key: "students/list",
    title: "Student List",
    endpoint: "/api/v1/reports/students/list/",
    filterFields: STUDENT_LIST_FILTERS,
  },
  "students/attendance": {
    key: "students/attendance",
    title: "Student Attendance",
    endpoint: "/api/v1/reports/students/attendance/",
    filterFields: [
      selectLookup("class_id", "Class", "classes"),
      selectLookup("section_id", "Section", "sections", ["class_id"]),
      selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
      {
        key: "attendance_type",
        label: "Attendance Type",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "P", label: "Present" },
          { value: "A", label: "Absent" },
          { value: "L", label: "Late" },
          { value: "F", label: "Half Day" },
          { value: "H", label: "Holiday" },
        ],
      },
      ...DEFAULT_REPORT_FILTERS,
    ],
  },
  "examination/marks": {
    key: "examination/marks",
    title: "Examination Marks",
    endpoint: "/api/v1/reports/examination/marks/",
    filterFields: EXAM_SCOPE_FILTERS,
  },
  "examination/result-summary": {
    key: "examination/result-summary",
    title: "Exam Result Summary",
    endpoint: "/api/v1/reports/examination/result-summary/",
    filterFields: RESULT_SUMMARY_FILTERS,
  },
  "library/issue-return": {
    key: "library/issue-return",
    title: "Library Issue and Return",
    endpoint: "/api/v1/reports/library/issue-return/",
    filterFields: [
      selectLookup("book_id", "Book", "books"),
      {
        key: "status",
        label: "Status",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "issued", label: "Issued" },
          { value: "returned", label: "Returned" },
          { value: "lost", label: "Lost" },
        ],
      },
      {
        key: "member_type",
        label: "Member Type",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "student", label: "Student" },
          { value: "teacher", label: "Teacher" },
          { value: "staff", label: "Staff" },
        ],
      },
      ...DEFAULT_REPORT_FILTERS,
    ],
  },
  "academic/class-performance": {
    key: "academic/class-performance",
    title: "Class Performance",
    endpoint: "/api/v1/reports/academic/class-performance/",
    filterFields: [
      selectLookup("exam_term_id", "Exam", "exams"),
      selectLookup("class_id", "Class", "classes"),
      selectLookup("section_id", "Section", "sections", ["class_id"]),
      selectLookup("subject_id", "Subject", "subjects"),
      KEYWORD_FILTER,
    ],
  },
  "hr/staff-attendance": {
    key: "hr/staff-attendance",
    title: "Staff Attendance",
    endpoint: "/api/v1/reports/hr/staff-attendance/",
    filterFields: STAFF_FILTERS,
  },
  "transport/student": {
    key: "transport/student",
    title: "Students Using Transport",
    endpoint: "/api/v1/reports/transport/student/",
    filterFields: TRANSPORT_FILTERS,
  },
  "inventory/stock": {
    key: "inventory/stock",
    title: "Inventory Stock",
    endpoint: "/api/v1/reports/inventory/stock/",
    filterFields: [
      selectLookup("category_id", "Category", "categories"),
      selectLookup("supplier_id", "Supplier", "suppliers"),
      {
        key: "low_stock_only",
        label: "Low Stock Only",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "true", label: "Yes" },
          { value: "false", label: "No" },
        ],
      },
      KEYWORD_FILTER,
    ],
  },
  "behaviour/incidents": {
    key: "behaviour/incidents",
    title: "Behaviour Incidents",
    endpoint: "/api/v1/reports/behaviour/incidents/",
    filterFields: [
      selectLookup("incident_id", "Incident", "incidents"),
      selectLookup("class_id", "Class", "classes"),
      selectLookup("section_id", "Section", "sections", ["class_id"]),
      selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
      ...DEFAULT_REPORT_FILTERS,
    ],
  },
};

export function getReportDefinition(key: string): ReportDefinition | null {
  return REPORTS[key] || null;
}

/** Every report by module, for the Reports page. */
export function getGroupedReportDefinitions(): Record<string, ReportDefinition[]> {
  const groups: Record<string, ReportDefinition[]> = {};
  for (const definition of Object.values(REPORTS)) {
    const [module] = definition.key.split("/");
    if (!module) continue;
    (groups[module] ||= []).push(definition);
  }
  return groups;
}

/** The permission each report needs on the server (apps/reports/views.py, read_code). */
const REPORT_PERMISSIONS: Record<string, string | string[]> = {
  "students/list": "student_info.student_list",
  "students/attendance": "student_info.student_attendance",
  "examination/marks": "examination.marks_register",
  "examination/result-summary": ["examination.result_publish", "examination.merit_list"],
  "academic/class-performance": "examination.result_publish",
  "hr/staff-attendance": "human_resource.staff_attendance",
  "accounts/fee-collection": ["fees.fees_collection", "accounts.ledger_entries"],
  "accounts/expense": "accounts.ledger_entries",
  "library/issue-return": "library.reports",
  "transport/student": ["transport.student_report", "transport.report"],
  "inventory/stock": "inventory.item",
  "behaviour/incidents": "behaviour.assigned_incident",
};

export function getReportPermission(key: string): string | string[] | undefined {
  return REPORT_PERMISSIONS[key];
}
