import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import path from "path";
import { buildSeed, emptySeed, type SeedState } from "./seed";
import { ChainSim } from "./chain";
import { config } from "./config";
import { KoiosPreprodReader, shouldUseKoiosMainnet, shouldUseKoiosPreprod } from "./koios";
import { projectStateSnapshotFireAndForget } from "./projection";
import type { ChainState } from "@/lib/protocol/types";

/**
 * File-backed protocol store.
 *
 * The engine mutates an in-memory state object; every mutation ends with a
 * debounced atomic write to .data/rhestra-state.json so the protocol state
 * survives process restarts, the same contract a real indexer-backed store
 * would honor.
 */

const DATA_DIR = process.env.RHESTRA_DATA_DIR || path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "rhestra-state.json");

let state: SeedState | null = null;
let chain: ChainSim | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

/** Live Koios preprod reader (read-only). Null unless config selects it. */
let koiosReader: KoiosPreprodReader | null = null;
let lastChainRefreshAt = 0;
const CHAIN_REFRESH_MS = 20_000;

let koiosNetwork: "preprod" | "mainnet" = "preprod";

function getKoiosReader(): KoiosPreprodReader | null {
  if (shouldUseKoiosMainnet({ apiKey: config.koiosMainnetKey, chainMode: config.chainMode })) {
    koiosNetwork = "mainnet";
    koiosReader ??= new KoiosPreprodReader({
      baseUrl: config.koiosMainnetUrl,
      apiKey: config.koiosMainnetKey,
    });
    return koiosReader;
  }
  if (!shouldUseKoiosPreprod({ apiKey: config.koiosPreprodKey, chainMode: config.chainMode })) {
    return null;
  }
  koiosNetwork = "preprod";
  koiosReader ??= new KoiosPreprodReader({
    baseUrl: config.koiosPreprodUrl,
    apiKey: config.koiosPreprodKey,
  });
  return koiosReader;
}

/**
 * Refresh the live tip (bounded, cached). Success applies the Koios tip to
 * ChainSim (snapshot mode becomes "preprod"); failure clears any stale live
 * tip so the snapshot honestly falls back to mode:"simulated".
 */
export async function refreshChain(force = false): Promise<ChainState> {
  load();
  const c = chain!;
  const reader = getKoiosReader();
  if (!reader) return c.snapshot();
  const now = Date.now();
  if (!force && now - lastChainRefreshAt < CHAIN_REFRESH_MS && !reader.isRefreshing) {
    return c.snapshot();
  }
  if (!reader.isRefreshing) lastChainRefreshAt = now;
  const tip = await reader.refresh();
  if (tip) c.applyLiveTip({ ...tip, network: koiosNetwork });
  else c.clearLiveTip();
  return c.snapshot();
}

/** Kick a background refresh when no live tip (or a stale one) is held. */
function maybeRefreshChain(): void {
  if (!getKoiosReader()) return;
  const c = chain!;
  if (c.isLive && Date.now() - lastChainRefreshAt < CHAIN_REFRESH_MS) return;
  void refreshChain().catch(() => {
    // refreshChain never throws on Koios failure (falls back to simulated);
    // this guards only against unexpected errors.
    c.clearLiveTip();
  });
}

/** Preserve an unreadable/invalid state file for forensics before reseeding. */
function backupCorruptFile(err?: unknown): void {
  try {
    const backup = `${DATA_FILE}.corrupt-${Date.now()}`;
    renameSync(DATA_FILE, backup);
    console.error(
      `[rhestra:store] corrupt state file backed up to ${backup}${err ? `: ${String(err).slice(0, 200)}` : ""}`,
    );
  } catch {
    console.error("[rhestra:store] corrupt state file could not be backed up; reseeding");
  }
}

function load(): SeedState {
  if (state) return state;
  if (existsSync(DATA_FILE)) {
    try {
      const raw = readFileSync(DATA_FILE, "utf8");
      const parsed = JSON.parse(raw) as SeedState;
      // Validate minimally; reseed on structural mismatch.
      if (parsed?.commitments && parsed?.pools && parsed?.organizations && parsed?.params) {
        state = parsed;
        if (config.seedDemoState && ensureDemoSubscriptions(state)) persistNow();
        chain = new ChainSim({ startedAt: parsed.seededAt, network: config.chainMode === "mainnet" ? "mainnet" : "preprod" });
        return state;
      }
      // Valid JSON but not a protocol state: preserve it before reseeding
      // instead of silently overwriting someone's data file.
      backupCorruptFile();
    } catch (err) {
      backupCorruptFile(err);
      // fall through to reseed
    }
  }
  mkdirSync(DATA_DIR, { recursive: true });
  // Real deployments start empty; the demo dataset is opt-in (see
  // config.seedDemoState). Every console view renders an empty state.
  state = config.seedDemoState ? buildSeed() : emptySeed();
  chain = new ChainSim({ startedAt: state.seededAt, network: config.chainMode === "mainnet" ? "mainnet" : "preprod" });
  persistNow();
  return state;
}

/**
 * Backfill demo-org subscriptions into persisted states seeded before those
 * rows existed (entitlement gates would otherwise treat demo orgs as
 * read-only Community). Idempotent; also renews expired demo rows.
 */
function ensureDemoSubscriptions(s: SeedState): boolean {
  const now = Date.now();
  const demo = [
    { id: "SUB-KILIFI01", orgId: "org_kilifi", planId: "professional" },
    { id: "SUB-AMANI01", orgId: "org_amani", planId: "professional" },
    { id: "SUB-HORIZON01", orgId: "org_horizon", planId: "business" },
    { id: "SUB-SOLARA01", orgId: "org_solara", planId: "professional" },
  ];
  let changed = false;
  s.subscriptions ??= [];
  for (const d of demo) {
    const existing = s.subscriptions.find((x) => x.id === d.id);
    if (!existing) {
      s.subscriptions.push({
        ...d,
        status: "active",
        startedAt: now - 30 * 86_400_000,
        renewsAt: now + 15 * 86_400_000,
      } as SeedState["subscriptions"][number]);
      changed = true;
    } else if (existing.renewsAt <= now) {
      existing.renewsAt = now + 15 * 86_400_000;
      existing.status = "active";
      changed = true;
    }
  }
  return changed;
}

export function getState(): SeedState {
  return load();
}

export function getChain(): ChainSim {
  load();
  maybeRefreshChain();
  return chain!;
}

/** Schedule an atomic persistence write (coalesced). */
export function persist(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      persistNow();
    } catch (err) {
      console.error(`[rhestra:store] persist failed: ${String(err).slice(0, 200)}`);
    }
  }, 120);
}

function persistNow(): void {
  if (!state) return;
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(state), "utf8");
  renameSync(tmp, DATA_FILE);
  // Phase-1 Postgres projection (write-only, fire-and-forget): runs only
  // when DATABASE_URL is set and can never block/fail the JSON write above.
  // Version is wall-clock ms so the SQL >= guard stays monotonic across restarts.
  projectStateSnapshotFireAndForget(state, Date.now());
}

export function pushEvent(
  ev: Omit<SeedState["events"][number], "id"> & { id?: string }
): void {
  const s = getState();
  const id = ev.id ?? `PE-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  s.events.unshift({ ...ev, id });
  if (s.events.length > 400) s.events.length = 400;
  persist();
}
