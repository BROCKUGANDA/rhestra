import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import path from "path";
import { buildSeed, type SeedState } from "./seed";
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
      if (parsed?.commitments?.length && parsed?.pools?.length) {
        state = parsed;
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
  state = buildSeed();
  chain = new ChainSim({ startedAt: state.seededAt, network: config.chainMode === "mainnet" ? "mainnet" : "preprod" });
  persistNow();
  return state;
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
