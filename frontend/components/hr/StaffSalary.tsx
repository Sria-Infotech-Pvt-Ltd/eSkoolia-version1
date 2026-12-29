"use client";

/** The salary structure set at onboarding, and the bank account it goes to. */
import { salaryLines, type PayLine } from "@/lib/staff-pay";
import { Card, Field, GRID, cardStyle, quiet, rowStyle } from "./staffProfileParts";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function Lines({ lines, total, value }: { lines: PayLine[]; total: string; value: number }) {
  return (
    <>
      {lines.map((l, i) => <div key={i} style={rowStyle}><span>{l.label}</span><span>{rupees(l.amount)}</span></div>)}
      <div style={{ ...rowStyle, borderBottom: "none", fontWeight: 700 }}><span>{total}</span><span>{rupees(value)}</span></div>
    </>
  );
}

export function StaffSalary({ person }: { person: Record<string, unknown> }) {
  const { earnings, deductions, gross, net } = salaryLines(person);
  return (
    <>
      <Card title="Earnings each month" empty={!earnings.length && "No salary has been entered yet."}>
        <Lines lines={earnings} total="Gross" value={gross} />
      </Card>
      {gross > 0 && (
        <Card title="Usual deductions">
          <Lines lines={deductions} total="Take-home" value={net} />
          <div style={quiet}>Worked out from the salary set when joining. The payslip shows what was really paid.</div>
        </Card>
      )}
      <div style={{ ...cardStyle, borderColor: "var(--danger-soft)" }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 14.5, fontWeight: 650, color: "var(--ink-1)" }}>
          Bank account <span style={{ ...quiet, fontWeight: 400 }}>· seen only by this person and the office</span>
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: GRID, gap: "16px 20px" }}>
          <Field label="Account Holder" value={person.bank_account_name} />
          <Field label="Account Number" value={person.bank_account_no} />
          <Field label="Bank Name" value={person.bank_name} />
          <Field label="Branch" value={person.bank_branch} />
          <Field label="IFSC" value={person.ifsc_code} />
          <Field label="Paid" value={person.salary_mode} />
        </div>
      </div>
    </>
  );
}
