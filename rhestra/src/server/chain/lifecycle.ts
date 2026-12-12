import {
  TxBuilder,
  applyParamsToScript,
  deserializeDatum,
  guard,
  output,
  pubKeyAddress,
  serializeAddressObj,
  spend,
  validity,
  type BuiltTx,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";
import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import {
  commitmentIdToDatumId,
  decodeDatum,
  encodeDatum,
  encodeRedeemer,
  fullRepaymentOf,
  OnchainMappingError,
  planActivate,
  planExecuteSettle,
  planFund,
  planPrepareSettle,
  summarizeWaterfall,
  type CommitmentDatumData,
  type CommitmentRedeemerData,
  type OnchainWaterfallSummary,
  type SettlePayout,
} from "./commitment-data";
import { COMMITMENT_SPEND_CODE } from "./commitment-spend-code";
import { slotLengthMs, systemStartMs, timestampToSlot } from "./genesis";
import { logger } from "@/server/logger";
import {
  getOperatorWallet,
  isProviderAuthError,
  type OperatorContext,
} from "./operator-wallet";
import {
  builtFeeLovelace,
  builtTxHash,
  pollForBlock,
  providerFetchTxInfo,
  PublishError,
  sanitize,
  type BlockInfo,
  type PublishResult,
  type TxInfoFetcher,
} from "./publish";

const log = logger("chain:lifecycle");

/**
 * On-chain fund + settle orchestration (Cardsano preprod), mirroring
 * off-chain CommitmentContract builders:
 *   fund:   [activate: Draft->Published spend] -> FundCommitment /
 *           CompleteFunding spend (provider = operator wallet).
 *           The activate step exists because /api/chain/publish only
 *           creates the initial Draft lock (createCommitment); the
 *           validator PublishCommitment spend is the first spend.
 *   settle: [prepare: Funded->Settling] -> ExecuteSettle (locked nonce,
 *           deterministic waterfall payouts).
 * The TS engine stays authoritative; callers stamp additive records.
 * Staged PublishError semantics match publish.ts: build/sign safe to
 * retry, submit = uncertain (never auto-resubmit).
 */

export interface ResolvedOnchain {
  utxo: UTxO;
  datum: CommitmentDatumData;
  lovelace: bigint;
}

export type LifecycleAction =
  | "activate"
  | "fund"
  | "completeFunding"
  | "prepareSettle"
  | "executeSettle";

export interface LifecycleStep {
  action: LifecycleAction;
  resolved: ResolvedOnchain;
  redeemer: CommitmentRedeemerData;
  signerPkh: string;
  nextDatum?: CommitmentDatumData;
  continuingLovelace?: bigint;
  payouts?: SettlePayout[];
  validity?: { invalidBefore?: number; invalidHereafter?: number };
}

export type StepSubmitter = (input: {
  operator: OperatorContext;
  step: LifecycleStep;
}) => Promise<PublishResult>;

export type ResolveCommitment = (input: {
  operator: OperatorContext;
  scriptAddress: string;
  datumId: string;
}) => Promise<ResolvedOnchain>;

export interface LifecycleDeps {
  getOperator?: () => Promise<OperatorContext>;
  resolveCommitment?: ResolveCommitment;
  submitStep?: StepSubmitter;
  fetchTxInfo?: TxInfoFetcher;
  blockPollAttempts?: number;
  blockPollDelayMs?: number;
  /** Current absolute preprod slot seam (default: wall-clock conversion). */
  nowSlot?: () => number;
  /** Bounded wait for the funding window to open after activation (default 600_000ms). */
  windowWaitMs?: number;
  windowPollMs?: number;
}

export interface LifecycleStepOutcome {
  action: LifecycleAction;
  txHash: string;
  feeLovelace: number;
  blockHeight: number | null;
  slot: number | null;
  scriptAddress: string;
}

function spendCode(): string {
  return applyParamsToScript(COMMITMENT_SPEND_CODE, [systemStartMs(), slotLengthMs()]);
}

export function lifecycleScriptAddress(
  provider: OperatorContext["provider"],
  txNetwork: "preprod" | "mainnet" = "preprod",
): string {
  const builder = new TxBuilder({ network: txNetwork, provider });
  return builder.scriptAddress({ code: spendCode(), version: "V3" });
}

/** Bech32 payment-only address for a key hash (validator asserts this shape). */
export function addressOfPkh(pkhHex: string, networkId: 0 | 1 = 0): string {
  return serializeAddressObj(pubKeyAddress(pkhHex), networkId);
}

function lovelaceOf(utxo: UTxO): bigint {
  let total = 0n;
  for (const a of utxo.output.amount) {
    if (a.unit === "lovelace") total += BigInt(a.quantity);
  }
  return total;
}

export const defaultResolveCommitment: ResolveCommitment = async ({
  operator,
  scriptAddress,
  datumId,
}) => {
  let utxos: UTxO[];
  try {
    utxos = await operator.provider.fetchAddressUTxOs(scriptAddress);
  } catch (err) {
    if (isProviderAuthError(err)) throw new PublishError("Chain provider authentication failed.", "provider");
    throw new PublishError(`Failed to resolve on-chain commitment: ${sanitize(err)}`, "build");
  }
  const matches: ResolvedOnchain[] = [];
  for (const utxo of utxos) {
    const pd = utxo.output.plutusData;
    if (!pd) continue;
    try {
      const datum = decodeDatum(deserializeDatum(pd));
      if (datum.id === datumId) matches.push({ utxo, datum, lovelace: lovelaceOf(utxo) });
    } catch {
      /* not a commitment datum */
    }
  }
  if (matches.length !== 1) {
    throw new OnchainMappingError(
      `Expected exactly 1 on-chain UTxO for this commitment at the script address, found ${matches.length}.`,
      "onchain_utxo_not_found",
    );
  }
  return matches[0]!;
};

async function signAndSubmit(built: BuiltTx, label: string, operator?: OperatorContext): Promise<PublishResult & { scriptAddress: string }> {
  try {
    await built.sign();
  } catch (err) {
    throw new PublishError(`Failed to sign ${label} transaction: ${sanitize(err)}`, "sign");
  }
  let submitted: unknown;
  try {
    submitted = await built.submit();
  } catch (err) {
    if (isProviderAuthError(err)) throw new PublishError("Chain provider authentication failed.", "provider");
    const detail = sanitize(err).slice(0, 200);
    const knownHash = builtTxHash(built);
    log.warn("lifecycle submit failed; outcome uncertain", { label, detail, txHash: knownHash });
    // Reconcile before declaring uncertainty: a client-side submit error
    // (timeout, connection reset) can still have landed on-chain. Poll
    // the provider for ~30s; only then surface submit_uncertain.
    if (operator && knownHash) {
      const info = await pollForBlock(providerFetchTxInfo(operator.provider), knownHash, 12, 5000).catch(() => null);
      if (info && info.blockHeight != null) {
        return { txHash: knownHash, scriptAddress: "", feeLovelace: builtFeeLovelace(built) };
      }
    }
    throw new PublishError(
      "Submission outcome is uncertain — the transaction may already be on-chain. " +
        `Do not resubmit; reconcile by tx hash in an explorer first. (provider detail: ${detail})`,
      "submit",
      knownHash,
    );
  }
  const txHash = builtTxHash(built) ?? (typeof submitted === "string" ? submitted : undefined);
  if (!txHash) {
    throw new PublishError("Submission returned no tx hash; outcome is uncertain. Do not resubmit until reconciled.", "submit");
  }
  return { txHash, scriptAddress: "", feeLovelace: builtFeeLovelace(built) };
}

/** Default MeshJS step submitter, mirroring off-chain CommitmentContract parts. */
export const defaultSubmitStep: StepSubmitter = async ({ operator, step }) => {
  const code = spendCode();
  const builder = new TxBuilder({ network: operator.txNetwork ?? "preprod", provider: operator.provider });
  const scriptAddress = builder.scriptAddress({ code, version: "V3" });
  const { datum } = step.resolved;
  const parts: TxPart[] = [
    spend.plutus({
      utxo: step.resolved.utxo,
      script: { code, version: "V3" as const },
      redeemer: { data: encodeRedeemer(step.redeemer) },
      label: "commitment",
    }),
    guard.pubKey({ address: addressOfPkh(step.signerPkh, operator.networkId ?? 0) }),
  ];
  if (step.nextDatum && step.continuingLovelace !== undefined) {
    parts.push(
      output({
        address: scriptAddress,
        value: { lovelace: step.continuingLovelace },
        datum: { type: "inline" as const, data: encodeDatum(step.nextDatum) },
        label: "continuing",
      }),
    );
  }
  for (const p of step.payouts ?? []) {
    parts.push(output({ address: addressOfPkh(p.toPkh, operator.networkId ?? 0), value: { lovelace: p.amount } }));
  }
  if (step.validity && (step.validity.invalidBefore !== undefined || step.validity.invalidHereafter !== undefined)) {
    parts.push(validity(step.validity));
  }
  void datum;
  let built: BuiltTx;
  try {
    built = await builder.build(parts, { payer: operator.wallet });
  } catch (err) {
    if (isProviderAuthError(err)) throw new PublishError("Chain provider authentication failed.", "provider");
    throw new PublishError(`Failed to build ${step.action} transaction: ${sanitize(err)}`, "build");
  }
  const result = await signAndSubmit(built, step.action, operator);
  return { ...result, scriptAddress };
};

async function getOperator(deps: LifecycleDeps): Promise<OperatorContext> {
  try {
    return await (deps.getOperator ?? getOperatorWallet)();
  } catch (err) {
    if (isProviderAuthError(err)) throw new PublishError("Chain provider authentication failed.", "provider");
    throw new PublishError(`Operator wallet unavailable: ${sanitize(err)}`, "provider");
  }
}

async function submitAndPoll(
  step: LifecycleStep,
  operator: OperatorContext,
  deps: LifecycleDeps,
): Promise<LifecycleStepOutcome> {
  const submitStep = deps.submitStep ?? defaultSubmitStep;
  const result = await submitStep({ operator, step });
  const fetchTxInfo = deps.fetchTxInfo ?? providerFetchTxInfo(operator.provider);
  const block: BlockInfo = await pollForBlock(
    fetchTxInfo,
    result.txHash,
    deps.blockPollAttempts ?? 12,
    deps.blockPollDelayMs ?? 5000,
  );
  return {
    action: step.action,
    txHash: result.txHash,
    feeLovelace: result.feeLovelace,
    blockHeight: block.blockHeight,
    slot: block.slot,
    scriptAddress: result.scriptAddress,
  };
}

async function resolveWithRetry(
  deps: LifecycleDeps,
  operator: OperatorContext,
  scriptAddress: string,
  datumId: string,
  attempts: number,
  delayMs: number,
  expectedStatus?: string,
): Promise<ResolvedOnchain> {
  const resolve = deps.resolveCommitment ?? defaultResolveCommitment;
  let lastErr: unknown;
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try {
      const r = await resolve({ operator, scriptAddress, datumId });
      // Status-aware polling: providers cache UTxO sets (~20s), so a
      // resolve right after a landed spend can return the PRE-spend
      // datum (e.g. still Funded after prepareSettle landed). Success
      // without the expected transition is a retryable stale read, not
      // a result — keep polling until the transition is visible.
      if (!expectedStatus || r.datum.status === expectedStatus) return r;
      lastErr = new OnchainMappingError(
        `On-chain datum still ${r.datum.status}, expected ${expectedStatus} (provider cache may be stale).`,
        "stale_onchain_state",
      );
    } catch (err) {
      if (err instanceof PublishError && err.stage === "provider") throw err;
      lastErr = err;
    }
    if (i < attempts - 1 && delayMs > 0) {
      const { promise, resolve: done } = Promise.withResolvers<void>();
      setTimeout(done, delayMs);
      await promise;
    }
  }
  throw lastErr instanceof Error ? lastErr : new OnchainMappingError("Failed to resolve on-chain commitment.");
}

