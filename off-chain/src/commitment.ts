import {
  applyParamsToScript,
  BuiltTx,
  IFetcher,
  ISubmitter,
  guard,
  pubKeyAddress,
  NetworkInput,
  output,
  serializeAddressObj,
  spend,
  TxBuilder,
  TxPart,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";
import { bundledBlueprint, findValidator, type Blueprint } from "./contract.js";
import {
  assetUnit,
  CommitmentDatumData,
  CommitmentRedeemerData,
  computeWaterfall,
  decodeDatumHex,
  encodeDatum,
  encodeRedeemer,
  fullRepayment,
  isAdaAsset,
  MIN_UTXO_LOVELACE,
  PayoutLine,
  recoverableOf,
  refundLines,
  ReservationData,
} from "./commitment-data.js";

// MeshJS builders for the RHESTRA commitment lifecycle, against the frozen
// blueprint validator `commitment.commitment.spend` (parameterised by
// system_start_ms / slot_length_ms — see VALIDATORS-REPORT.md). Follows the
// generated GiftCardContract pattern: one TxBuilder, provider seam via
// IFetcher & ISubmitter, every method returns the UNSIGNED BuiltTx
// (`await built.sign()` then `await built.submit()`).
//
// NO reference inputs are used in v1: reservations live in the datum and
// all rates/keys are datum fields, exactly as the validator reads them.
//
// Each builder re-checks the validator's guards while constructing the tx
// (state, signer intent, window slots, exact continuing datum, asset
// conservation, per-line distinct payout outputs >= MIN_UTXO_LOVELACE) and
// throws before building if they would fail on-chain. Final authority
// remains the validator.

export type CommitmentProvider = IFetcher & ISubmitter;

export type CommitmentNetwork = NetworkInput;

export interface CommitmentContractInput {
  provider: CommitmentProvider;
  network: CommitmentNetwork;
  /** JS epoch-ms of slot 0 (genesis system start) for the target network. */
  systemStartMs: bigint;
  /** Slot length in ms (1000 on preview/preprod). */
  slotLengthMs: bigint;
  /** Default signer/payer; overridable per call via opts.payer. */
  wallet?: TxWallet;
  /** Explicit compiled spend code; defaults to the bundled blueprint. */
  validators?: { commitmentSpend: string };
}

export interface PayerData {
  changeAddress: string;
  utxos: UTxO[];
}

export type PayerInput = TxWallet | PayerData;

export interface BuildOpts {
  payer?: PayerInput;
}

export interface ResolvedCommitment {
  utxo: UTxO;
  datum: CommitmentDatumData;
}

export type DatumValue = { lovelace?: bigint } & Record<string, bigint>;

const ADA_UNIT = "lovelace";

export function getCommitmentSpendCode(blueprint: Blueprint): string {
  return findValidator(blueprint, "commitment.spend");
}

export function getBundledCommitmentSpendCode(): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain " +
        "component, then run the off-chain `just build`.",
    );
  }
  return getCommitmentSpendCode(bundledBlueprint);
}

/** Bech32 payment-only address for a key hash — the exact address shape
 * the validator asserts (`address.from_verification_key(pkh)`). */
export function addressOfPkh(pkhHex: string, networkId = 0): string {
  return serializeAddressObj(pubKeyAddress(pkhHex), networkId);
}

function unitOf(policy: string, name: string): string {
  return assetUnit(policy, name);
}

function valueOfUtxo(utxo: UTxO): DatumValue {
  const v: DatumValue = {};
  for (const a of utxo.output.amount) {
    if (a.unit === ADA_UNIT) v.lovelace = BigInt(a.quantity);
    else v[a.unit] = BigInt(a.quantity);
  }
  return v;
}

function qtyOf(v: DatumValue, policy: string, name: string): bigint {
  if (isAdaAsset(policy, name)) return v.lovelace ?? 0n;
  return v[unitOf(policy, name)] ?? 0n;
}

function withQty(
  base: DatumValue,
  policy: string,
  name: string,
  qty: bigint,
  lovelace: bigint,
): DatumValue {
  const v: DatumValue = { ...base, lovelace };
  if (!isAdaAsset(policy, name)) v[unitOf(policy, name)] = qty;
  return v;
}

