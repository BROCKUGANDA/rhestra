import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { logger } from "./logger";
import { rateLimit, clientIp } from "./rate-limit";
import { isWorkspaceIdFormat } from "@/lib/protocol/workspaces";
import type { Role } from "@/lib/protocol/rbac";

/**
 * Local credential accounts for the RHESTRA console.
 *
 * Design constraints:
 *  - Passwords are never stored, logged or returned. Only a scrypt
 *    (N=16384, r=8, p=1) derived key with a per-account random salt.
 *  - Verification is constant-time; failures are rate limited per IP and
 *    per account (5 consecutive failures lock the account for 15 minutes).
 *  - Accounts persist to `.data/accounts.json` with atomic write/rename so
 *    the registry survives restarts without a database dependency.
 *  - Email is normalized to lowercase for identity; the display label is
 *    separate and never used for lookup.
 */

const log = logger("accounts");

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number }
) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const KEY_LEN = 64;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

/** Workspaces available in the simulated preprod deployment. */
export { WORKSPACES } from "@/lib/protocol/workspaces";

export interface AccountRecord {
  id: string;
  email: string;
  label: string;
  orgId: string;
  /** Console role bound to this account's sessions (RBAC). */
  role: Role;
  hash: string; // "scrypt$<saltB64>$<keyB64>"
  createdAt: number;
  failedAttempts: number;
  lockedUntil: number | null;
}

interface AccountFile {
  version: 1;
  accounts: AccountRecord[];
}

const DATA_DIR = process.env.RHESTRA_DATA_DIR || join(process.cwd(), ".data");
const DATA_FILE = join(DATA_DIR, "accounts.json");

let cache: AccountFile | null = null;

function load(): AccountFile {
  if (cache) return cache;
  try {
    if (existsSync(DATA_FILE)) {
      const parsed = JSON.parse(readFileSync(DATA_FILE, "utf8")) as AccountFile;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.accounts)) {
        // Accounts created before RBAC existed default to the member role.
        for (const a of parsed.accounts) a.role ??= "member";
        cache = parsed;
        return cache;
      }
    }
  } catch (e) {
    log.error("account registry unreadable, starting empty", {
      error: e instanceof Error ? e.message : String(e),
    });
  }
  cache = { version: 1, accounts: [] };
  return cache;
}

/** Atomic persist: write to a temp file in the same directory, then rename. */
function persist(file: AccountFile): void {
  try {
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DATA_FILE}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
    renameSync(tmp, DATA_FILE);
    cache = file;
  } catch (e) {
    log.error("account registry write failed", {
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = Buffer.from(randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""), "utf8").subarray(0, 16);
  const key = await scrypt(password, salt, KEY_LEN, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    const [scheme, saltB64, keyB64] = hash.split("$");
    if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(keyB64, "base64");
    const actual = await scrypt(password, salt, expected.length, SCRYPT);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export type CreateAccountResult =
  | { ok: true; account: AccountRecord }
  | { ok: false; code: "email_taken" | "invalid_workspace" };

export async function createAccount(opts: {
  email: string;
  password: string;
  label?: string;
  orgId: string;
  role?: Role;
}): Promise<CreateAccountResult> {
  const file = load();
  const email = normalizeEmail(opts.email);
  // Any format-valid workspace id may sign up: seeded workspaces join, new
  // ids create their workspace (provisioned by the signup route).
  if (!isWorkspaceIdFormat(opts.orgId)) return { ok: false, code: "invalid_workspace" };
  if (file.accounts.some((a) => a.email === email)) {
    return { ok: false, code: "email_taken" };
  }
  const account: AccountRecord = {
    id: `acc_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
    email,
    label: (opts.label?.trim() || email.split("@")[0] || "member").slice(0, 40),
    orgId: opts.orgId,
    role: opts.role ?? "member",
    hash: await hashPassword(opts.password),
    createdAt: Date.now(),
    failedAttempts: 0,
    lockedUntil: null,
  };
  file.accounts.push(account);
  persist(file);
  log.info("account created", { accountId: account.id, workspace: account.orgId });
  return { ok: true, account };
}

export type VerifyResult =
  | { ok: true; account: AccountRecord }
  | { ok: false; code: "invalid_credentials" | "locked" | "rate_limited"; retryAfterSeconds?: number };

/** Per-IP attempt throttle layered on top of per-account lockout. */
function ipThrottle(req: Request): { ok: boolean; retryAfterSeconds?: number } {
  const rl = rateLimit(`auth-ip:${clientIp(req)}`, { limit: 12, windowMs: 60_000 });
  return rl.ok ? { ok: true } : { ok: false, retryAfterSeconds: rl.retryAfterSeconds };
}

export async function verifyCredentials(req: Request, email: string, password: string): Promise<VerifyResult> {
  const throttle = ipThrottle(req);
  if (!throttle.ok) {
    return { ok: false, code: "rate_limited", retryAfterSeconds: throttle.retryAfterSeconds };
  }
  const file = load();
  const account = file.accounts.find((a) => a.email === normalizeEmail(email));
  // Uniform failure response: unknown email and wrong password are
  // indistinguishable from the outside (no account enumeration).
  if (!account) {
    await hashPassword(password); // equalize timing with the real hash path
    return { ok: false, code: "invalid_credentials" };
  }
  if (account.lockedUntil && account.lockedUntil > Date.now()) {
    return {
      ok: false,
      code: "locked",
      retryAfterSeconds: Math.max(1, Math.ceil((account.lockedUntil - Date.now()) / 1000)),
    };
  }
  if (await verifyPassword(password, account.hash)) {
    account.failedAttempts = 0;
    account.lockedUntil = null;
    persist(file);
    return { ok: true, account };
  }
  account.failedAttempts += 1;
  if (account.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    account.lockedUntil = Date.now() + LOCK_WINDOW_MS;
    account.failedAttempts = 0;
    log.warn("account locked", { accountId: account.id });
  }
  persist(file);
  return { ok: false, code: "invalid_credentials" };
}

export function findAccount(email: string): AccountRecord | null {
  const normalized = normalizeEmail(email);
  return load().accounts.find((a) => a.email === normalized) ?? null;
}

/** All account emails in a workspace (for transactional notifications). */
export function accountEmailsForOrg(orgId: string): string[] {
  return [...new Set(load().accounts.filter((a) => a.orgId === orgId).map((a) => a.email))];
}
