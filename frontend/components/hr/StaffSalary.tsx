"use client";

/** The salary structure set at onboarding, and the bank account it goes to. */
import { salaryLines, type PayLine } from "@/lib/staff-pay";
import { Landmark } from "lucide-react";
import { ProCard, ProHidden, ProRow, ProRows } from "@/components/common/ProfilePanel";
import { Card, quiet, rowStyle } from "./staffProfileParts";

const text = (v: unknown) => String(v ?? "").trim();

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
  if (person.private_hidden) return <ProHidden />;
  const { earnings, deductions, gross, net } = salaryLines(person);
  return (
    <div className="pro-grid">
      <Card title="Earnings each month" empty={!earnings.length && "No salary has been entered yet."}>
        <Lines lines={earnings} total="Gross" value={gross} />
      </Card>
      {gross > 0 && (
        <Card title="Usual deductions">
          <Lines lines={deductions} total="Take-home" value={net} />
          <div style={quiet}>Worked out from the salary set when joining. The payslip shows what was really paid.</div>
        </Card>
      )}
      <ProCard title="Bank account" icon={Landmark}>
        <p className="pro-note">Seen only by this person and the office.</p>
        <ProRows>
          <ProRow label="Account holder">{text(person.bank_account_name)}</ProRow>
          <ProRow label="Account number">{text(person.bank_account_no)}</ProRow>
          <ProRow label="Bank name">{text(person.bank_name)}</ProRow>
          <ProRow label="Branch">{text(person.bank_branch)}</ProRow>
          <ProRow label="IFSC">{text(person.ifsc_code)}</ProRow>
          <ProRow label="Paid by">{text(person.salary_mode)}</ProRow>
        </ProRows>
      </ProCard>
    </div>
  );
}
