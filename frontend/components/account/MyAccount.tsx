"use client";

/** The signed-in person's own login: details, password and recent sign-ins. Every portal shows this one. */
import { useEffect, useState } from "react";
import { StaffProfile } from "@/components/hr/StaffProfile";
import { Card, cardStyle, Field, GRID, inputStyle, labelStyle, mainButton, quiet, rowStyle, Said, why } from "@/components/hr/staffProfileParts";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { apiChangePassword } from "@/lib/auth-context";

interface Account {
  username: string;
  name: string;
  email: string;
  phone: string;
  school: string;
  roles: string[];
  /** Whose record holds the email and phone; "" when only this login has them. */
  kept_by: "staff" | "parent" | "student" | "";
  sign_ins: Array<{ status: "SUCCESS" | "FAILED"; created_at: string; ip_address: string | null; user_agent: string }>;
}

type Message = { text: string; bad?: boolean } | null;

const URL = "/api/v1/auth/account/";

/** "Mozilla/5.0 (Windows NT 10.0) ... Chrome/130 ..." -> "Chrome on Windows" */
export function deviceName(agent: string): string {
  const browser = [["Edg", "Edge"], ["OPR", "Opera"], ["SamsungBrowser", "Samsung Internet"], ["Firefox", "Firefox"], ["FxiOS", "Firefox"], ["CriOS", "Chrome"], ["Chrome", "Chrome"], ["Safari", "Safari"]].find(([mark]) => agent.includes(mark))?.[1];
  const system = [["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Windows", "Windows"], ["Mac OS", "Mac"], ["Linux", "Linux"]].find(([mark]) => agent.includes(mark))?.[1];
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? "Unknown device";
}

export function MyAccount({ staffProfile = false }: { staffProfile?: boolean }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    apiRequestWithRefresh<Account>(URL).then(setAccount).catch(() => setFailed(true));
  }, []);

  if (!account) {
    return <div style={{ ...cardStyle, textAlign: "center", color: "var(--ink-3)" }}>{failed ? "Could not load your account. Please try again." : "Loading…"}</div>;
  }

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "var(--ink-1)" }}>My account</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--ink-3)" }}>Your sign-in details, password and recent sign-ins.</p>
      </div>
      <Card title="Sign-in details">
        <div style={{ display: "grid", gridTemplateColumns: GRID, gap: "16px 20px", marginTop: 8 }}>
          <Field label="Name" value={account.name} />
          <Field label="Username" value={account.username} />
          <Field label="Role" value={account.roles.join(", ")} />
          <Field label="School" value={account.school} />
          {account.kept_by && <Field label="Email" value={account.email} />}
          {account.kept_by && <Field label="Phone" value={account.phone} />}
        </div>
        {account.kept_by
          ? <p style={{ ...quiet, margin: "14px 0 0" }}>Your email and phone come from your school record. Ask the school office to change them.</p>
          : <Contact key={`${account.email}|${account.phone}`} account={account} onSaved={setAccount} />}
        {!account.email && <p style={{ ...quiet, margin: "10px 0 0", color: "var(--warn)" }}>Without an email address you cannot reset a forgotten password yourself.</p>}
      </Card>
      <Password />
      <Card title="Recent sign-ins" empty={account.sign_ins.length === 0 && "No sign-ins recorded yet."}>
        {account.sign_ins.map((entry, i) => (
          <div key={i} style={rowStyle}>
            <span>{new Date(entry.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
            <span style={quiet}>{deviceName(entry.user_agent)}</span>
            <span style={{ fontWeight: 600, color: entry.status === "SUCCESS" ? "var(--ok)" : "var(--danger)" }}>{entry.status === "SUCCESS" ? "Signed in" : "Wrong password"}</span>
          </div>
        ))}
        <p style={{ ...quiet, margin: "12px 0 0" }}>If you do not recognise a sign-in, change your password. That signs out every other device.</p>
      </Card>
      {staffProfile && account.kept_by === "staff" && <StaffProfile />}
    </div>
  );
}

function Contact({ account, onSaved }: { account: Account; onSaved: (account: Account) => void }) {
  const [email, setEmail] = useState(account.email);
  const [phone, setPhone] = useState(account.phone);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const changed = email.trim() !== account.email || phone.trim() !== account.phone;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      onSaved(await apiRequestWithRefresh<Account>(URL, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, phone, current_password: password }),
      }));
    } catch (e) {
      setMessage(why(e));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} style={{ display: "grid", gridTemplateColumns: GRID, gap: 14, marginTop: 18, alignItems: "end" }}>
      <label style={labelStyle}>Email<input style={inputStyle} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label style={labelStyle}>Phone<input style={inputStyle} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      {changed && <label style={labelStyle}>Current password, to confirm<input style={inputStyle} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
      {changed && <button type="submit" disabled={busy} style={mainButton}>{busy ? "Saving…" : "Save contact details"}</button>}
      <div style={{ gridColumn: "1 / -1" }}><Said message={message} /></div>
    </form>
  );
}

function Password() {
  const empty = { old: "", fresh: "", again: "" };
  const [form, setForm] = useState(empty);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (form.fresh.length < 8) { setMessage({ text: "The new password must be at least 8 characters.", bad: true }); return; }
    if (form.fresh !== form.again) { setMessage({ text: "The two new passwords are not the same.", bad: true }); return; }
    setBusy(true);
    setMessage(null);
    try {
      await apiChangePassword(form.old, form.fresh);
      setForm(empty);
      setMessage({ text: "Password changed. Every other device has been signed out." });
    } catch (e) {
      setMessage(why(e));
    } finally {
      setBusy(false);
    }
  }

  const box = (label: string, name: keyof typeof form, complete: string) => (
    <label style={labelStyle}>{label}
      <input style={inputStyle} type={shown ? "text" : "password"} autoComplete={complete} required value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
    </label>
  );

  return (
    <Card title="Change password">
      <form onSubmit={save} style={{ display: "grid", gridTemplateColumns: GRID, gap: 14, marginTop: 8, alignItems: "end" }}>
        {box("Current password", "old", "current-password")}
        {box("New password", "fresh", "new-password")}
        {box("New password again", "again", "new-password")}
        <button type="submit" disabled={busy} style={mainButton}>{busy ? "Saving…" : "Change password"}</button>
        <label style={{ ...quiet, gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
          Show passwords. Use at least 8 characters, not only numbers and not your name.
        </label>
      </form>
      <Said message={message} />
    </Card>
  );
}
