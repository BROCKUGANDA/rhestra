import {
  TxBuilder,
  applyParamsToScript,
  output,
  type BuiltTx,
} from "@meshsdk/core";
import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import {
  assertSettlementScale,
  encodeDatum,
  engineCommitmentToDatum,
  MIN_UTXO_LOVELACE,
  OnchainMappingError,
  type CommitmentDatumData,
} from "./commitment-data";
import { COMMITMENT_SPEND_CODE } from "./commitment-spend-code";
import { isMainnetMode, slotLengthMs, systemStartMs } from "./genesis";
import { config } from "@/server/config";
import {
  getOperatorWallet,
  isProviderAuthError,
  type OperatorContext,
} from "./operator-wallet";

/**
 * Real on-chain publish: build the createCommitment (initial lock) tx
 * with MeshJS, sign with the server operator wallet, submit to preprod.
 * The TS engine remains authoritative for app state; this service only
 * produces the on-chain record (tx hash + script address) that the API
 * layer stamps onto the engine commitment.
 *
 * Error staging is explicit so the API/UI can distinguish:
 * - stage "build"  — tx construction/evaluation failed; nothing was
 *   signed or sent. Safe to fix inputs and retry.
 * - stage "sign"   — signing failed. Nothing was sent.
 * - stage "submit" — submission outcome is UNCERTAIN (timeout, network
 *   drop after send): the tx may already be on-chain. Callers must NOT
 *   auto-resubmit; reconcile by tx hash / explorer first.
 */

export class PublishError extends Error {
  readonly stage: "build" | "sign" | "submit" | "provider";
  readonly txHash?: string;
  constructor(message: string, stage: PublishError["stage"], txHash?: string) {
    super(message);
    this.name = "PublishError";
    this.stage = stage;
    this.txHash = txHash;
  }
}

export interface PublishResult {
  txHash: string;
  scriptAddress: string;
  /** Fee lovelace when the builder reports it; 0 when unknown. */
  feeLovelace: number;
}

export type BuildAndSubmit = (input: {
  operator: OperatorContext;
  datum: CommitmentDatumData;
  collateralLovelace: bigint;
}) => Promise<PublishResult>;

export type TxInfoFetcher = (txHash: string) => Promise<unknown>;

export interface PublishDeps {
  getOperator?: () => Promise<OperatorContext>;
  buildAndSubmit?: BuildAndSubmit;
  fetchTxInfo?: TxInfoFetcher;
  /** Block-confirmation polling (bounded). Defaults: 6 tries x 5s. */
  blockPollAttempts?: number;
  blockPollDelayMs?: number;
}

export function parameterizedSpendCode(): string {
  return applyParamsToScript(COMMITMENT_SPEND_CODE, [systemStartMs(), slotLengthMs()]);
}

export function commitmentScriptAddress(
  provider: OperatorContext["provider"],
  txNetwork: "preprod" | "mainnet" = isMainnetMode() ? "mainnet" : "preprod",
): string {
  const builder = new TxBuilder({ network: txNetwork, provider });
  return builder.scriptAddress({ code: parameterizedSpendCode(), version: "V3" });
}

/** Default MeshJS build/sign/submit, mirroring off-chain CommitmentContract
 *  .createCommitment + the deploy script's v2 parts API. */
export const defaultBuildAndSubmit: BuildAndSubmit = async ({ operator, datum, collateralLovelace }) => {
  if (datum.status !== "Draft") {
    throw new PublishError("createCommitment: datum must be Draft", "build");
  }
  if (collateralLovelace < MIN_UTXO_LOVELACE) {
    throw new PublishError("createCommitment: collateral below min lovelace (1 ADA)", "build");
  }
  const code = parameterizedSpendCode();
  const builder = new TxBuilder({ network: operator.txNetwork ?? "preprod", provider: operator.provider });
  const scriptAddress = builder.scriptAddress({ code, version: "V3" });
  let built: BuiltTx;
  try {
    built = await builder.build(
      [
        output({
          address: scriptAddress,
          value: { lovelace: collateralLovelace },
          datum: { type: "inline" as const, data: encodeDatum(datum) },
          label: "commitment",
        }),
      ],
      { payer: operator.wallet }
    );
  } catch (err) {
    if (isProviderAuthError(err)) {
      throw new PublishError("Chain provider authentication failed.", "provider");
    }
    throw new PublishError(
      `Failed to build publish transaction: ${sanitize(err)}`,
      "build"
    );
  }
  try {
    await built.sign();
  } catch (err) {
    throw new PublishError(`Failed to sign publish transaction: ${sanitize(err)}`, "sign");
  }
  let submitted: unknown;
  try {
    submitted = await built.submit();
  } catch (err) {
    if (isProviderAuthError(err)) {
      throw new PublishError("Chain provider authentication failed.", "provider");
    }
    // Outcome uncertain: the tx may have reached the node despite the
    // error/timeout. built.txHash may already be known locally. Reconcile
    // by polling the provider ~30s before declaring uncertainty.
    const known = builtTxHash(built);
    const detail = sanitize(err).slice(0, 200);
    if (known) {
      const info = await pollForBlock(providerFetchTxInfo(operator.provider), known, 6, 5000).catch(() => null);
      if (info && info.blockHeight != null) {
        return { txHash: known, scriptAddress, feeLovelace: builtFeeLovelace(built) };
      }
    }
    throw new PublishError(
      "Submission outcome is uncertain — the transaction may already be on-chain. " +
        `Do not resubmit; reconcile by tx hash in an explorer first. (provider detail: ${detail})`,
      "submit",
      known
    );
  }
  const txHash =
    builtTxHash(built) ?? (typeof submitted === "string" ? submitted : undefined);
  if (!txHash) {
    throw new PublishError(
      "Submission returned no tx hash; outcome is uncertain. Do not resubmit until reconciled.",
      "submit"
    );
  }
  return { txHash, scriptAddress, feeLovelace: builtFeeLovelace(built) };
};

