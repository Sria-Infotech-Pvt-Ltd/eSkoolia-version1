"use client";

/** Is email and SMS really going out for this school, and the school's own SMS account. */
import { useCallback, useEffect, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";

interface DeliveryStatus {
  email: { ready: boolean; from: string; own_mailbox: boolean; sent: number; failed: number; waiting: number; last_sent_at: string | null; last_error: string };
  sms: { ready: boolean; company: string };
}
interface SmsField { key: string; label: string; hint: string; required: boolean; choices: string[]; default: string; lines: boolean }
interface SmsCompany { code: string; name: string; secret: string; note: string; fields: SmsField[] }
interface SmsAccount { provider?: string; options?: Record<string, string>; is_active?: boolean; has_token: boolean; companies?: SmsCompany[] }

const card = { marginTop: 20, border: "1px solid var(--bd)", borderRadius: 14, padding: "16px 18px", background: "var(--bg-1)" } as const;
const field = { border: "1px solid var(--bd-2)", borderRadius: 10, padding: "9px 11px", fontSize: 14, background: "var(--bg-1)", color: "var(--ink-1)", width: "100%" } as const;
const label = { display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--ink-2)" } as const;
const main = { background: "var(--pu)", color: "#fff", border: "none", borderRadius: 9, padding: "9px 16px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" } as const;
const plain = { ...main, background: "var(--bg-1)", color: "var(--ink-1)", border: "1px solid var(--bd-2)" } as const;
const send = (method: string, body?: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

function Light({ on, name, text }: { on: boolean; name: string; text: string }) {
  return (
    <div style={{ display: "flex", gap: 9, alignItems: "baseline", fontSize: 13, color: "var(--ink-2)", padding: "4px 0" }}>
      <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "2px 9px", whiteSpace: "nowrap", color: on ? "var(--ok)" : "var(--danger)", background: on ? "var(--ok-soft)" : "var(--danger-soft)" }}>
        {name} {on ? "ready" : "not set up"}
      </span>
      <span>{text}</span>
    </div>
  );
}

