"use client";

/** What the school has bought from eSkoolia, until when it is paid, what is still to pay and how, and every invoice and receipt. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, MessageCircle, Printer } from "lucide-react";
import { ErpPage, ErpStat } from "@/components/common/ErpPage";
import { fetchMyPlan, longDay, myInvoicePdf, myReceiptPdf, rupees, type MyPlan, type PlanInvoice } from "@/lib/plan-api";
import { downloadPdf, printPdf } from "@/lib/pdf";

const BADGE: Record<string, [string, string]> = {
  paid: ["ok", "Paid"], overdue: ["bad", "Overdue"], partial: ["warn", "Partly paid"], partially_paid: ["warn", "Partly paid"], sent: ["warn", "To be paid"], due: ["warn", "To be paid"], cancelled: ["info", "Cancelled"],
};
const words = (error: unknown, fallback: string) => (error instanceof Error && error.message) || fallback;
const between = (start: string | null, end: string | null) => (start && end ? `${longDay(start)} to ${longDay(end)}` : longDay(start ?? end));

export function PlanPanel() {
  const [data, setData] = useState<MyPlan | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    fetchMyPlan().then(setData).catch((reason) => setError(words(reason, "Could not load your plan.")));
  }, []);
  useEffect(load, [load]);

  const page = (content: React.ReactNode) => (
    <ErpPage title="Plan and" accent="billing" sub="Your eSkoolia plan, what is paid until when, and every invoice and receipt."
      actions={<Link href="/connect" className="erp-btn"><MessageCircle size={14} aria-hidden="true" /> Connect with eSkoolia</Link>}>{content}</ErpPage>
  );
  if (error) return page(<div className="erp-empty" role="alert"><strong>{error}</strong><button type="button" className="erp-btn" onClick={load}>Try again</button></div>);
  if (!data) return page(<p className="msg-quiet">Loading…</p>);

  const { plan, next_due: due, pay_to: pay } = data;
  const bank: [string, string][] = ([["Account name", pay.account_name], ["Bank", pay.bank_name], ["Account number", pay.account_number], ["IFSC", pay.ifsc], ["UPI", pay.upi_id]] as [string, string][]).filter(([, value]) => value);
  const facts: [string, React.ReactNode][] = ([
    ["Plan", plan.name],
    ["Price", plan.price ? <>{rupees(plan.price)} {plan.cycle_label.toLowerCase()}{plan.gst_percent > 0 && plan.price_with_gst ? <> + {Number(plan.gst_percent)}% GST = <strong>{rupees(plan.price_with_gst)}</strong></> : null}</> : "As agreed with eSkoolia"],
    ["Started on", longDay(data.started_on)],
    ["Go-live date", longDay(data.go_live_date)],
    ["Free trial until", longDay(data.trial_ends_at)],
    ["Paid period", data.paid_period && between(data.paid_period.start, data.paid_period.end)],
    ...data.limits.map((one) => [one.name, one.used === null ? (one.limit ? `Up to ${one.limit}` : "No limit") : `${one.used.toLocaleString("en-IN")}${one.limit ? ` of ${one.limit.toLocaleString("en-IN")}` : " (no limit)"}`] as [string, string]),
    ["Includes", plan.features.length ? plan.features.join(", ") : ""],
  ] as [string, React.ReactNode][]).filter(([, value]) => value);

  return page(
    <>
      <section className="erp-stats">
        <ErpStat label="Your plan" value={plan.name || "Not set"} hint={data.in_trial ? `Free trial until ${longDay(data.trial_ends_at)}` : `Billed ${plan.cycle_label.toLowerCase()}`} />
        <ErpStat label="Billed until" value={data.paid_period ? longDay(data.paid_period.end) : "Not billed yet"} hint={data.next_bill_on ? `Next invoice from ${longDay(data.next_bill_on)}` : undefined} />
        <ErpStat label="To be paid" value={rupees(data.outstanding)} attention={data.outstanding > 0} hint={due ? `Due by ${longDay(due.due_date)}` : "Everything is paid"} />
        <ErpStat label="Overdue" value={rupees(data.overdue)} attention={data.overdue > 0} hint={due && due.days_overdue > 0 ? `Late by ${due.days_overdue} day${due.days_overdue === 1 ? "" : "s"}` : "Nothing is late"} />
      </section>

      {due && (
        <section className="erp-panel erp-panel--pad plan-pay" data-late={due.days_overdue > 0 || undefined} aria-label="Pay eSkoolia">
          <div>
            <h2>Pay {rupees(due.due_amount)} for invoice {due.invoice_number}</h2>
            <p>{due.days_overdue > 0 ? `This was due on ${longDay(due.due_date)}.` : `Please pay by ${longDay(due.due_date)}.`} Write the invoice number with the payment. Once eSkoolia has the money, the receipt appears below.</p>
            {bank.length > 0 ? <dl className="plan-facts">{bank.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> : <p>Write to eSkoolia for the bank details.</p>}
            {pay.note && <p>{pay.note}</p>}
          </div>
          <div className="plan-pay__do">
            {due.upi_link && <a className="erp-btn erp-btn--primary plan-pay__upi" href={due.upi_link}>Pay by UPI on this phone</a>}
            <FileButtons invoice={due} wide />
            <Link className="erp-btn" href={`/connect?invoice=${due.id}&number=${encodeURIComponent(due.invoice_number)}`}>Tell eSkoolia you have paid</Link>
            {due.upi_link && <small>The invoice has a QR code to scan with any UPI app.</small>}
          </div>
        </section>
      )}

      <section className="plan-part" aria-label="Plan details"><h2>Plan details</h2>
        <div className="erp-panel erp-panel--pad">{plan.description && <p>{plan.description}</p>}<dl className="plan-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></div>
      </section>

      <section className="plan-part" aria-label="Invoices"><h2>Invoices</h2>
        {!data.invoices.length ? <div className="erp-empty"><strong>No invoices yet</strong>They appear here as soon as eSkoolia sends one.</div> : (
          <div className="erp-table-wrap"><table className="erp-table">
            <thead><tr><th>Invoice</th><th>For</th><th>Due date</th><th className="is-number">Total</th><th className="is-number">Still to pay</th><th>Status</th><th>File</th></tr></thead>
            <tbody>{data.invoices.map((one) => {
              const [tone, label] = BADGE[one.status] ?? ["info", one.status];
              return (
                <tr key={one.id}>
                  <td><strong>{one.invoice_number}</strong><br /><small>{longDay(one.invoice_date)}</small></td>
                  <td>{one.what}{one.period_start && <><br /><small>{between(one.period_start, one.period_end)}</small></>}</td>
                  <td>{longDay(one.due_date)}</td>
                  <td className="is-number">{rupees(one.total)}</td>
                  <td className="is-number">{one.due_amount > 0 ? rupees(one.due_amount) : "0"}</td>
                  <td><span className={`erp-badge erp-badge--${tone}`}>{label}</span></td>
                  <td><FileButtons invoice={one} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>

      <section className="plan-part" aria-label="Receipts"><h2>Receipts</h2>
        {!data.receipts.length ? <div className="erp-empty"><strong>No receipts yet</strong>Each payment eSkoolia records gets its receipt here.</div> : (
          <div className="erp-table-wrap"><table className="erp-table">
            <thead><tr><th>Receipt</th><th>Paid on</th><th>Invoice</th><th>Paid by</th><th className="is-number">Amount</th><th>File</th></tr></thead>
            <tbody>{data.receipts.map((one) => (
              <tr key={one.id}>
                <td><strong>{one.receipt_number}</strong>{one.reversed && <><br /><span className="erp-badge erp-badge--bad" title={one.reversal_reason}>Cancelled</span></>}</td>
                <td>{longDay(one.paid_on)}</td>
                <td>{one.invoice_number}</td>
                <td>{one.method}{one.reference_no && <><br /><small>{one.reference_no}</small></>}</td>
                <td className="is-number">{rupees(one.amount)}</td>
                <td><Files path={myReceiptPdf(one.id)} name={one.receipt_number || "receipt"} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>,
  );
}

const FileButtons = ({ invoice, wide }: { invoice: PlanInvoice; wide?: boolean }) => <Files path={myInvoicePdf(invoice.id)} name={invoice.invoice_number} wide={wide} />;

/** Download and print the same PDF the server makes. */
function Files({ path, name, wide }: { path: string; name: string; wide?: boolean }) {
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState("");
  const run = async (what: "download" | "print") => {
    setBusy(what);
    setFailed("");
    try {
      await (what === "download" ? downloadPdf(path, name) : printPdf(`${path}?show=1`));
    } catch (reason) {
      setFailed(words(reason, "The file could not be made."));
    } finally {
      setBusy("");
    }
  };
  return (
    <span className="plan-files">
      {([["download", "Download", Download], ["print", "Print", Printer]] as const).map(([what, label, Icon]) => (
        <button key={what} type="button" className={wide ? "erp-btn" : "erp-btn erp-btn--small"} disabled={!!busy} aria-label={`${label} ${name}`} onClick={() => void run(what)}>
          {busy === what ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Icon size={13} aria-hidden="true" />} {label}
        </button>
      ))}
      {failed && <span role="alert" className="sb-error">{failed}</span>}
    </span>
  );
}
