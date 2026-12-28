export type ReportDefinition = {
  key: string;
  title: string;
  endpoint: string;
  columns?: { key: string; label: string }[];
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

const DEFAULT_REPORT_FILTERS: ReportFilterField[] = [
  { key: "keyword", label: "Keyword", type: "text", placeholder: "Search" },
  { key: "start_date", label: "Start Date", type: "date" },
  { key: "end_date", label: "End Date", type: "date" },
];

const CLASS_SECTION_STUDENT_FILTERS: ReportFilterField[] = [
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  ...DEFAULT_REPORT_FILTERS,
];

const EXAM_SCOPE_FILTERS: ReportFilterField[] = [
  selectLookup("exam_term_id", "Exam", "exams"),
  selectLookup("class_id", "Class", "classes"),
  selectLookup("section_id", "Section", "sections", ["class_id"]),
  selectLookup("student_id", "Student", "students", ["class_id", "section_id"]),
  selectLookup("subject_id", "Subject", "subjects"),
  ...DEFAULT_REPORT_FILTERS,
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
  ...DEFAULT_REPORT_FILTERS,
];

const REPORTS: Record<string, ReportDefinition> = {
  student: {
    key: "student",
    title: "Student Report",
    endpoint: "/api/v1/reports/student/",
    filterFields: CLASS_SECTION_STUDENT_FILTERS,
  },
  exam: {
    key: "exam",
    title: "Exam Report",
    endpoint: "/api/v1/reports/exam/",
    filterFields: EXAM_SCOPE_FILTERS,
  },
  staff: {
    key: "staff",
    title: "Staff Report",
    endpoint: "/api/v1/reports/staff/",
    filterFields: STAFF_FILTERS,
  },
  fees: {
    key: "fees",
    title: "Fees Report",
    endpoint: "/api/v1/reports/fees/",
    filterFields: CLASS_SECTION_STUDENT_FILTERS,
  },
  accounts: {
    key: "accounts",
    title: "Accounts Report",
    endpoint: "/api/v1/reports/accounts/",
    filterFields: DEFAULT_REPORT_FILTERS,
  },
  "accounts/fee-collection": {
    key: "accounts/fee-collection",
    title: "Accounts Fee Collection",
    endpoint: "/api/v1/reports/accounts/fee-collection/",
    filterFields: CLASS_SECTION_STUDENT_FILTERS,
  },
  "accounts/expense": {
    key: "accounts/expense",
    title: "Accounts Expense",
    endpoint: "/api/v1/reports/accounts/expense/",
    filterFields: DEFAULT_REPORT_FILTERS,
  },
  "students/list": {
    key: "students/list",
    title: "Students List",
    endpoint: "/api/v1/reports/students/list/",
    filterFields: CLASS_SECTION_STUDENT_FILTERS,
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
    filterFields: EXAM_SCOPE_FILTERS,
  },
  "library/issue-return": {
    key: "library/issue-return",
    title: "Library Issue Return",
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
          { value: "staff", label: "Staff" },
        ],
      },
      ...DEFAULT_REPORT_FILTERS,
    ],
  },
  "academic/class-performance": {
    key: "academic/class-performance",
    title: "Academic Class Performance",
    endpoint: "/api/v1/reports/academic/class-performance/",
    filterFields: [
      selectLookup("exam_term_id", "Exam", "exams"),
      selectLookup("class_id", "Class", "classes"),
      selectLookup("section_id", "Section", "sections", ["class_id"]),
      selectLookup("subject_id", "Subject", "subjects"),
      ...DEFAULT_REPORT_FILTERS,
    ],
  },
  "hr/staff-attendance": {
    key: "hr/staff-attendance",
    title: "HR Staff Attendance",
    endpoint: "/api/v1/reports/hr/staff-attendance/",
    filterFields: STAFF_FILTERS,
  },
  "transport/student": {
    key: "transport/student",
    title: "Transport Student",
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
      ...DEFAULT_REPORT_FILTERS,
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

/**
 * All "module/report"-keyed definitions (excludes the handful of legacy
 * single-segment aliases like "fees"/"staff" that duplicate a properly-keyed
 * entry and don't fit the /reports/[module]/[report] route shape).
 * Used by the Reports hub page to render a real index instead of a
 * hardcoded/stale list.
 */
export function getGroupedReportDefinitions(): Record<string, ReportDefinition[]> {
  const groups: Record<string, ReportDefinition[]> = {};
  for (const definition of Object.values(REPORTS)) {
    if (!definition.key.includes("/")) continue;
    const [module] = definition.key.split("/");
    if (!module) continue;
    (groups[module] ||= []).push(definition);
  }
  return groups;
}
