"use client";

import { BrandLogo } from "@/components/common/BrandLogo";
import { PublicFooter } from "@/components/public/PublicFooter";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { setAuthTokens } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api";
import { clearPermissionsCache } from "@/hooks/usePermissions";
import { PRODUCT_NAME, sessionLabel, usePublicSchool } from "@/lib/public-school";
import { Symbol, type SymbolName } from "@/components/public/Symbol";

// ─── Constants ────────────────────────────────────────────────────────────────

const SCHOOL_EMAIL_DOMAIN = process.env.NEXT_PUBLIC_SCHOOL_EMAIL_DOMAIN ?? "school.edu.in";

const MANDALA_IMAGE =
  "https://lh3.googleusercontent.com/aida-public/AB6AXuAs0iss4Nb-47Ty-FMzbmeTvANKZGL49QmIltz2KqUSaZ2RfYqr7QEuLFKbMPmAHH5uVw-fRU7gmHxDk10F6OhF5OSICU-m2vZOlWzRJ5JVa6cVbnyuT5oqi3Iif7ofYPCFDSuHp0D73s9os187aLZSyCwqhP9YNYUK0-q-Rn3NcCu_hz9sgeDxdg6T8eJzL-qbegjI7ZCl9Y7tBPcrMknDATqVweE_Eil-L6lSWiVaJQWd_SzsskD1ksq9izhrMBJ8Xk3jpaYYIi4";

const CAMPUS_IMAGE =
  "https://lh3.googleusercontent.com/aida-public/AB6AXuCX6Cr2E0KWnc6ky1i4cIZ53q1vjniOS0c1IRe9xSGIVRkZUeuopkc_-MUdgIRLKHmcKJVG2ZyjbjmEGGsM7jcs18fnD8BARdt4IWkkXfbRHsRezqKyiRu1gVGZi7yuUhWWKKj4DnGjopRYZxlSJI2-X6yFaTfHG1clZp5Fu_5EC2dgZJv-yESQ5uFGmTjXtyEDNXO-Q-y_GX2hQjCVeTkX7nRaxsZGd3Jb8wULk7b-2TBdn0Zz0z5oyXYyUPTftsiBm0cLvvOBY0Q";

/** Only the username is remembered, never the password. */
const USERNAME_KEY = "eskoolia_username";

const FACULTY_IMAGES = [
  "https://lh3.googleusercontent.com/aida-public/AB6AXuDaLN6ApEnq-6_WvjugxXKoixkJnonExeFb2b6xwsWY6tTWRhDuMWVfJHqfxYFMlTTuWZc_Nhhbz8rhKJkA5fLXo6WeMAha9yua4TtMoF7APaq2GK47do48BMCe0A8g-LNlcl2oOvgxFQx2V07jBGX7l0_OXVKyTQXTIsNso0Dxhcs9tRS265IFLQ82Eb0zpFkmGdK3gEFhj1EzGKNM5fGW9bITZ2wLc6K0ZBpXXKyDB6ovrV5Ne0aNlGeFLeacVP9EjRPJdWSXgCA",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuBN0yZBp5kY5IW4IkfFI30cg6AexMmNRCpjHyeGeT5sErNoMGBi1f-hiT_nDTTXYnZkBQZfbwTKgVj12f5oVrFkSOOZWHubVeRM0GlJaEPSvGVjMlvhyyTgulAduEsEfAjwcYcqvmDfveLBS7qDoeWhNO6RAFo7iWT4_2rLZwcF7uIpU4NoaaYpuZubqK-UhQUE1Z_tmdXXF_JQjLbiPmS4HxUb24o7gkrU3uQTPmO26I1m7xhwm9m0v2qMV6-G6AqL7MuNTU5G0Xc",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuDiDWftYcQNwR1ZIq3hpQoIeNVt8I72AL5fQfbnhPDcsfeQzguJZqzkCT70r070zcqaY3Vy8WH_eNER1j15HBMiVLlIDvIy93bssvyKQuzPR5_P4VvFQG0Qan_rdybRGvIhFia5tHtIRM3BeKLfY2hVTuSY4enwqrjxRrUjFwPdLf_KBOOsQ-snmvEDt_8bRcBK7xb6txjd9tyHJ7ta5KN0iiJJTYft3ULRJaPU6hiBwnXRNfOH2s69hh0iNhdftBYLgxN-iWRgrzU",
];

// ─── Root export: wraps auth context ─────────────────────────────────────────

