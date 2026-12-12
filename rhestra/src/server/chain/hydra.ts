import { logger } from "@/server/logger";
import { sanitize } from "./publish";
import type { OperatorContext } from "./operator-wallet";

const log = logger("chain:hydra");

/**
 * Hydra Head adapter (Cardano Layer 2, isomorphic state channel).
 *
 * Topology in use: **delegated/managed single-operator head** — the
 * Rhestra server operates one hydra-node; commitments' script UTxOs
 * can be deposited into the head preserving script address/datum
 * (node-drafted deposit tx, operator partial-signs), spent on L2 with
 * the same validator/rules, and settled back to L1 on close/fanout.
 * L1 lifecycles (publish/fund/settle) remain the default path; Hydra
 * is opt-in per deployment via HYDRA_API_URL (unset = not configured,
 * routes answer feature-off like the operator-wallet gate).
 *
 * Runtime assumption: a reachable hydra-node HTTP API (no auth by
 * default — keep it on a private network / localhost; never expose
 * it publicly). Production nodes need contestationPeriod >= 12h and
 * identical ledger params across parties (docs/HYDRA.md).
 */

export class HydraError extends Error {
  readonly stage: "unconfigured" | "unreachable" | "node" | "sign";
  constructor(message: string, stage: HydraError["stage"]) {
    super(message);
    this.name = "HydraError";
    this.stage = stage;
  }
}

export interface HydraDeps {
  fetchImpl?: typeof fetch;
  apiUrl?: string;
  timeoutMs?: number;
}

export function hydraApiUrl(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const v = env.HYDRA_API_URL?.trim();
  return v ? v.replace(/\/$/, "") : undefined;
}

export function isHydraConfigured(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return Boolean(hydraApiUrl(env));
}

async function hydraFetch(deps: HydraDeps, path: string, init?: RequestInit): Promise<Response> {
  const apiUrl = deps.apiUrl ?? hydraApiUrl();
  if (!apiUrl) throw new HydraError("Hydra is not configured on this server (set HYDRA_API_URL).", "unconfigured");
  const doFetch = deps.fetchImpl ?? fetch;
  try {
    return await doFetch(`${apiUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
    });
  } catch (err) {
    throw new HydraError(`Hydra node unreachable at ${path}: ${sanitize(err).slice(0, 160)}`, "unreachable");
  }
}

async function hydraJson(deps: HydraDeps, path: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  const res = await hydraFetch(deps, path, init);
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
  }
  if (!res.ok) {
    throw new HydraError(`Hydra node ${path} failed (${res.status}): ${sanitize(text).slice(0, 200)}`, "node");
  }
  return { status: res.status, body };
}

export interface HydraStatus {
  configured: boolean;
  reachable: boolean;
  utxoCount: number | null;
  snapshotNumber: number | null;
  signatures: number | null;
}

export async function getHydraStatus(deps: HydraDeps = {}): Promise<HydraStatus> {
  const base: HydraStatus = { configured: Boolean(deps.apiUrl) || isHydraConfigured(), reachable: false, utxoCount: null, snapshotNumber: null, signatures: null };
  if (!base.configured) return base;
  try {
    const utxoRes = await hydraFetch(deps, "/snapshot/utxo");
    if (utxoRes.ok) {
      const body = (await utxoRes.json().catch(() => null)) as Record<string, unknown> | null;
      base.reachable = true;
      base.utxoCount = body && typeof body === "object" ? Object.keys(body).length : null;
    }
    const snapRes = await hydraFetch(deps, "/snapshot");
    if (snapRes.ok) {
      const body = (await snapRes.json().catch(() => null)) as { snapshot?: { number?: unknown }; signatures?: { multiSignature?: unknown[] } } | null;
      const n = body?.snapshot?.number;
      base.snapshotNumber = typeof n === "number" ? n : null;
      base.signatures = Array.isArray(body?.signatures?.multiSignature) ? body.signatures.multiSignature.length : null;
    }
    return base;
  } catch (err) {
    log.warn("hydra status check failed", { detail: sanitize(err).slice(0, 160) });
    return base;
  }
}

export type HydraCommand = "init" | "close" | "fanout";

/** Post a head-lifecycle command to the node (init/close/fanout). */
export async function hydraCommand(action: HydraCommand, deps: HydraDeps = {}): Promise<{ status: number }> {
  const { status } = await hydraJson(deps, `/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  log.info("hydra command posted", { action, status });
  return { status };
}

/** Submit a signed Conway-era tx CBOR to the head (L2 submission). */
export async function submitL2Tx(cborHex: string, deps: HydraDeps = {}): Promise<{ status: number }> {
  const { status } = await hydraJson(deps, "/cardano-transaction", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "Tx ConwayEra", description: "Rhestra L2 transaction", cborHex }),
  });
  return { status };
}

/**
 * Plain-UTxO deposit: the node drafts the deposit tx from the UTxO
 * object, the operator wallet adds its witness (partial sign,
 * preserving the node's witness), and the completed tx is submitted
 * to L1 through the node API. For script-UTxO deposits that must
 * preserve script address/datum on L2, use the blueprint path
 * (docs/HYDRA.md) — node evaluates and balances the blueprint tx.
 */
export async function depositPlainUtxo(
  utxoObject: unknown,
  operator: OperatorContext,
  deps: HydraDeps = {},
): Promise<{ draftTxHash?: string }> {
  const { body } = await hydraJson(deps, "/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utxo: utxoObject }),
  });
  const draft = body as { cborHex?: unknown } | null;
  if (!draft || typeof draft.cborHex !== "string") {
    throw new HydraError("Hydra node returned no draft deposit transaction.", "node");
  }
  let signed: string;
  try {
    signed = await operator.wallet.signTx(draft.cborHex, true);
  } catch (err) {
    throw new HydraError(`Failed to sign Hydra deposit: ${sanitize(err).slice(0, 160)}`, "sign");
  }
  await submitL2Tx(signed, deps);
  return {};
}
