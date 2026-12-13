"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { RhestraSymbol } from "@/components/glyphs/RhestraLogo";
import { ProtocolGlyph, type GlyphName } from "@/components/glyphs/ProtocolGlyph";
import { WORKSPACES } from "@/lib/protocol/workspaces";
import { ROLE_META, roleHome, type Role } from "@/lib/protocol/rbac";
import { friendlyError, fieldErrorsFrom, type ApiErrorBody, type FieldErrors } from "@/lib/protocol/errors";
import { useAppState } from "@/lib/client/store";
import type { AuthPhase, AuthFocus } from "@/components/three/AuthLattice";

const AuthLattice = dynamic(() => import("@/components/three/AuthLattice"), {
  ssr: false,
  loading: () => null,
});

/* ---------------------------------------------------------------- */
/* Icons (hand-drawn, stroke-consistent with the console)           */
/* ---------------------------------------------------------------- */

function MailIcon({ active }: { active: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={active ? "text-ion" : "text-mist"} aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="m4.5 7 7.5 6 7.5-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function KeyIcon({ active }: { active: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={active ? "text-violet-singularity" : "text-mist"} aria-hidden="true">
      <circle cx="8" cy="14" r="4.5" />
      <path d="M11.2 10.8 19 3m-3 0h3v3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15.5 6.5 18 9" strokeLinecap="round" />
    </svg>
  );
}

function OrgIcon({ active }: { active: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={active ? "text-glacier" : "text-mist"} aria-hidden="true">
      <path d="M4 20h16M5.5 20V9l6.5-4.5L18.5 9v11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.5 20v-4.5h5V20" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="text-mist" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c1.4-3.4 4-5 7-5s5.6 1.6 7 5" strokeLinecap="round" />
    </svg>
  );
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="text-mist" aria-hidden="true">
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.6" />
      {off ? <path d="M4 20 20 4" strokeLinecap="round" /> : null}
    </svg>
  );
}

/* ---------------------------------------------------------------- */
/* LatticeField - bespoke underline field with focus choreography   */
/* ---------------------------------------------------------------- */

type Accent = "ion" | "violet" | "glacier" | "ember";

const ACCENT_TEXT: Record<Accent, string> = {
  ion: "text-ion",
  violet: "text-violet-singularity",
  glacier: "text-glacier",
  ember: "text-ember",
};
const ACCENT_BG: Record<Accent, string> = {
  ion: "bg-ion",
  violet: "bg-violet-singularity",
  glacier: "bg-glacier",
  ember: "bg-ember",
};