function safeBigInt(value: number, label: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new OnchainMappingError(`${label} must be a non-negative safe integer (lovelace).`, "invalid_amount");
  }
  return BigInt(value);
}

export interface FundOnchainInput {
  commitment: Commitment;
  reservations: Reservation[];
  funding?: {
    reservationId?: string;
    amountLovelace?: number;
    yieldBps?: number;
    poolId?: string;
  };
}

export interface FundOnchainOutcome {
  steps: LifecycleStepOutcome[];
  fundStep: LifecycleStepOutcome;
  activateStep?: LifecycleStepOutcome;
  scriptAddress: string;
  completing: boolean;
  amountLovelace: number;
  yieldBps: number;
}

export async function fundCommitmentOnChain(
  input: FundOnchainInput,
  deps: LifecycleDeps = {},
): Promise<FundOnchainOutcome> {
  const { commitment, reservations } = input;
  if (commitment.asset !== "ada") {
    throw new OnchainMappingError(
      `On-chain fund supports ADA commitments only; "${commitment.asset}" has no preprod policy in the engine.`,
      "unsupported_onchain_asset",
    );
  }
  const operator = await getOperator(deps);
  const scriptAddress = lifecycleScriptAddress(operator.provider, operator.txNetwork ?? "preprod");
  const datumId = commitmentIdToDatumId(commitment.id);
  const attempts = deps.blockPollAttempts ?? 12;
  const delayMs = deps.blockPollDelayMs ?? 5000;
  const steps: LifecycleStepOutcome[] = [];

  let resolved = await resolveWithRetry(deps, operator, scriptAddress, datumId, attempts, delayMs);

  let activateStep: LifecycleStepOutcome | undefined;
  const nowSlot = deps.nowSlot ?? (() => timestampToSlot(Date.now()));
  if (resolved.datum.status === "Draft") {
    if (nowSlot() >= resolved.datum.opensSlot) {
      throw new OnchainMappingError(
        `Funding window already opened (opens slot ${resolved.datum.opensSlot}); the PublishCommitment spend is only valid before it, so this Draft lock can no longer be activated on-chain. Create a new commitment with a future funding window.`,
        "funding_window_missed",
      );
    }
    const plan = planActivate(resolved.datum);
    const activateOnce = (r: ResolvedOnchain) =>
      submitAndPoll(
        {
          action: "activate",
          resolved: r,
          redeemer: plan.redeemer,
          signerPkh: r.datum.originatorPkh,
          nextDatum: plan.next,
          continuingLovelace: r.lovelace,
          validity: { invalidHereafter: r.datum.opensSlot },
        },
        operator,
        deps,
      );
    try {
      activateStep = await activateOnce(resolved);
    } catch (err) {
      // One rebuild+resubmit while the activation validity window remains:
      // the first submit may have been rejected (stale UTxO cache / TTL
      // pressure) without landing — signAndSubmit already reconciled by
      // tx hash, so a still-Draft resolve here means it truly did not land.
      const uncertain = err instanceof PublishError && err.stage === "submit";
      if (!uncertain || nowSlot() >= resolved.datum.opensSlot - 120) throw err;
      const { promise, resolve: wake } = Promise.withResolvers<void>();
      setTimeout(wake, delayMs);
      await promise;
      resolved = await resolveWithRetry(deps, operator, scriptAddress, datumId, attempts, delayMs, "Published");
      if (resolved.datum.status === "Draft") {
        activateStep = await activateOnce(resolved);
      }
    }
    if (activateStep) steps.push(activateStep);
    resolved = await resolveWithRetry(deps, operator, scriptAddress, datumId, attempts, delayMs, "Published");
  }

  // Fund spend is only valid from opensSlot: if activation landed just
  // before the window opened, wait (bounded) for the window instead of
  // submitting an invalid tx.
  if (nowSlot() < resolved.datum.opensSlot) {
    const waitMs = deps.windowWaitMs ?? 600_000;
    const pollMs = deps.windowPollMs ?? 5_000;
    const deadline = Date.now() + waitMs;
    while (nowSlot() < resolved.datum.opensSlot) {
      if (Date.now() >= deadline) {
        throw new OnchainMappingError(
          `Funding window opens at slot ${resolved.datum.opensSlot}; retry funding once it opens (the activation spend already landed${activateStep ? ` as tx ${activateStep.txHash}` : ""}).`,
          "funding_window_not_open",
        );
      }
      const { promise, resolve: wake } = Promise.withResolvers<void>();
      setTimeout(wake, pollMs);
      await promise;
    }
  }

  // Resolve funding terms: explicit reservation, else sole engine
  // reservation, else operator-as-sole-provider for the remaining target.
  const f = input.funding ?? {};
  let reservation: Reservation | undefined;
  if (f.reservationId) {
    reservation = reservations.find((r) => r.id === f.reservationId && r.status === "active");
    if (!reservation) {
      throw new OnchainMappingError(`Active reservation ${f.reservationId} not found for ${commitment.id}.`, "reservation_not_found");
    }
  }
  const active = reservations.filter((r) => r.status === "active");
  const sole = reservation ?? (active.length === 1 ? active[0] : undefined);
  const remaining = resolved.datum.targetAmount - resolved.datum.fundedAmount;
  const amount = f.amountLovelace !== undefined ? safeBigInt(f.amountLovelace, "amountLovelace") : (reservation ? BigInt(reservation.amount) : remaining);
  if (reservation && f.amountLovelace !== undefined && amount !== BigInt(reservation.amount)) {
    throw new OnchainMappingError("amountLovelace does not match the referenced reservation amount.", "invalid_amount");
  }
  if (amount <= 0n) throw new OnchainMappingError("fund: amount must be > 0 (commitment already fully funded on-chain?).", "invalid_amount");
  const yieldBps = f.yieldBps !== undefined ? safeBigInt(f.yieldBps, "yieldBps") : BigInt(sole ? sole.yieldBps : commitment.fees.providerYieldBps);
  const poolId = f.poolId ?? sole?.poolId ?? "";

  const plan = planFund(resolved.datum, {
    providerPkh: operator.pkh,
    amount,
    yieldBps,
    poolId: poolId ? Buffer.from(poolId, "utf8").toString("hex") : "",
  });
  const fundStep = await submitAndPoll(
    {
      action: plan.completing ? "completeFunding" : "fund",
      resolved,
      redeemer: plan.redeemer,
      signerPkh: operator.pkh,
      nextDatum: plan.next,
      continuingLovelace: resolved.lovelace + amount,
      validity: {
        invalidBefore: resolved.datum.opensSlot,
        // Cap the upper bound near now: nodes refuse (PastHorizon) any tx
        // whose invalidHereafter lies beyond the mempool horizon, and
        // closesSlot is typically ~30 days out. A 2h TTL is ample to land
        // (blocks are ~20s) and always inside the horizon.
        invalidHereafter: Math.min(resolved.datum.closesSlot + 1, nowSlot() + 7200),
      },
    },
    operator,
    deps,
  );
  steps.push(fundStep);
  return {
    steps,
    fundStep,
    activateStep,
    scriptAddress,
    completing: plan.completing,
    amountLovelace: Number(amount),
    yieldBps: Number(yieldBps),
  };
}

