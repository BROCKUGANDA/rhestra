import { z } from "zod";
import { logger } from "./logger";

/**
 * Koios preprod READ adapter (Phase B).
 *
 * Read-only on purpose: tip/epoch reads come from the real preprod network
 * via Koios; transaction building/submission stays simulated until a write
 * adapter lands. Hosted Blockfrost preprod is NOT used (it shuts down
 * 2026-12-30 — see docs/RESEARCH.md §4).
 *
 * Every read is bounded (AbortController timeout, at most 2 attempts with
 * backoff). Any failure returns null so callers fall back to ChainSim with
 * mode:"simulated" — a failed read must never be presented as live preprod.
 */
const log = logger("chain.koios");

export interface KoiosTip {
  slot: number;
  blockHeight: number;
  epoch: number;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface KoiosReaderOptions {
  baseUrl: string;
  apiKey?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  /** Total attempts per refresh (bounded retry, per spec: 2 tries). */
  attempts?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Selection: Koios is used when a key is configured OR RHESTRA_CHAIN_MODE
 * is "preprod". An explicit "simulated" always wins (operator kill-switch).
 */
export function shouldUseKoiosPreprod(input: {
  apiKey?: string;
  chainMode?: string;
}): boolean {
  const mode = input.chainMode?.trim().toLowerCase();
  if (mode === "simulated" || mode === "mainnet") return false;
  return Boolean(input.apiKey?.trim()) || mode === "preprod";
}

/**
 * Mainnet selection: only when RHESTRA_CHAIN_MODE is explicitly "mainnet"
 * (a key alone never silently switches networks). "simulated" always wins.
 * Koios JWTs are network-agnostic, so the preprod JWT works here too.
 */
export function shouldUseKoiosMainnet(input: {
  apiKey?: string;
  chainMode?: string;
}): boolean {
  const mode = input.chainMode?.trim().toLowerCase();
  if (mode === "simulated") return false;
  return mode === "mainnet" && Boolean(input.apiKey?.trim());
}

/**
 * GET /tip returns a single-entry array, e.g.
 * [{ "epoch_no": 672, "abs_slot": 205354520, "block_height": 14311585, … }]
 * The slot field is `abs_slot` on the wire (`absolute_slot` accepted too).
 * `epoch_no` rides along on the tip, so /epoch_info is not needed here.
 */
const tipEntrySchema = z
  .object({
    epoch_no: z.number(),
    abs_slot: z.number().optional(),
    absolute_slot: z.number().optional(),
    block_height: z.number().optional(),
    block_no: z.number().optional(),
  })
  .transform((v) => ({
    epoch: v.epoch_no,
    slot: v.abs_slot ?? v.absolute_slot,
    blockHeight: v.block_height ?? v.block_no,
  }));

const tipResponseSchema = z.array(tipEntrySchema).min(1);

async function fetchOnce(
  url: string,
  headers: Record<string, string>,
  fetchFn: FetchFn,
  timeoutMs: number
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`Koios HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch and validate the Koios preprod tip. Throws after bounded retries. */
export async function fetchKoiosTip(opts: KoiosReaderOptions): Promise<KoiosTip> {
  const fetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 5000;
  const attempts = opts.attempts ?? 2;
  const backoffMs = opts.backoffMs ?? 250;
  const sleep = opts.sleep ?? ((ms) => { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, ms); return promise; });
  const headers: Record<string, string> = { accept: "application/json" };
  const apiKey = opts.apiKey?.trim();
  if (apiKey) headers["x-api-key"] = apiKey;
  const url = `${opts.baseUrl.replace(/\/$/, "")}/tip`;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const raw = await fetchOnce(url, headers, fetchFn, timeoutMs);
      const [tip] = tipResponseSchema.parse(raw);
      if (tip.slot === undefined || tip.blockHeight === undefined) {
        throw new Error("Koios tip missing slot/block fields");
      }
      return { slot: tip.slot, blockHeight: tip.blockHeight, epoch: tip.epoch };
    } catch (err) {
      lastErr = err;
      if (attempt < attempts) await sleep(backoffMs * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Caching refresh wrapper: dedupes concurrent refreshes and never throws —
 * failure is logged and reported as null so the caller keeps ChainSim.
 */
export class KoiosPreprodReader {
  private readonly opts: KoiosReaderOptions;
  private readonly now: () => number;
  private inFlight: Promise<KoiosTip | null> | null = null;
  private lastGood: KoiosTip | null = null;
  private lastGoodAt = 0;

  constructor(opts: KoiosReaderOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  get tip(): KoiosTip | null {
    return this.lastGood;
  }

  get tipAt(): number {
    return this.lastGoodAt;
  }

  get isRefreshing(): boolean {
    return this.inFlight !== null;
  }

  async refresh(): Promise<KoiosTip | null> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = fetchKoiosTip(this.opts)
      .then((tip) => {
        this.lastGood = tip;
        this.lastGoodAt = this.now();
        return tip;
      })
      .catch((err) => {
        log.warn("Koios preprod tip read failed; falling back to simulated chain", {
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }
}