export class CommitmentContract {
  private readonly provider: CommitmentProvider;
  private readonly wallet?: TxWallet;
  private readonly builder: TxBuilder;
  private readonly spendCbor: string;
  readonly scriptAddress: string;
  readonly systemStartMs: bigint;
  readonly slotLengthMs: bigint;

  constructor(input: CommitmentContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
    });
    const code =
      input.validators?.commitmentSpend ?? getBundledCommitmentSpendCode();
    this.spendCbor = applyParamsToScript(code, [
      input.systemStartMs,
      input.slotLengthMs,
    ]);
    this.systemStartMs = input.systemStartMs;
    this.slotLengthMs = input.slotLengthMs;
    this.scriptAddress = this.builder.scriptAddress({
      code: this.spendCbor,
      version: "V3",
    });
  }

  private payer(opts?: BuildOpts): PayerInput {
    const p = opts?.payer ?? this.wallet;
    if (!p) throw new Error("No payer: pass wallet to constructor or opts.payer");
    return p;
  }

  private spendPart(resolved: ResolvedCommitment, redeemer: CommitmentRedeemerData) {
    return spend.plutus({
      utxo: resolved.utxo,
      script: { code: this.spendCbor, version: "V3" as const },
      redeemer: { data: encodeRedeemer(redeemer) },
      label: "commitment",
    });
  }

  private requireSigner(pkh: string) {
    return guard.pubKey({ address: addressOfPkh(pkh) });
  }

  private continuing(
    resolved: ResolvedCommitment,
    next: CommitmentDatumData,
    value: DatumValue,
  ) {
    return output({
      address: this.scriptAddress,
      value,
      datum: { type: "inline" as const, data: encodeDatum(next) },
      label: "continuing",
    });
  }

  private assertStatus(d: CommitmentDatumData, allowed: string[], action: string) {
    if (!allowed.includes(d.status))
      throw new Error(`${action}: commitment ${d.id} is ${d.status}, expected ${allowed.join("|")}`);
  }

  private assertMinUtxo(value: DatumValue, what: string) {
    if ((value.lovelace ?? 0n) < MIN_UTXO_LOVELACE)
      throw new Error(`${what}: lovelace below validator minimum ${MIN_UTXO_LOVELACE}`);
  }

  /**
   * Minimum-scale guard (prevention for the preprod runs 1–2 lock):
   * recompute the settlement waterfall at `repayment` and refuse if any
   * POSITIVE line is below the validator minimum (1,000,000 lovelace).
   * The validator demands a distinct exact-amount output per line with
   * lovelace >= MIN_UTXO_LOVELACE; for ADA, amount == lovelace, so a
   * dust line can never be paid (exact fails the minimum, merged
   * matches no line, padded breaks exactness) and the commitment would
   * strand in Settling forever. Zero lines (fee/penalty/remainder = 0)
   * are dropped by the waterfall and are fine. Applied at create/publish
   * (projection: full repayment of datum reservations if present, else
   * targetAmount) and authoritatively at prepareSettle with the actual
   * reservations — yield_bps is only chosen at funding time, so the
   * create/publish projection cannot see yield dust with empty
   * reservations. Arbitrator late/dispute re-entries into Settling are
   * NOT guarded (documented residual).
   */
  private assertSettlementScale(d: CommitmentDatumData, repayment: bigint, what: string) {
    if (repayment <= 0n) return;
    const wf = computeWaterfall(d.reservations, repayment, d.settlementFeeBps, d.penaltyBps);
    const lines: { kind: string; amount: bigint }[] = [];
    if (wf.fee > 0n) lines.push({ kind: "fee", amount: wf.fee });
    if (wf.penalty > 0n) lines.push({ kind: "penalty", amount: wf.penalty });
    wf.principalLines.forEach((l, i) => lines.push({ kind: `principal[${i}]`, amount: l.amount }));
    wf.yieldLines.forEach((l, i) => lines.push({ kind: `yield[${i}]`, amount: l.amount }));
    if (wf.remainder > 0n) lines.push({ kind: "remainder", amount: wf.remainder });
    if (
      d.collateralAmount > 0n &&
      !d.collateralReleased &&
      isAdaAsset(d.collateralPolicy, d.collateralName)
    )
      lines.push({ kind: "collateral", amount: d.collateralAmount });
    const dust = lines.filter((l) => l.amount > 0n && l.amount < MIN_UTXO_LOVELACE);
    if (dust.length > 0)
      throw new Error(
        `${what}: projected settlement line(s) below validator minimum ${MIN_UTXO_LOVELACE} lovelace: ` +
          dust.map((l) => `${l.kind}=${l.amount}`).join(", ") +
          ` — scale target/reservations/fees so every positive line is >= ${MIN_UTXO_LOVELACE}`,
      );
  }

  /** Projected full repayment for create/publish scale checks. */
  private projectedRepayment(d: CommitmentDatumData): bigint {
    return d.reservations.length > 0 ? fullRepayment(d.reservations) : d.targetAmount;
  }

  /** Resolve the live commitment UTxO at the script address by datum id. */
  async resolveCommitment(idHex: string): Promise<ResolvedCommitment> {
    const utxos = await this.provider.fetchAddressUTxOs(this.scriptAddress);
    const matches: ResolvedCommitment[] = [];
    for (const utxo of utxos) {
      const pd = utxo.output.plutusData;
      if (!pd) continue;
      const datum = decodeDatumHex(pd);
      if (datum.id === idHex) matches.push({ utxo, datum });
    }
    if (matches.length !== 1)
      throw new Error(
        `resolveCommitment: expected exactly 1 UTxO for id ${idHex} at script address, found ${matches.length}`,
      );
    return matches[0]!;
  }

  /**
   * Initial lock (creation, not a validator transition): output carrying
   * the Draft datum + collateral value at the script address. Publish is
   * a separate spend of this UTxO.
   */
  createCommitment = async (
    datum: CommitmentDatumData,
    collateralValue: DatumValue,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    if (datum.status !== "Draft") throw new Error("createCommitment: datum must be Draft");
    if ((collateralValue.lovelace ?? 0n) < MIN_UTXO_LOVELACE)
      throw new Error("createCommitment: collateral below min lovelace");
    this.assertSettlementScale(datum, this.projectedRepayment(datum), "createCommitment");
    return this.builder.build(
      [
        output({
          address: this.scriptAddress,
          value: collateralValue,
          datum: { type: "inline" as const, data: encodeDatum(datum) },
          label: "commitment",
        }),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Draft -> Published (originator signs; window opens in the future). */
  publishCommitment = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Draft"], "publishCommitment");
    if (d.targetAmount <= 0n) throw new Error("publishCommitment: target must be > 0");
    if (d.collateralAmount <= 0n) throw new Error("publishCommitment: collateral must be locked");
    if (d.collateralAmount * 10_000n < d.collateralRequiredBps * d.targetAmount)
      throw new Error("publishCommitment: collateral coverage below required bps");
    if (!d.evidenceHash) throw new Error("publishCommitment: evidence hash required");
    if (isAdaAsset(d.assetPolicy, d.assetName) && d.targetAmount < d.minCommitment)
      throw new Error("publishCommitment: target below min_commitment");
    if (!(d.opensSlot < d.closesSlot)) throw new Error("publishCommitment: opens_slot must precede closes_slot");
    this.assertSettlementScale(d, this.projectedRepayment(d), "publishCommitment");
    const next: CommitmentDatumData = {
      ...d,
      status: "Published",
      version: d.version + 1n,
    };
    const value = valueOfUtxo(resolved.utxo);
    return this.builder.build(
      [
        this.spendPart(resolved, { name: "PublishCommitment" }),
        this.requireSigner(d.originatorPkh),
        this.continuing(resolved, next, value),
        validity({ invalidHereafter: d.opensSlot }),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  private fundPlan(
    resolved: ResolvedCommitment,
    providerPkh: string,
    amount: bigint,
    yieldBps: bigint,
    poolId: string,
    completing: boolean,
  ) {
    const d = resolved.datum;
    const action = completing ? "completeFunding" : "fundCommitment";
    this.assertStatus(d, ["Published", "PartiallyFunded"], action);
    if (amount <= 0n) throw new Error(`${action}: amount must be > 0`);
    if (yieldBps < 0n) throw new Error(`${action}: yield_bps must be >= 0`);
    const fundedAfter = d.fundedAmount + amount;
    if (completing && fundedAfter !== d.targetAmount)
      throw new Error(`${action}: funded ${fundedAfter} != target ${d.targetAmount} (use fundCommitment for partial)`);
    if (!completing && !(fundedAfter < d.targetAmount))
      throw new Error(`${action}: funded ${fundedAfter} must stay below target ${d.targetAmount} (use completeFunding)`);
    const reservation: ReservationData = { providerPkh, amount, yieldBps, poolId };
    const next: CommitmentDatumData = {
      ...d,
      status: completing ? "Funded" : "PartiallyFunded",
      fundedAmount: fundedAfter,
      version: d.version + 1n,
      reservations: [...d.reservations, reservation],
    };
    const inValue = valueOfUtxo(resolved.utxo);
    const inQty = qtyOf(inValue, d.assetPolicy, d.assetName);
    const inLovelace = inValue.lovelace ?? 0n;
    const isAda = isAdaAsset(d.assetPolicy, d.assetName);
    const value = withQty(
      inValue,
      d.assetPolicy,
      d.assetName,
      inQty + amount,
      isAda ? inLovelace + amount : inLovelace,
    );
    this.assertMinUtxo(value, action);
    const redeemer: CommitmentRedeemerData = completing
      ? { name: "CompleteFunding", providerPkh, amount, yieldBps, poolId }
      : { name: "FundCommitment", providerPkh, amount, yieldBps, poolId };
    return { next, value, redeemer };
  }

  /** Published|PartiallyFunded -> PartiallyFunded (provider signs). */
  fundCommitment = async (
    resolved: ResolvedCommitment,
    funding: { providerPkh: string; amount: bigint; yieldBps: bigint; poolId?: string },
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const plan = this.fundPlan(resolved, funding.providerPkh, funding.amount, funding.yieldBps, funding.poolId ?? "", false);
    const d = resolved.datum;
    return this.builder.build(
      [
        this.spendPart(resolved, plan.redeemer),
        this.requireSigner(funding.providerPkh),
        this.continuing(resolved, plan.next, plan.value),
        // Valid throughout the closes slot: first invalid slot is
        // closes+1 (ledger presents this as exclusive POSIX upper bound
        // at posix(closes)+slot_length_ms; validator F1 fix aligns).
        validity({
          invalidBefore: d.opensSlot,
          invalidHereafter: d.closesSlot + 1,
        }),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Published|PartiallyFunded -> Funded (cumulative == target exactly). */
  completeFunding = async (
    resolved: ResolvedCommitment,
    funding: { providerPkh: string; amount: bigint; yieldBps: bigint; poolId?: string },
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const plan = this.fundPlan(resolved, funding.providerPkh, funding.amount, funding.yieldBps, funding.poolId ?? "", true);
    const d = resolved.datum;
    return this.builder.build(
      [
        this.spendPart(resolved, plan.redeemer),
        this.requireSigner(funding.providerPkh),
        this.continuing(resolved, plan.next, plan.value),
        validity({
          invalidBefore: d.opensSlot,
          invalidHereafter: d.closesSlot + 1,
        }),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Funded -> Settling (settlement oracle signs; stores nonce/input). */
  prepareSettle = async (
    resolved: ResolvedCommitment,
    repaymentInput: bigint,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Funded"], "prepareSettle");
    if (repaymentInput <= 0n) throw new Error("prepareSettle: repayment_input must be > 0");
    this.assertSettlementScale(d, fullRepayment(d.reservations), "prepareSettle");
    const next: CommitmentDatumData = {
      ...d,
      status: "Settling",
      version: d.version + 1n,
      settlementNonce: d.version + 1n,
      settlementConsumed: false,
      plannedRepayment: repaymentInput,
    };
    return this.builder.build(
      [
        this.spendPart(resolved, { name: "PrepareSettle", repaymentInput }),
        this.requireSigner(d.oraclePkh),
        this.continuing(resolved, next, valueOfUtxo(resolved.utxo)),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  private payoutOutput(line: PayoutLine, policy: string, name: string) {
    const isAda = isAdaAsset(policy, name);
    const value: DatumValue = isAda
      ? { lovelace: line.amount }
      : { lovelace: MIN_UTXO_LOVELACE, [unitOf(policy, name)]: line.amount };
    this.assertMinUtxo(value, "payout");
    return output({ address: addressOfPkh(line.toPkh), value });
  }

  /**
   * Settling -> Settled: executes the deterministic waterfall. Payout
   * lines mirror waterfall.ts exactly (distinct output per line, TS
   * order fee -> penalty -> principal -> yield -> collateral ->
   * remainder); repayment is re-derived on-chain, any other input is
   * rejected here first.
   */
  executeSettle = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Settling"], "executeSettle");
    if (d.settlementConsumed) throw new Error("executeSettle: settlement nonce already consumed");
    if (d.settlementNonce <= 0n) throw new Error("executeSettle: no prepared settlement nonce");
    const repayment = fullRepayment(d.reservations);
    const wf = computeWaterfall(d.reservations, repayment, d.settlementFeeBps, d.penaltyBps);
    const conserved =
      wf.fee + wf.penalty + wf.principalPool + wf.yieldPool + wf.remainder;
    if (conserved !== repayment) throw new Error("executeSettle: waterfall conservation broken");
    const parts: TxPart[] = [
      this.spendPart(resolved, { name: "ExecuteSettle", repaymentInput: repayment }),
      this.requireSigner(d.oraclePkh),
    ];
    if (wf.fee > 0n)
      parts.push(this.payoutOutput({ toPkh: d.treasuryPkh, amount: wf.fee }, d.assetPolicy, d.assetName));
    if (wf.penalty > 0n)
      parts.push(this.payoutOutput({ toPkh: d.treasuryPkh, amount: wf.penalty }, d.assetPolicy, d.assetName));
    for (const line of wf.principalLines)
      parts.push(this.payoutOutput(line, d.assetPolicy, d.assetName));
    for (const line of wf.yieldLines)
      parts.push(this.payoutOutput(line, d.assetPolicy, d.assetName));
    if (d.collateralAmount > 0n && !d.collateralReleased)
      parts.push(
        this.payoutOutput({ toPkh: d.originatorPkh, amount: d.collateralAmount }, d.collateralPolicy, d.collateralName),
      );
    // Dispute bond locked by raiseDispute returns to the arbitrator (the
    // validator asserts this output on the settle path since the
    // residual-risk fix; without it the bond lovelace is unaccounted).
    if (d.bondPaid)
      parts.push(this.payoutOutput({ toPkh: d.arbitratorPkh, amount: d.disputeBond }, "", ""));
    if (wf.remainder > 0n)
      parts.push(this.payoutOutput({ toPkh: d.originatorPkh, amount: wf.remainder }, d.assetPolicy, d.assetName));
    return this.builder.build(parts, { payer: this.payer(opts) as TxWallet });
  };

  /** Published|PartiallyFunded -> Expired: full per-reservation refunds,
   *  plus the locked collateral back to the originator (the validator
   *  asserts that output since the 2026-12-11 audit fix). */
  expireUnfunded = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Published", "PartiallyFunded"], "expireUnfunded");
    const parts: TxPart[] = [
      this.spendPart(resolved, { name: "ExpireUnfunded" }),
    ];
    for (const r of d.reservations)
      parts.push(this.payoutOutput({ toPkh: r.providerPkh, amount: r.amount }, d.assetPolicy, d.assetName));
    if (d.collateralAmount > 0n && !d.collateralReleased)
      parts.push(
        this.payoutOutput({ toPkh: d.originatorPkh, amount: d.collateralAmount }, d.collateralPolicy, d.collateralName),
      );
    parts.push(validity({ invalidBefore: Math.min(d.closesSlot, d.maturitySlot) }));
    return this.builder.build(parts, { payer: this.payer(opts) as TxWallet });
  };

  /** Funded -> Expired at maturity: freeze, no provider payouts. */
  maturityDefault = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Funded"], "maturityDefault");
    const next: CommitmentDatumData = {
      ...d,
      status: "Expired",
      version: d.version + 1n,
    };
    return this.builder.build(
      [
        this.spendPart(resolved, { name: "MaturityDefault" }),
        this.continuing(resolved, next, valueOfUtxo(resolved.utxo)),
        validity({ invalidBefore: d.maturitySlot }),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Expired -> Disputed (arbitrator signs; bond added in lovelace). */
  raiseDispute = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Expired"], "raiseDispute");
    if (d.disputeBond <= 0n) throw new Error("raiseDispute: dispute_bond must be > 0");
    const next: CommitmentDatumData = {
      ...d,
      status: "Disputed",
      version: d.version + 1n,
      bondPaid: true,
    };
    const inValue = valueOfUtxo(resolved.utxo);
    const value = withQty(
      inValue,
      d.assetPolicy,
      d.assetName,
      qtyOf(inValue, d.assetPolicy, d.assetName),
      (inValue.lovelace ?? 0n) + d.disputeBond,
    );
    return this.builder.build(
      [
        this.spendPart(resolved, { name: "RaiseDispute" }),
        this.requireSigner(d.arbitratorPkh),
        this.continuing(resolved, next, value),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Disputed -> Settling (arbitrator signs; penalty reset to 0). */
  resolveToFulfillment = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    return this.toSettling(resolved, "ResolveToFulfillment", 0n, ["Disputed"], opts);
  };

  /** Expired -> Settling with penalty (arbitrator signs). */
  authorizeLateSettlement = async (
    resolved: ResolvedCommitment,
    penaltyBps: bigint,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    if (penaltyBps < 0n) throw new Error("authorizeLateSettlement: penalty_bps must be >= 0");
    return this.toSettling(
      resolved,
      "AuthorizeLateSettlement",
      penaltyBps,
      ["Expired"],
      opts,
    );
  };

  private async toSettling(
    resolved: ResolvedCommitment,
    name: "ResolveToFulfillment" | "AuthorizeLateSettlement",
    penaltyBps: bigint,
    fromStates: string[],
    opts?: BuildOpts,
  ): Promise<BuiltTx> {
    const d = resolved.datum;
    this.assertStatus(d, fromStates, name);
    if (d.settlementFeeBps + penaltyBps > 10_000n)
      throw new Error(`${name}: settlement_fee_bps + penalty_bps exceeds 10_000`);
    const next: CommitmentDatumData = {
      ...d,
      status: "Settling",
      version: d.version + 1n,
      settlementNonce: d.version + 1n,
      settlementConsumed: false,
      penaltyBps,
    };
    const redeemer: CommitmentRedeemerData =
      name === "ResolveToFulfillment"
        ? { name }
        : { name, penaltyBps };
    return this.builder.build(
      [
        this.spendPart(resolved, redeemer),
        this.requireSigner(d.arbitratorPkh),
        this.continuing(resolved, next, valueOfUtxo(resolved.utxo)),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  }

  /** Disputed -> Recovery (arbitrator signs). */
  authorizeRecovery = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Disputed"], "authorizeRecovery");
    const next: CommitmentDatumData = {
      ...d,
      status: "Recovery",
      version: d.version + 1n,
    };
    return this.builder.build(
      [
        this.spendPart(resolved, { name: "AuthorizeRecovery" }),
        this.requireSigner(d.arbitratorPkh),
        this.continuing(resolved, next, valueOfUtxo(resolved.utxo)),
      ],
      { payer: this.payer(opts) as TxWallet },
    );
  };

  /** Recovery -> Refunded: pro-rata refund lines (distinct outputs),
   * cross-asset collateral back to originator, bond back to arbitrator. */
  executeRefund = async (
    resolved: ResolvedCommitment,
    opts?: BuildOpts,
  ): Promise<BuiltTx> => {
    const d = resolved.datum;
    this.assertStatus(d, ["Recovery"], "executeRefund");
    const recoverable = recoverableOf(d);
    const lines = refundLines(d.reservations, recoverable);
    const parts: TxPart[] = [
      this.spendPart(resolved, { name: "ExecuteRefund" }),
    ];
    for (const line of lines)
      parts.push(this.payoutOutput(line, d.assetPolicy, d.assetName));
    const sameAsset =
      d.assetPolicy === d.collateralPolicy && d.assetName === d.collateralName;
    if (!sameAsset && d.collateralAmount > 0n && !d.collateralReleased)
      parts.push(
        this.payoutOutput({ toPkh: d.originatorPkh, amount: d.collateralAmount }, d.collateralPolicy, d.collateralName),
      );
    if (d.bondPaid)
      parts.push(this.payoutOutput({ toPkh: d.arbitratorPkh, amount: d.disputeBond }, "", ""));
    return this.builder.build(parts, { payer: this.payer(opts) as TxWallet });
  };
}

export { encodeDatum, encodeRedeemer };
