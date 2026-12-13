/**
 * Central server configuration.
 * Reads environment once, validates shapes, and never leaks secret values
 * to the client bundle. Unknown keys are ignored; missing optional values
 * fall back to safe, explicitly-labeled defaults.
 */


function optional(key: string): string | undefined {
  const v = process.env[key];
  return v && v.trim().length > 0 ? v.trim() : undefined;
}

function secret(key: string, devFallback: string): string {
  const v = optional(key);
  const isProd = process.env.NODE_ENV === "production";
  if (v) {
    if (isProd && (v === devFallback || v.length < 32)) {
      throw new Error(
        `[rhestra:config] ${key} must be set to a strong value (>= 32 chars, not the development default) in production`
      );
    }
    return v;
  }
  if (isProd) {
    // No persistent secret configured: fall back to a cryptographically
    // random process-unique key (sessions reset on restart) and log loudly,
    // rather than crash the deployment or reuse a predictable value.
    // WebCrypto (not node:crypto): this module also loads in the edge
    // middleware runtime, where node: imports are unavailable.
    const generated = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    // eslint-disable-next-line no-console
    console.warn(
      `[rhestra:config] ${key} is not set. Sessions are signed with a process-unique ephemeral key; set ${key} for stable sessions.`
    );
    return generated;
  }
  return devFallback;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProduction: process.env.NODE_ENV === "production",
  /** Absolute site origin used for metadata, sitemap, robots, canonicals. */
  get siteUrl(): string {
    const raw = optional("NEXT_PUBLIC_SITE_URL") ?? "http://localhost:3000";
    return raw.replace(/\/$/, "");
  },
  /** HMAC secret for signed session cookies. */
  sessionSecret: secret("SESSION_SECRET", "rhestra-dev-session-secret"),
  /** Paystack secret key (sk_live_… / sk_test_…). Absent => no payment provider. */
  paystackSecret: optional("PAYSTACK_SECRET_KEY"),
  /**
   * Local sandbox payment provider. Default OFF: without Paystack keys the
   * billing endpoints answer 503 instead of silently settling invoices for
   * free. Turn it on only for local demos with
   * RHESTRA_PAYMENTS_SANDBOX=enabled (and, in production, also
   * RHESTRA_PAYMENTS_SANDBOX_ALLOW_PROD=true). Tests get it as a test double.
   */
  get paymentsSandboxEnabled(): boolean {
    if (process.env.NODE_ENV === "test") return true;
    if (optional("RHESTRA_PAYMENTS_SANDBOX")?.toLowerCase() !== "enabled") return false;
    if (process.env.NODE_ENV === "production") {
      return optional("RHESTRA_PAYMENTS_SANDBOX_ALLOW_PROD")?.toLowerCase() === "true";
    }
    return true;
  },
  /** Koios preprod API key. Present => live Koios tip reads are attempted. */
  koiosPreprodKey: optional("KOIOS_PREPROD_KEY"),
  /** Koios preprod base URL (no trailing path); overridable for tests/self-hosted. */
  koiosPreprodUrl: optional("KOIOS_PREPROD_URL") ?? "https://preprod.koios.rest/api/v1",
  /**
   * Protocol treasury payment address (bech32). Datum `treasury_pkh` (the
   * settlement/origination fee recipient enforced by the validator) is
   * derived from it at publish time. Unset => engine seed placeholder =>
   * operator-pkh fallback in the datum mapper.
   */
  treasuryAddress: optional("RHESTRA_TREASURY_ADDRESS"),
  /**
   * Koios mainnet API key. Koios JWTs are valid across networks (verified
   * live 2026-12-12), so this defaults to the preprod JWT; set
   * KOIOS_MAINNET_KEY only for a separate mainnet registration.
   */
  koiosMainnetKey: optional("KOIOS_MAINNET_KEY") ?? optional("KOIOS_PREPROD_KEY"),
  /** Koios mainnet base URL (no trailing path); overridable for tests/self-hosted. */
  koiosMainnetUrl: optional("KOIOS_MAINNET_URL") ?? "https://api.koios.rest/api/v1",
  /** RHESTRA_CHAIN_MODE: "preprod" | "mainnet" | "simulated" | undefined. */
  get chainMode(): string | undefined {
    const v = optional("RHESTRA_CHAIN_MODE")?.toLowerCase();
    return v === "preprod" || v === "mainnet" || v === "simulated" ? v : undefined;
  },
  /** True when live Koios preprod reads should be attempted (see koios.ts). */
  get useKoiosPreprod(): boolean {
    if (this.chainMode === "simulated" || this.chainMode === "mainnet") return false;
    return Boolean(this.koiosPreprodKey) || this.chainMode === "preprod";
  },
  /** True when live Koios mainnet reads should be attempted (see koios.ts). */
  get useKoiosMainnet(): boolean {
    if (this.chainMode === "simulated") return false;
    return Boolean(this.koiosMainnetKey) && this.chainMode === "mainnet";
  },
  /**
   * Demo session issuance (POST /api/session) gate. Default OFF everywhere:
   * only the exact value "enabled" turns it on, and under
   * NODE_ENV=production it additionally requires
   * RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true. Read live on every access so
   * tests/operators can toggle it without a code change.
   */
  get demoSessionsEnabled(): boolean {
    if (optional("RHESTRA_DEMO_SESSIONS")?.toLowerCase() !== "enabled") return false;
    if (process.env.NODE_ENV === "production") {
      return optional("RHESTRA_DEMO_SESSIONS_ALLOW_PROD")?.toLowerCase() === "true";
    }
    return true;
  },
  /**
   * Roles offered at self-service signup. Production defaults to member only;
   * elevated operator roles (oracle/arbitrator/governance) are offered in
   * non-production, in demo mode, or when RHESTRA_ALLOW_ROLE_SIGNUP=enabled.
   * The signup API applies the same list server-side.
   */
  get signupRoles(): string[] {
    const all = ["member", "oracle", "arbitrator", "governance"];
    if (optional("RHESTRA_ALLOW_ROLE_SIGNUP")?.toLowerCase() === "enabled") return all;
    if (!this.isProduction || this.demoSessionsEnabled) return all;
    return ["member"];
  },
  /**
   * Demo protocol dataset on first boot. Explicit RHESTRA_SEED_DEMO wins;
   * otherwise seeded in development and empty in production (a real
   * deployment starts with no organizations, commitments or pools, and the
   * console renders empty states until real data arrives).
   */
  get seedDemoState(): boolean {
    const v = optional("RHESTRA_SEED_DEMO")?.toLowerCase();
    if (v === "enabled") return true;
    if (v === "disabled") return false;
    return !this.isProduction;
  },
  /**
   * One-click judge demo login (POST /api/demo-login). Default OFF; only
   * RHESTRA_DEMO_LOGIN=enabled turns it on. Unlike the demo-session harness
   * it never mints arbitrary roles: it issues a fixed member session for the
   * first workspace, so judges can explore without credentials.
   */
  get demoLoginEnabled(): boolean {
    return optional("RHESTRA_DEMO_LOGIN")?.toLowerCase() === "enabled";
  },
  /** Public site info used in JSON-LD and legal pages. */
  contactEmail: optional("RHESTRA_CONTACT_EMAIL") ?? "otemaach@gmail.com",
  /** Resend transactional email (server/email.ts). Unset = emails skipped. */
  resendApiKey: optional("RESEND_API_KEY"),
  // Default sender domain is the account's verified Resend domain
  // (aiazimara.com — free plan allows one domain; subdomain senders
  // need their own verified domain, see docs/HYDRA.md sibling notes
  // in scripts/setup-resend.mjs).
  emailFrom: optional("EMAIL_FROM") ?? "Rhestra <noreply@aiazimara.com>",
  /** --- Postgres/Redis migration phase-1 (append-only; see MIGRATION-POSTGRES-REDIS.md) --- */
  /** Protocol-lock backend: "redis" only when explicitly selected; default "memory". */
  get lockBackend(): "memory" | "redis" {
    return optional("RHESTRA_LOCK_BACKEND")?.toLowerCase() === "redis" ? "redis" : "memory";
  },
  /** Rate-limit store backend: "redis" only when explicitly selected; default "memory". */
  get ratelimitBackend(): "memory" | "redis" {
    return optional("RHESTRA_RATELIMIT_BACKEND")?.toLowerCase() === "redis" ? "redis" : "memory";
  },
  /** Redis connection URL (redis://…@127.0.0.1:6379/0). Absent => memory backends. */
  redisUrl: optional("REDIS_URL"),
  /** Postgres connection URL. When set, enables the write-only projection writer. */
  databaseUrl: optional("DATABASE_URL"),
  /** True when the Postgres projection writer should run after JSON persists. */
  get projectionEnabled(): boolean {
    return Boolean(this.databaseUrl);
  },
  /** Geo metadata (product base: Nairobi, Kenya - Africa-to-global). */
  geo: {
    region: "KE-01",
    placename: "Nairobi",
    position: "-1.286389;36.817223",
  },
} as const;

export type AppConfig = typeof config;
