export type ReportDefinition = {
  key: string;
  title: string;
  /** What this report answers, in one line: under its title and on the Reports page. */
  about: string;
  endpoint: string;
  filterFields: ReportFilterField[];
  /** What the search box looks at. */
  search?: string;
  /** The filters people use most. The others wait behind "More filters". */
  main: string[];
  /** Where the work behind this list is done. */
  work?: { label: string; path: string; permission?: string | string[] };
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

const KEYWORD_FILTER: ReportFilterField = { key: "keyword", label: "Search", type: "text", placeholder: "Name or admission no" };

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
      { value: "waiting", label: "Waiting to clear (all)" },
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

const FEES_DUE_FILTERS: ReportFilterField[] = [
  ...CLASS_SECTION_STUDENT_FILTERS,
  {
    key: "overdue",
    label: "Overdue for",
    type: "select",
    options: [
      { value: "", label: "Any time" },
      { value: "1-15", label: "1 to 15 days" },
      { value: "16-30", label: "16 to 30 days" },
      { value: "31+", label: "More than 30 days" },
      { value: "91+", label: "More than 90 days" },
    ],
  },
];

const EXAM_SCOPE_FILTERS: ReportFilterField[] = [
  selectLookup("exam_term_id", "Exam", "exams"),
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  selectLookup("subject_id", "Subject", "subjects"),
  {
    key: "result",
    label: "Result",
    type: "select",
    options: [
      { value: "", label: "All" },
      { value: "pass", label: "Passed" },
      { value: "fail", label: "Not passed" },
      { value: "absent", label: "Absent" },
    ],
  },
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
    title: "Fees Collection",
    about: "Money received, by student, class, method or day.",
    main: ["class_id", "method", "status"],
    work: { label: "Collection desk", path: "/fees/collection", permission: "fees.fees_collection" },
    endpoint: "/api/v1/reports/accounts/fee-collection/",
    filterFields: FEE_COLLECTION_FILTERS,
  },
  "accounts/fees-due": {
    key: "accounts/fees-due",
    title: "Fees Due",
    about: "Every fee past its due date, with what was paid and what is still owed.",
    search: "Student or fee type",
    main: ["class_id", "section_id", "overdue"],
    work: { label: "Send reminders", path: "/fees/dues-reminders", permission: "fees.fees_due" },
    endpoint: "/api/v1/reports/accounts/fees-due/",
    filterFields: FEES_DUE_FILTERS,
  },
  "accounts/expense": {
    key: "accounts/expense",
    title: "Expenses",
    about: "What the school spent, by account and month.",
    search: "Account, voucher or description",
    main: [],
    work: { label: "Ledger entries", path: "/finance/ledger", permission: "accounts.ledger_entries" },
    endpoint: "/api/v1/reports/accounts/expense/",
    filterFields: DEFAULT_REPORT_FILTERS,
  },
  "students/list": {
    key: "students/list",
    title: "Student List",
    about: "Who studies here, with guardian and phone.",
    main: ["class_id", "section_id", "status"],
    work: { label: "Manage students", path: "/students/list", permission: "student_info.student_list" },
    endpoint: "/api/v1/reports/students/list/",
    filterFields: STUDENT_LIST_FILTERS,
  },
  "students/medical": {
    key: "students/medical",
    title: "Medical Information",
    about: "Allergies, conditions, medicines and who to call, for class teachers, trips and the sick bay.",
    main: ["class_id", "section_id", "need"],
    work: { label: "Sick bay", path: "/students/sick-bay", permission: "student_info.sick_bay" },
    endpoint: "/api/v1/reports/students/medical/",
    filterFields: [
      ...CLASS_SECTION_STUDENT_FILTERS.filter((field) => ["class_id", "section_id", "student_id"].includes(field.key)),
      {
        key: "need",
        label: "With",
        type: "select",
        options: [
          { value: "", label: "Anything" },
          { value: "allergy", label: "Allergies" },
          { value: "medicine", label: "Medicines" },
          { value: "condition", label: "Medical conditions" },
        ],
      },
      KEYWORD_FILTER,
    ],
  },
  "students/attendance": {
    key: "students/attendance",
    title: "Student Attendance",
    about: "Who came, who was late and who was absent, with the attendance percentage.",
    main: ["class_id", "section_id", "attendance_type"],
    work: { label: "Mark attendance", path: "/attendance/student", permission: "student_info.student_attendance" },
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
    title: "Exam Result",
    about: "Marks and grades of every paper, by student, subject or class.",
    search: "Student, subject or exam",
    main: ["exam_term_id", "class_id", "subject_id"],
    endpoint: "/api/v1/reports/examination/marks/",
    filterFields: EXAM_SCOPE_FILTERS,
  },
  "examination/result-summary": {
    key: "examination/result-summary",
    title: "Exam Result Summary",
    about: "How many passed in each class and section.",
    search: "Class, section or exam",
    main: ["exam_term_id", "class_id", "section_id"],
    endpoint: "/api/v1/reports/examination/result-summary/",
    filterFields: RESULT_SUMMARY_FILTERS,
  },
  "library/issue-return": {
    key: "library/issue-return",
    title: "Library Issue",
    about: "Books out, returned, overdue and lost, with fines.",
    search: "Book, member or card no",
    main: ["status", "member_type"],
    work: { label: "Issue & return", path: "/library/issue-desk", permission: "library.book_issues" },
    endpoint: "/api/v1/reports/library/issue-return/",
    filterFields: [
      selectLookup("book_id", "Book", "books"),
      {
        key: "status",
        label: "Status",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "issued", label: "Out now" },
          { value: "overdue", label: "Overdue" },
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
    about: "Average marks of each class in each subject.",
    search: "Class, section or subject",
    main: ["exam_term_id", "class_id", "subject_id"],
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
    about: "Who worked, who was on leave and who was absent.",
    search: "Name or staff no",
    main: ["department_id", "attendance_type"],
    endpoint: "/api/v1/reports/hr/staff-attendance/",
    filterFields: STAFF_FILTERS,
  },
  "transport/student": {
    key: "transport/student",
    title: "Student Transport",
    about: "Who uses which route and vehicle.",
    search: "Student, route or vehicle",
    main: ["class_id", "route_id", "vehicle_id"],
    work: { label: "Transport", path: "/transport", permission: "transport" },
    endpoint: "/api/v1/reports/transport/student/",
    filterFields: TRANSPORT_FILTERS,
  },
  "inventory/stock": {
    key: "inventory/stock",
    title: "Inventory Stock",
    about: "What is in the store, what it is worth and what is running low.",
    search: "Item, code or category",
    main: ["category_id", "supplier_id", "low_stock_only"],
    endpoint: "/api/v1/reports/inventory/stock/",
    filterFields: [
      selectLookup("category_id", "Category", "categories"),
      selectLookup("supplier_id", "Supplier", "suppliers"),
      {
        key: "low_stock_only",
        label: "Stock",
        type: "select",
        options: [
          { value: "", label: "All" },
          { value: "true", label: "Running low" },
        ],
      },
      KEYWORD_FILTER,
    ],
  },
  "behaviour/incidents": {
    key: "behaviour/incidents",
    title: "Behaviour Incidents",
    about: "Good and bad points given to students.",
    search: "Student or incident",
    main: ["incident_id", "class_id"],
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
  "students/medical": "student_info.student_list",
  "students/attendance": "student_info.student_attendance",
  "examination/marks": "examination.marks_register",
  "examination/result-summary": ["examination.result_publish", "examination.merit_list"],
  "academic/class-performance": "examination.result_publish",
  "hr/staff-attendance": "human_resource.staff_attendance",
  "accounts/fee-collection": ["fees.fees_collection", "accounts.ledger_entries"],
  "accounts/fees-due": "fees.fees_due",
  "accounts/expense": "accounts.ledger_entries",
  "library/issue-return": "library.reports",
  "transport/student": ["transport.student_report", "transport.report"],
  "inventory/stock": "inventory.item",
  "behaviour/incidents": "behaviour.assigned_incident",
};

export function getReportPermission(key: string): string | string[] | undefined {
  return REPORT_PERMISSIONS[key];
}