function LatticeField({
  id,
  label,
  accent,
  icon,
  error,
  trailing,
  children,
  hint,
}: {
  id: string;
  label: string;
  accent: Accent;
  icon: React.ReactNode;
  error?: string;
  trailing?: React.ReactNode;
  children: (props: Record<string, unknown>) => React.ReactNode;
  hint?: string;
}) {
  const [focused, setFocused] = useState(false);
  const accentClass = error ? ACCENT_TEXT.ember : ACCENT_TEXT[accent];
  const lineClass = error ? ACCENT_BG.ember : ACCENT_BG[accent];
  return (
    <div>
      <label htmlFor={id} className="label-micro block">
        {label}
      </label>
      <div className="relative mt-1">
        <span className={`pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 ${error ? "text-ember" : accentClass}`}>
          {icon}
        </span>
        {children({
          id,
          className:
            "peer w-full border-b bg-transparent py-2.5 pl-6 pr-10 text-[14px] text-porcelain placeholder:text-mist/40 transition-colors duration-micro focus:outline-none " +
            (error ? "border-ember/50" : focused ? "border-transparent" : "border-hairline hover:border-hairline-strong"),
          onFocus: () => setFocused(true),
          onBlur: () => setFocused(false),
          "aria-invalid": error ? "true" : undefined,
          "aria-describedby": error ? `${id}-error` : hint ? `${id}-hint` : undefined,
        })}
        {/* signature underline: draws itself on focus */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-0 left-0 h-[1.5px] w-full origin-left ${lineClass} transition-transform duration-standard ease-expressive ${
            focused ? "scale-x-100" : "scale-x-0"
          }`}
        />
        {trailing ? <span className="absolute right-0 top-1/2 -translate-y-1/2">{trailing}</span> : null}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-ember" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-mist">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Strength meter (sign-up)                                         */
/* ---------------------------------------------------------------- */

function strengthScore(pw: string): number {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 10) s += 1;
  if (pw.length >= 14) s += 1;
  if (/[A-Za-z]/.test(pw) && /[0-9]/.test(pw)) s += 1;
  if (/[^A-Za-z0-9]/.test(pw)) s += 1;
  return Math.min(4, s);
}

const STRENGTH_META = [
  { label: "", tone: "bg-alloy", text: "text-mist/50" },
  { label: "Barely formed", tone: "bg-mist/60", text: "text-mist" },
  { label: "Forming", tone: "bg-solar", text: "text-solar" },
  { label: "Anchored", tone: "bg-ion", text: "text-ion" },
  { label: "Vault-grade", tone: "bg-glacier", text: "text-glacier" },
] as const;

function StrengthMeter({ score }: { score: number }) {
  const meta = STRENGTH_META[score];
  return (
    <div className="mt-2.5" aria-live="polite">
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={`h-[3px] flex-1 rounded-full transition-colors duration-micro ${i <= score ? meta.tone : "bg-alloy"}`}
          />
        ))}
        <span className={`num ml-2 shrink-0 text-2xs ${meta.text}`}>{meta.label || "—"}</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Auth screen                                                      */
/* ---------------------------------------------------------------- */

export function AuthScreen({
  mode,
  allowedRoles,
  demoLoginEnabled,
}: {
  mode: "signin" | "signup";
  allowedRoles?: Role[];
  demoLoginEnabled?: boolean;
}) {
  const router = useRouter();
  const { refreshSession, pushToast } = useAppState();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [label, setLabel] = useState("");
  const [orgId, setOrgId] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [showPw, setShowPw] = useState(false);
  const [focus, setFocus] = useState<AuthFocus>(null);
  const [phase, setPhase] = useState<AuthPhase>("idle");
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const strength = mode === "signup" ? strengthScore(password) : 0;
  const latticeStrength = mode === "signup" ? strength / 4 : 0;

  const emailValid = useMemo(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()), [email]);
  const pwRulesOk = useMemo(
    () => password.length >= 10 && /[A-Za-z]/.test(password) && /[0-9]/.test(password),
    [password]
  );

  function validate(): boolean {
    const errs: FieldErrors = {};
    if (!emailValid) errs.email = email ? "Enter a valid email address." : "Email is required.";
    if (mode === "signin") {
      if (!password) errs.password = "Password is required.";
    } else if (!pwRulesOk) {
      errs.password =
        password.length < 10
          ? "Use at least 10 characters."
          : "Include at least one letter and one digit.";
    }
    // Merge: this only re-validates the locally-editable fields, so a
    // server-side error on another field (workspace, role) is kept until
    // the next submission.
    setFieldErrors((prev) => ({ ...prev, email: errs.email, password: errs.password }));
    return Object.keys(errs).length === 0;
  }

  React.useEffect(() => {
    if (attempted) validate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, password]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setFormError(null);
    if (!validate()) {
      setPhase("error");
      setTimeout(() => setPhase("idle"), 900);
      return;
    }
    setPhase("submitting");
    try {
      const res = await fetch(mode === "signin" ? "/api/auth/signin" : "/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "signin"
            ? { email: email.trim(), password }
            : {
                email: email.trim(),
                password,
                label: label.trim() || undefined,
                orgId: orgId.trim() || undefined,
                workspaceName: workspaceName.trim() || undefined,
                role,
              }
        ),
      });
      const data = (await res.json().catch(() => null)) as
        | (ApiErrorBody & { ok?: boolean; session?: { role?: Role } })
        | null;
      if (!res.ok || !data?.ok) {
        // Friendly catalog message in the banner, plus inline field errors
        // for codes that belong to a specific input (email taken, workspace
        // format, disallowed role, bad credentials).
        setFormError(friendlyError(data, res.status));
        setFieldErrors((prev) => ({ ...prev, ...fieldErrorsFrom(data) }));
        setPhase("error");
        setTimeout(() => setPhase("idle"), 1400);
        return;
      }
      setPhase("success");
      pushToast({ title: "Signed in", detail: "Session cookie issued - 8h validity.", tone: "success" });
      await refreshSession();
      // Role-based landing: honor a safe ?next= return path, else the
      // role's home surface (member: console, oracle: settlement,
      // governance: governance centre).
      const nextParam = new URLSearchParams(window.location.search).get("next");
      const safeNext = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : null;
      router.replace(safeNext ?? roleHome(data.session?.role ?? role));
    } catch {
      setFormError("Network unavailable. Check your connection and retry.");
      setPhase("error");
      setTimeout(() => setPhase("idle"), 1400);
    }
  }

  async function demoLogin() {
    setDemoBusy(true);
    setFormError(null);
    try {
      const res = await fetch("/api/demo-login", { method: "POST" });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      if (!res.ok || !data?.ok) {
        setFormError(data?.message ?? "Demo login is unavailable right now.");
        return;
      }
      pushToast({ title: "Demo session opened", detail: "Signed in as a member of the demo workspace.", tone: "success" });
      await refreshSession();
      router.replace("/console");
    } catch {
      setFormError("Network unavailable. Try the demo again in a moment.");
    } finally {
      setDemoBusy(false);
    }
  }

  const isSignin = mode === "signin";
  const pwToggle = (
    <button
      type="button"
      onClick={() => setShowPw((v) => !v)}
      className="grid h-7 w-7 place-items-center rounded-md text-mist transition-colors duration-micro hover:text-porcelain"
      aria-label={showPw ? "Hide password" : "Show password"}
      aria-pressed={showPw}
    >
      <EyeIcon off={showPw} />
    </button>
  );

  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* Reactive vault lattice, weighted right-of-centre */}
      <div
        className="absolute inset-0"
        style={{
          maskImage: "linear-gradient(90deg, transparent 30%, black 68%)",
          WebkitMaskImage: "linear-gradient(90deg, transparent 30%, black 68%)",
        }}
        aria-hidden="true"
      >
        <AuthLattice phase={phase} focus={focus} strength={latticeStrength} />
      </div>
      <div className="instrument-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

      {/* Top bar */}
      <div className="relative z-10 flex items-center justify-between px-4 py-4 md:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label="RHESTRA home">
          <RhestraSymbol size={26} />
          <span className="hidden text-[13px] font-medium tracking-[0.18em] text-porcelain sm:inline">RHESTRA</span>
        </Link>
        <Link href="/" className="text-xs text-mist transition-colors duration-micro hover:text-porcelain">
          Back to site
        </Link>
      </div>

      <div className="relative z-10 mx-auto grid min-h-[calc(100vh-64px)] max-w-[1200px] items-center gap-10 px-4 pb-10 md:px-8 lg:grid-cols-2">
        {/* Form column */}
        <div className="w-full max-w-[440px] justify-self-center lg:justify-self-start">
          <div className="panel px-6 py-7 shadow-lift md:px-8">
            <div className="label-micro text-violet-singularity">RHESTRA access · console</div>
            <h1 className="mt-3 font-display text-[26px] font-semibold leading-tight text-porcelain">
              {isSignin ? (
                <>
                  Return to your <span className="text-aurora">desk.</span>
                </>
              ) : (
                <>
                  Claim your <span className="text-aurora">desk.</span>
                </>
              )}
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-mist">
              {isSignin
                ? "Your session is a signed cookie bound to your workspace role. Capital never moves because an interface said so."
                : "An account binds your email to a workspace in the simulated preprod deployment. Sessions last 8 hours."}
            </p>

            {demoLoginEnabled ? (
              <div className="mt-5 rounded-card border border-violet-singularity/30 bg-violet-singularity/5 px-4 py-3.5">
                <button
                  type="button"
                  onClick={() => void demoLogin()}
                  disabled={demoBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-[8px] border border-violet-singularity/50 bg-violet-singularity/10 px-4 py-2.5 text-[13px] font-medium text-porcelain transition-colors duration-micro hover:bg-violet-singularity/20 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {demoBusy ? "Opening demo…" : "One-click demo login"}
                </button>
                <p className="mt-1.5 text-center text-2xs leading-relaxed text-mist">
                  For judges: opens a member session on the demo workspace - no credentials needed.
                </p>
              </div>
            ) : null}

            <form className="mt-6 space-y-5" onSubmit={submit} noValidate>
              <LatticeField
                id="email"
                label="Email"
                accent="ion"
                icon={<MailIcon active={focus === "email"} />}
                error={fieldErrors.email}
              >
                {(props) => (
                  <input
                    {...(props as Record<string, unknown>)}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    placeholder="treasury@yourorg.example"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onFocus={() => setFocus("email")}
                    onBlur={() => { (props.onBlur as () => void)(); setFocus(null); }}
                  />
                )}
              </LatticeField>

              <div>
                <LatticeField
                  id="password"
                  label="Password"
                  accent="violet"
                  icon={<KeyIcon active={focus === "password"} />}
                  error={fieldErrors.password}
                  hint={isSignin ? undefined : "At least 10 characters, one letter and one digit."}
                  trailing={pwToggle}
                >
                  {(props) => (
                    <input
                      {...(props as Record<string, unknown>)}
                      type={showPw ? "text" : "password"}
                      autoComplete={isSignin ? "current-password" : "new-password"}
                      placeholder="••••••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onFocus={() => setFocus("password")}
                      onBlur={() => { (props.onBlur as () => void)(); setFocus(null); }}
                    />
                  )}
                </LatticeField>
                {mode === "signup" && password ? <StrengthMeter score={strength} /> : null}
              </div>

              {mode === "signup" ? (
                <>
                  <div className="relative">
                    <LatticeField
                      id="workspace"
                      label="Workspace ID"
                      accent="glacier"
                      icon={<OrgIcon active={focus === "workspace"} />}
                      error={fieldErrors.workspace}
                      hint="Pick an existing ID, or invent your own (org_acme) to create a new workspace."
                    >
                      {(props) => (
                        <>
                          <input
                            {...(props as Record<string, unknown>)}
                            type="text"
                            autoComplete="organization"
                            placeholder="org_yourcompany"
                            maxLength={44}
                            list="rhestra-workspaces"
                            value={orgId}
                            onChange={(e) => setOrgId(e.target.value)}
                            onFocus={() => setFocus("workspace")}
                            onBlur={() => { (props.onBlur as () => void)(); setFocus(null); }}
                          />
                          <datalist id="rhestra-workspaces">
                            {WORKSPACES.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name}
                              </option>
                            ))}
                          </datalist>
                        </>
                      )}
                    </LatticeField>
                  </div>
                  <LatticeField
                    id="workspaceName"
                    label="Workspace name"
                    accent="glacier"
                    icon={<OrgIcon active={focus === "workspace"} />}
                    hint="For a new workspace: its display name. Leave blank to join the ID above or derive it from the name."
                  >
                    {(props) => (
                      <input
                        {...(props as Record<string, unknown>)}
                        type="text"
                        autoComplete="organization"
                        placeholder="Acme Solar Ltd"
                        maxLength={60}
                        value={workspaceName}
                        onChange={(e) => setWorkspaceName(e.target.value)}
                        onFocus={() => setFocus("workspace")}
                        onBlur={() => { (props.onBlur as () => void)(); setFocus(null); }}
                      />
                    )}
                  </LatticeField>
                  <LatticeField
                    id="label"
                    label="Display name"
                    accent="violet"
                    icon={<UserIcon />}
                    hint="Optional - shown as your identity chip in the console."
                  >
                    {(props) => (
                      <input
                        {...(props as Record<string, unknown>)}
                        type="text"
                        autoComplete="nickname"
                        placeholder="Amina Okoye"
                        maxLength={40}
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                      />
                    )}
                  </LatticeField>

                  {allowedRoles && allowedRoles.length > 1 ? (
                    <div>
                      <span className="label-micro block">Console role</span>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        {allowedRoles.map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setRole(r)}
                            aria-pressed={role === r}
                            className={`rounded-card border px-3 py-2 text-left transition-colors duration-micro ${
                              role === r
                                ? "border-violet-singularity/60 bg-violet-singularity/10 text-porcelain"
                                : "border-hairline text-mist hover:border-hairline-strong hover:text-porcelain"
                            }`}
                          >
                            <span className="block text-xs font-medium">{ROLE_META[r].label}</span>
                            <span className="mt-0.5 block text-2xs leading-snug">{ROLE_META[r].blurb}</span>
                          </button>
                        ))}
                      </div>
                      {fieldErrors.role ? (
                        <p className="mt-1.5 text-xs text-ember" role="alert">
                          {fieldErrors.role}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-xs text-mist">
                          Each role lands on its own surface and only sees the capabilities it holds.
                        </p>
                      )}
                    </div>
                  ) : null}
                </>
              ) : null}

              {formError ? (
                <div className="rounded-card border border-ember/35 bg-ember/10 px-4 py-3" role="alert">
                  <div className="flex items-start gap-2.5">
                    <svg className="mt-0.5 h-4 w-4 shrink-0 text-ember" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                      <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <p className="text-xs leading-relaxed text-ember">{formError}</p>
                  </div>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={phase === "submitting" || phase === "success"}
                className="flex w-full items-center justify-center gap-2 rounded-[8px] bg-gradient-to-r from-violet-singularity to-[#7FD8F2] px-5 py-3 text-[14px] font-medium text-[#0A0D14] transition-all duration-micro hover:shadow-glowviolet active:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {phase === "submitting" ? (
                  <>
                    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
                      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                    Establishing session…
                  </>
                ) : phase === "success" ? (
                  "Session opened - entering console"
                ) : isSignin ? (
                  "Open my desk"
                ) : (
                  "Create account"
                )}
              </button>
            </form>

            <div className="mt-5 border-t border-hairline pt-4">
              <p className="text-[13px] text-mist">
                {isSignin ? "New to RHESTRA? " : "Already have a desk? "}
                <Link
                  href={isSignin ? "/signup" : "/signin"}
                  className="font-medium text-violet-singularity transition-colors duration-micro hover:text-porcelain"
                >
                  {isSignin ? "Create an account" : "Sign in"}
                </Link>
              </p>
              <p className="mt-2.5 text-2xs leading-relaxed text-mist/80">
                Just looking? The{" "}
                <Link href="/exchange" className="underline decoration-hairline underline-offset-2 hover:text-porcelain">
                  markets, registries and graph are readable as a visitor
                </Link>{" "}
                - no account required, capabilities limited to observation.
              </p>
            </div>
          </div>
        </div>

        {/* Narrative column (wide screens) */}
        <div className="hidden lg:block">
          <div className="max-w-md xl:ml-8">
            <div className="label-micro flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-glacier anim-blink" />
              Preprod · simulated
            </div>
            <p className="mt-5 font-editorial text-[24px] italic leading-snug text-porcelain/90">
              The lattice you see is the protocol at work - a structure that answers to the fields
              you type into.
            </p>
            <ul className="mt-8 space-y-4">
              {(
                [
                  { glyph: "commitment", title: "Create commitments", desc: "Compose terms and waterfalls into on-chain datums." },
                  { glyph: "liquidity", title: "Reserve liquidity", desc: "Fund pools; watch capital lock to purpose, provably." },
                  { glyph: "settlement", title: "Witness settlement", desc: "Deterministic waterfalls executing on the clock." },
                ] as { glyph: GlyphName; title: string; desc: string }[]
              ).map((row) => (
                <li key={row.title} className="flex items-start gap-3.5">
                  <span className="mt-0.5 text-violet-singularity">
                    <ProtocolGlyph name={row.glyph} size={18} />
                  </span>
                  <div>
                    <div className="text-[13px] font-medium text-porcelain">{row.title}</div>
                    <div className="mt-0.5 text-xs leading-snug text-mist">{row.desc}</div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="num mt-10 text-2xs text-mist/70">
              scrypt-hashed credentials · HMAC-signed cookie · constant-time verification
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