/** `mailboxes` changes when a mailbox is added, switched or deleted, so the status is read again. */
export function MessageDeliveryCard({ mailboxes }: { mailboxes: string }) {
  const [status, setStatus] = useState<DeliveryStatus | null>(null);
  const [account, setAccount] = useState<SmsAccount>({ has_token: false });
  const [picked, setPicked] = useState("");
  const [token, setToken] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [delivery, sms] = await Promise.all([
        apiRequestWithRefresh<DeliveryStatus>("/api/v1/settings/smtp/delivery-status/"),
        apiRequestWithRefresh<SmsAccount>("/api/v1/settings/sms/"),
      ]);
      setStatus(delivery);
      setAccount(sms);
      setPicked(sms.provider ?? "");
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : "Could not check email and SMS." });
    }
  }, []);
  useEffect(() => { void load(); }, [load, mailboxes]);

  const run = async (job: () => Promise<string>) => {
    setBusy(true);
    setNote(null);
    try {
      const text = await job();
      await load();
      setNote({ ok: true, text });
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : "That did not work. Please try again." });
    } finally {
      setBusy(false);
    }
  };
  const post = (path: string, body?: unknown) => async () => (await apiRequestWithRefresh<{ message: string }>(path, send("POST", body))).message;
  const company = account.companies?.find((c) => c.code === picked);
  const saved = account.has_token && picked === account.provider;
  const value = (f: SmsField) => account.options?.[f.key] ?? f.default;
  const setValue = (key: string, text: string) => setAccount({ ...account, options: { ...account.options, [key]: text } });
  // The boxes of two companies can share a name (Sender ID), but never a value.
  const pick = (code: string) => {
    setPicked(code);
    setToken("");
    setAccount({ ...account, options: {} });
    if (code === account.provider) void load();
  };
  const saveSms = () => run(async () => {
    await apiRequestWithRefresh("/api/v1/settings/sms/", send("PUT", {
      provider: picked, options: Object.fromEntries((company?.fields ?? []).map((f) => [f.key, value(f)])), is_active: account.is_active ?? true, auth_token: token.trim(),
    }));
    setToken("");
    return "SMS account saved. Send a test SMS to check it.";
  });
  const removeSms = () => {
    if (confirm("Remove the SMS account? The school will not be able to send SMS.")) {
      void run(async () => { await apiRequestWithRefresh("/api/v1/settings/sms/", { method: "DELETE" }); return "SMS account removed."; });
    }
  };

  const email = status?.email;
  return (
    <>
      <section style={card} aria-label="Delivery status">
        <h2 style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-1)", margin: "0 0 8px" }}>Are messages going out?</h2>
        {!status && !note && <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>Checking…</p>}
        {email && (
          <>
            <Light on={email.ready} name="Email" text={email.ready ? `Sent from ${email.from || "the ERP mailbox"}${email.own_mailbox ? "" : " (shared ERP mailbox)"}` : "Add a mail server below. Until then login emails, reminders and receipts cannot be sent."} />
            <Light on={status.sms.ready} name="SMS" text={status.sms.ready ? `Sent through ${status.sms.company}` : "Add the school's SMS account below to send text messages."} />
            <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "8px 0 0" }}>
              Emails in the last 30 days: <strong>{email.sent}</strong> sent, <strong>{email.failed}</strong> failed, <strong>{email.waiting}</strong> waiting.
            </p>
            {email.last_error && <p style={{ fontSize: 12.5, color: "var(--danger)", margin: "6px 0 0" }}>Last problem: {email.last_error}</p>}
            {email.waiting > 0 && email.ready && (
              <button type="button" disabled={busy} onClick={() => void run(post("/api/v1/settings/smtp/send-waiting/"))} style={{ ...main, marginTop: 10 }}>Send waiting emails now</button>
            )}
          </>
        )}
      </section>

      <section style={card} aria-label="SMS account">
        <h2 style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-1)", margin: 0 }}>SMS account</h2>
        <p style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "4px 0 12px" }}>Text messages go through the school&rsquo;s own SMS company. Choose the company and copy the details from its website.</p>
        <form onSubmit={(e) => { e.preventDefault(); void saveSms(); }} autoComplete="off">
          <label style={{ ...label, maxWidth: 320 }}>SMS company
            <select required style={field} value={picked} onChange={(e) => pick(e.target.value)}>
              <option value="">Choose the company</option>
              {account.companies?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
          {company && (
            <>
              {company.note && <p style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "10px 0 0" }}>{company.note}</p>}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginTop: 12 }}>
                {company.fields.map((f) => {
                  const box = { required: f.required, style: field, value: value(f), placeholder: f.hint };
                  return (
                    <label key={f.key} style={f.lines ? { ...label, gridColumn: "1 / -1" } : label}>{f.label}{f.required ? "" : " (optional)"}
                      {f.choices.length > 0
                        ? <select style={field} value={value(f)} onChange={(e) => setValue(f.key, e.target.value)}>{f.choices.map((c) => <option key={c}>{c}</option>)}</select>
                        : f.lines
                          ? <textarea {...box} rows={5} onChange={(e) => setValue(f.key, e.target.value)} />
                          : <input {...box} onChange={(e) => setValue(f.key, e.target.value)} />}
                    </label>
                  );
                })}
                <label style={label}>{company.secret}
                  <input required={!saved} type="password" autoComplete="new-password" style={field} value={token} placeholder={saved ? "Saved. Leave empty to keep it" : ""} onChange={(e) => setToken(e.target.value)} />
                </label>
              </div>
              <label style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 13, color: "var(--ink-2)", margin: "12px 0" }}>
                <input type="checkbox" checked={account.is_active ?? true} onChange={(e) => setAccount({ ...account, is_active: e.target.checked })} /> Use this account to send SMS
              </label>
            </>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            {company && <button type="submit" disabled={busy} style={main}>Save SMS account</button>}
            {account.has_token && <button type="button" disabled={busy} onClick={removeSms} style={{ ...plain, color: "var(--danger)" }}>Remove</button>}
          </div>
        </form>
        {status?.sms.ready && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
            <input type="tel" aria-label="Mobile number for the test SMS" placeholder="Mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ ...field, width: 200 }} />
            <button type="button" disabled={busy || !phone.trim()} onClick={() => void run(post("/api/v1/settings/sms/test/", { to_phone: phone.trim() }))} style={plain}>Send test SMS</button>
          </div>
        )}
      </section>
      {note && <p role={note.ok ? "status" : "alert"} style={{ marginTop: 12, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: note.ok ? "var(--ok)" : "var(--danger)", background: note.ok ? "var(--ok-soft)" : "var(--danger-soft)" }}>{note.text}</p>}
    </>
  );
}