export interface SettleOnchainInput {
  commitment: Commitment;
  reservations: Reservation[];
  /** Explicit repayment lovelace; when present must equal full repayment
   *  (principal + yield) derived from the on-chain datum reservations —
   *  the validator rejects any other ExecuteSettle repayment input. */
  repaymentLovelace?: number;
}

export interface SettleOnchainOutcome {
  steps: LifecycleStepOutcome[];
  prepareStep?: LifecycleStepOutcome;
  executeStep: LifecycleStepOutcome;
  scriptAddress: string;
  repaymentLovelace: number;
  summary: OnchainWaterfallSummary;
}

export async function settleCommitmentOnChain(
  input: SettleOnchainInput,
  deps: LifecycleDeps = {},
): Promise<SettleOnchainOutcome> {
  const { commitment } = input;
  if (commitment.asset !== "ada") {
    throw new OnchainMappingError(
      `On-chain settle supports ADA commitments only; "${commitment.asset}" has no preprod policy in the engine.`,
      "unsupported_onchain_asset",
    );
  }
  const operator = await getOperator(deps);
  const scriptAddress = lifecycleScriptAddress(operator.provider, operator.txNetwork ?? "preprod");
  const datumId = commitmentIdToDatumId(commitment.id);
  const attempts = deps.blockPollAttempts ?? 12;
  const delayMs = deps.blockPollDelayMs ?? 5000;
  const steps: LifecycleStepOutcome[] = [];

  let resolved = await resolveWithRetry(deps, operator, scriptAddress, datumId, attempts, delayMs);
  let prepareStep: LifecycleStepOutcome | undefined;

  const validateRepayment = (required: bigint) => {
    if (input.repaymentLovelace === undefined) return required;
    const supplied = safeBigInt(input.repaymentLovelace, "repaymentLovelace");
    if (supplied < required) {
      throw new OnchainMappingError(
        `repaymentLovelace ${supplied} is below the required minimum ${required} (principal + provider yield).`,
        "repayment_below_minimum",
      );
    }
    if (supplied > required) {
      throw new OnchainMappingError(
        `repaymentLovelace ${supplied} exceeds the required full repayment ${required}; the validator requires exact equality with principal + provider yield.`,
        "repayment_above_maximum",
      );
    }
    return supplied;
  };

  if (resolved.datum.status === "Funded") {
    const required = fullRepaymentOf(resolved.datum.reservations);
    const repayment = validateRepayment(required);
    const plan = planPrepareSettle(resolved.datum, repayment);
    prepareStep = await submitAndPoll(
      {
        action: "prepareSettle",
        resolved,
        redeemer: plan.redeemer,
        signerPkh: resolved.datum.oraclePkh,
        nextDatum: plan.next,
        continuingLovelace: resolved.lovelace,
      },
      operator,
      deps,
    );
    steps.push(prepareStep);
    resolved = await resolveWithRetry(deps, operator, scriptAddress, datumId, attempts, delayMs, "Settling");
  }

  const execPlan = planExecuteSettle(resolved.datum);
  if (resolved.datum.status === "Funded") {
    // Unreachable (prepare above advances to Settling); guard kept explicit.
    validateRepayment(execPlan.repayment);
  } else {
    validateRepayment(execPlan.repayment);
  }
  const summary = summarizeWaterfall(resolved.datum, execPlan.repayment);
  const executeStep = await submitAndPoll(
    {
      action: "executeSettle",
      resolved,
      redeemer: execPlan.redeemer,
      signerPkh: resolved.datum.oraclePkh,
      payouts: execPlan.payouts,
    },
    operator,
    deps,
  );
  steps.push(executeStep);
  return {
    steps,
    prepareStep,
    executeStep,
    scriptAddress,
    repaymentLovelace: Number(execPlan.repayment),
    summary,
  };
}