export default function LoginPageWrapper() {
  return (
    <AuthProvider>
      <LoginPage />
    </AuthProvider>
  );
}

// ─── Inner page ───────────────────────────────────────────────────────────────

function LoginPage() {
  const router = useRouter();
  const { login, isLoading } = useAuth();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [blobOffset, setBlobOffset] = useState({ x: 0, y: 0 });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isImpersonating, setIsImpersonating] = useState(false);

  // Subdomain-based school branding
  const school = usePublicSchool();

  const displaySchoolName = school?.name ?? PRODUCT_NAME;

  // The platform console opens a school here with a code that works once. It is swapped for a session.
  useEffect(() => {
    const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
    if (new URLSearchParams(window.location.search).get("impersonate") !== "1" || !code) return;
    window.history.replaceState({}, "", window.location.pathname);
    setIsImpersonating(true);
    fetch(`${API_BASE_URL}/api/v1/auth/handoff/`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }),
    })
      .then(async (r) => {
        const answer = await r.json();
        if (!r.ok) throw new Error(answer.detail);
        setAuthTokens(answer.access, answer.refresh);
        clearPermissionsCache();
        window.location.replace("/home");
      })
      .catch((err: Error) => { setError(err.message || "The school could not be opened. Please try again."); setIsImpersonating(false); });
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem(USERNAME_KEY);
    if (saved) { setIdentifier(saved); setRememberMe(true); }
  }, []);

  // Subtle parallax effect on background blobs.
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      setBlobOffset({
        x: (e.clientX / window.innerWidth - 0.5) * 80,
        y: (e.clientY / window.innerHeight - 0.5) * 80,
      });
    };
    window.addEventListener("mousemove", onMouseMove);
    return () => window.removeEventListener("mousemove", onMouseMove);
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!identifier.trim()) {
      setError("Email or username is required.");
      return;
    }
    if (!password) {
      setError("Password is required.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await login(identifier.trim(), password);
      if (rememberMe) localStorage.setItem(USERNAME_KEY, identifier.trim());
      else localStorage.removeItem(USERNAME_KEY);
      if (result.must_change_password) {
        router.push("/change-password");
      } else {
        // Route to the correct portal based on portal_type from /me response.
        // Superusers and school admins always land on the admin console (/home).
        const portalType = result.portal_type ?? "admin";
        if (portalType === "teacher") {
          router.push("/teacher/home");
        } else if (portalType === "parent") {
          router.push("/parent/home");  // Sprint 7
        } else if (portalType === "student") {
          router.push("/student/home");
        } else {
          router.push("/home");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (isImpersonating) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#0f172a', color: '#94a3b8', fontFamily: 'sans-serif', flexDirection: 'column', gap: '16px' }}>
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ animation: 'spin 1s linear infinite' }}>
          <circle cx="20" cy="20" r="16" stroke="#334155" strokeWidth="4" />
          <path d="M20 4a16 16 0 0 1 16 16" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
        </svg>
        <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        <span>Opening school dashboard…</span>
      </div>
    );
  }

  return (
    <div className="gateway-shell">
      {/* Background layers */}
      <div className="mandala-bg" style={{ backgroundImage: `url(${MANDALA_IMAGE})` }} />
      <div
        className="aura-blob aura-teal-blob"
        style={{ transform: `translate(${blobOffset.x}px, ${blobOffset.y}px)` }}
      />
      <div
        className="aura-blob aura-saffron-blob"
        style={{ transform: `translate(${-blobOffset.x}px, ${-blobOffset.y}px)` }}
      />

      {/* Decorative floating symbols */}
      <div className="floating-symbol left-symbol">
        <Symbol name="temple_hindu" />
      </div>
      <div className="floating-symbol right-symbol">
        <Symbol name="auto_stories" />
      </div>

      {/* Top navigation bar */}
      <header className="site-header">
        <div className="glass-panel header-panel">
          <div className="brand-stack">
            <BrandLogo height={60} />
          </div>
          <div className="header-actions">
            <div className="status-pill">
              <div className="status-group">
                <span className="status-dot" />
                <span>Active</span>
              </div>
              <div className="session-group">
                <Symbol name="calendar_today" />
                <span>Session {sessionLabel(school?.academic_year)}</span>
              </div>
            </div>
            <div className="partner-brand">
              <span>Powered by</span>
              <BrandLogo variant="mark" height={24} />
            </div>
          </div>
        </div>
      </header>

      {/* Main card */}
      <main className="gateway-main">
        <section className="glass-card command-hub">
          {/* Left: identity / hero panel */}
          <div className="identity-panel">
            <div className="campus-image-wrap">
              <img alt={`${displaySchoolName} campus`} src={CAMPUS_IMAGE} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
            </div>

            <div className="identity-content">
              <div className="gateway-badge">
                <Symbol name="verified" />
                <span>Official Digital Gateway</span>
              </div>

              <div className="hero-copy">
                <span className="eyebrow">Excellence Defined</span>
                <h2>
                  The Heart of <br />
                  <span>Educational Mastery.</span>
                </h2>
                <p>
                  Welcome to your unified institutional workspace. Securely access the
                  complete academic ecosystem designed for the modern {displaySchoolName} family.
                </p>
              </div>

              <div className="feature-grid">
                <FeatureCard icon="school" title="Academics" note="Curriculum & Grading" tone="teal" />
                <FeatureCard icon="payments" title="Finances" note="Fee Management" tone="saffron" />
                <FeatureCard icon="how_to_reg" title="Admissions" note="Enrollment Hub" tone="marigold" />
                <FeatureCard icon="forum" title="Connect" note="Parent Portal" tone="indigo" />
              </div>
            </div>

            <div className="trust-strip">
              <div className="avatar-row">
                {FACULTY_IMAGES.map((src, i) => (
                  <img key={i} alt="" src={src} onError={(e) => { e.currentTarget.style.display = "none"; }} />
                ))}
              </div>
              <div>
                <p>Built for India&apos;s Future Leaders</p>
                <span>Trusted by India&apos;s top educational institutions.</span>
              </div>
            </div>
          </div>

          {/* Right: login form */}
          <aside className="auth-panel">
            <div className="auth-view">
              <div className="auth-heading">
                <div className="heading-rule teal" />
                <h2>
                  <span>Gateway</span> <em>to Mastery</em>
                </h2>
                <p>
                  Authenticate your institutional identity to enter the command center of
                  academic excellence.
                </p>
              </div>

              <form className="form-stack" onSubmit={handleSubmit} noValidate>
                <label className="input-group teal">
                  <span className="input-label">Institutional Email / Username</span>
                  <span className="input-wrap">
                    <Symbol name="alternate_email" className="input-icon" />
                    <input
                      type="text"
                      placeholder={`username@${SCHOOL_EMAIL_DOMAIN}`}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      autoComplete="username"
                      autoFocus
                    />
                  </span>
                </label>

                <label className="input-group saffron">
                  <span className="input-label">Access Key / Password</span>
                  <span className="input-wrap">
                    <Symbol name="key" className="input-icon" />
                    <input
                      type={showPassword ? "text" : "password"}
                      placeholder="••••••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="input-eye-toggle"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((v) => !v)}
                      tabIndex={-1}
                    >
                      <Symbol name={showPassword ? "visibility_off" : "visibility"} />
                    </button>
                  </span>
                </label>

                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}

                <div className="form-options">
                  <label className="remember-control">
                    <span
                      className={`custom-checkbox${rememberMe ? " checked" : ""}`}
                      aria-hidden="true"
                    >
                      <Symbol name="check" />
                    </span>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>Remember my username</span>
                  </label>

                  <button
                    type="button"
                    className="text-action"
                    onClick={() => router.push("/forgot-password")}
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  className="btn-atrium"
                  disabled={submitting || isLoading}
                >
                  {submitting ? "Signing in…" : "Enter the Digital Atrium"}
                  <Symbol name="arrow_forward" />
                </button>
              </form>

              <div className="security-panel">
                <div>
                  <Symbol name="shield_person" />
                </div>
                <div>
                  <p>Secured by eSkoolia</p>
                  <span>Your password is stored in a form nobody can read.</span>
                </div>
              </div>

            </div>
          </aside>
        </section>
      </main>

      {/* Footer */}
      <PublicFooter className="site-footer" />
    </div>
  );
}

// ─── Feature card sub-component ───────────────────────────────────────────────

function FeatureCard({
  icon,
  title,
  note,
  tone,
}: {
  icon: SymbolName;
  title: string;
  note: string;
  tone: "teal" | "saffron" | "marigold" | "indigo";
}) {
  return (
    <div className={`feature-card ${tone}`}>
      <div className="feature-icon">
        <Symbol name={icon} />
      </div>
      <div>
        <strong>{title}</strong>
        <span>{note}</span>
      </div>
    </div>
  );
}

