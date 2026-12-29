const amount = (value: unknown): number => {
  const n = parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
};

// Saved value first, then the onboarding form's *_input copy.
const part = (saved: unknown, input: unknown) =>
  saved !== undefined && saved !== null && String(saved).trim() !== "" ? amount(saved) : amount(input);

/**
 * Gross monthly = basic + HRA + DA + travel + medical + special + custom earnings, the same parts the
 * onboarding Payroll step adds up. The API sends them as strings, so each is converted before adding.
 */
export function grossMonthly(staff: object): number {
  const s = staff as Record<string, unknown>;
  let extra = s.custom_earnings;
  if (typeof extra === "string") {
    try { extra = JSON.parse(extra); } catch { extra = []; }
  }
  return ["hra", "da", "travel_allowance", "medical_allowance", "special_allowance"].reduce(
    (sum, key) => sum + part(s[key], s[`${key}_input`]),
    amount(s.basic_salary),
  ) + (Array.isArray(extra) ? extra.reduce((sum: number, row) => sum + amount(row?.amount), 0) : 0);
}

/** Employment type as entered at onboarding; older records only have contract_type. */
export function employmentType(staff: object): string {
  const s = staff as Record<string, unknown>;
  const typed = String(s.employment_type ?? "").trim();
  if (typed) return typed.toLowerCase() === "other" && s.employment_type_other ? String(s.employment_type_other) : typed;
  const contract = String(s.contract_type ?? "").trim();
  return contract ? contract.charAt(0).toUpperCase() + contract.slice(1) : "";
}

export interface PayLine { label: string; amount: number }

/** What onboarding takes off by law: 12% of basic for PF, ESI up to 21,000 gross, professional tax above 15,000. */
export function statutoryDeductions(basic: number, gross: number) {
  return { pf: Math.round(basic * 0.12), esi: gross <= 21000 ? Math.round(gross * 0.0075) : 0, pt: gross > 15000 ? 200 : 0 };
}

/** The salary set at onboarding, line by line. */
export function salaryLines(staff: object): { earnings: PayLine[]; deductions: PayLine[]; gross: number; net: number } {
  const s = staff as Record<string, unknown>;
  const extra = (value: unknown): PayLine[] => {
    let rows = value;
    if (typeof rows === "string") {
      try { rows = JSON.parse(rows); } catch { rows = []; }
    }
    return Array.isArray(rows) ? rows.map((r) => ({ label: String(r?.label ?? "Other"), amount: amount(r?.amount) })) : [];
  };
  const named = (key: string, label: string): PayLine => ({ label, amount: part(s[key], s[`${key}_input`]) });
  const basic = amount(s.basic_salary);
  const gross = grossMonthly(staff);
  const { pf, esi, pt } = statutoryDeductions(basic, gross);
  const kept = (lines: PayLine[]) => lines.filter((l) => l.amount > 0);
  const deductions = gross ? kept([
    { label: "Provident fund (PF)", amount: pf }, { label: "ESI", amount: esi }, { label: "Professional tax", amount: pt }, ...extra(s.custom_deductions),
  ]) : [];
  return {
    earnings: kept([
      { label: "Basic", amount: basic }, named("hra", "House rent (HRA)"), named("da", "Dearness (DA)"), named("travel_allowance", "Travel"),
      named("medical_allowance", "Medical"), named("special_allowance", "Special"), ...extra(s.custom_earnings),
    ]),
    deductions, gross, net: gross - deductions.reduce((sum, l) => sum + l.amount, 0),
  };
}