/** BuiltTx.txHash is present on Mesh v2 builds after submit; read it via
 *  a narrowing guard rather than an unchecked cast at the call site. */
export function builtTxHash(built: BuiltTx): string | undefined {
  if (built && typeof built === "object" && "txHash" in built) {
    const v = built.txHash;
    return typeof v === "string" && v ? v : undefined;
  }
  return undefined;
}

export function builtFeeLovelace(built: BuiltTx): number {
  if (built && typeof built === "object" && "fee" in built) {
    const n = Number(built.fee);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  return 0;
}


export function sanitize(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  // Never echo anything key-shaped back to the client.
  return msg.replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]").slice(0, 600);
}

export interface BlockInfo {
  blockHeight: number | null;
  slot: number | null;
}

/** Normalise Blockfrost/Koios tx-info shapes into block/slot. */
export function normalizeTxInfo(raw: unknown): BlockInfo {
  const obj: Record<string, unknown> = Array.isArray(raw)
    ? ((raw[0] ?? {}) as Record<string, unknown>)
    : ((raw ?? {}) as Record<string, unknown>);
  const num = (...keys: string[]): number | null => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
    }
    return null;
  };
  return {
    blockHeight: num("block_height", "blockHeight", "block"),
    slot: num("block_slot", "slot", "abs_slot"),
  };
}

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export function providerFetchTxInfo(provider: OperatorContext["provider"]): TxInfoFetcher {
  return (txHash: string) => {
    if (provider && typeof provider === "object" && "fetchTxInfo" in provider) {
      const fn = provider.fetchTxInfo;
      if (typeof fn === "function") return fn.call(provider, txHash);
    }
    return Promise.reject(new Error("provider has no fetchTxInfo"));
  };
}

/** Bounded block-confirmation poll shared by publish + lifecycle steps. */
export async function pollForBlock(
  fetchTxInfo: TxInfoFetcher,
  txHash: string,
  attempts = 6,
  delayMs = 5000,
): Promise<BlockInfo> {
  let block: BlockInfo = { blockHeight: null, slot: null };
  for (let i = 0; i < attempts; i++) {
    try {
      const info = normalizeTxInfo(await fetchTxInfo(txHash));
      if (info.blockHeight != null) return info;
      block = info;
    } catch {
      /* not indexed yet */
    }
    if (i < attempts - 1 && delayMs > 0) await sleep(delayMs);
  }
  return block;
}

export interface OnchainPublishOutcome {
  result: PublishResult;
  block: BlockInfo;
}

/**
 * Publish one engine Draft commitment on-chain. Pure orchestration over
 * injectable seams (operator wallet, builder, tx-info fetcher) so the
 * success path is unit-testable without network access.
 */
export async function publishCommitmentOnChain(
  input: { commitment: Commitment; reservations: Reservation[]; params: ProtocolParams },
  deps: PublishDeps = {}
): Promise<OnchainPublishOutcome> {
  const getOperator = deps.getOperator ?? getOperatorWallet;
  let operator: OperatorContext;
  try {
    operator = await getOperator();
  } catch (err) {
    if (isProviderAuthError(err)) {
      throw new PublishError("Chain provider authentication failed.", "provider");
    }
    throw new PublishError(`Operator wallet unavailable: ${sanitize(err)}`, "provider");
  }
  let datum: CommitmentDatumData;
  try {
    // Fee monetization: configured treasury address wins over the engine
    // seed placeholder so settlement/origination fees accrue to the
    // protocol treasury wallet (validator enforces fee -> treasury_pkh).
    const params = config.treasuryAddress
      ? { ...input.params, treasuryAddress: config.treasuryAddress }
      : input.params;
    datum = engineCommitmentToDatum({
      commitment: input.commitment,
      reservations: input.reservations,
      params,
      operatorPkh: operator.pkh,
    });
  } catch (err) {
    if (err instanceof OnchainMappingError) throw err;
    throw err;
  }
  assertSettlementScale(datum);
  const buildAndSubmit = deps.buildAndSubmit ?? defaultBuildAndSubmit;
  const result = await buildAndSubmit({
    operator,
    datum,
    collateralLovelace: datum.collateralAmount,
  });

  // Bounded block-confirmation poll (provider caches lag a few seconds).
  const fetchTxInfo: TxInfoFetcher =
    deps.fetchTxInfo ?? providerFetchTxInfo(operator.provider);
  const attempts = deps.blockPollAttempts ?? 6;
  const delayMs = deps.blockPollDelayMs ?? 5000;
  let block: BlockInfo = { blockHeight: null, slot: null };
  for (let i = 0; i < attempts; i++) {
    try {
      const info = normalizeTxInfo(await fetchTxInfo(result.txHash));
      if (info.blockHeight != null) {
        block = info;
        break;
      }
      block = info;
    } catch {
      /* not indexed yet — keep polling within bounds */
    }
    if (i < attempts - 1 && delayMs > 0) await sleep(delayMs);
  }
  return { result, block };
}

export { OnchainMappingError };
