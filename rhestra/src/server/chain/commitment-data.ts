import { createHash } from "crypto";
import { mConStr, mConStr0, mConStr1, type Data } from "@meshsdk/core";
import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import { timestampToSlot } from "./genesis";

/**
 * App-side mirror of off-chain/src/commitment-data.ts.
 *
 * Why duplicated instead of importing the off-chain package: the Next app
 * is a standalone package (its own tsconfig paths, build, and deployable
 * unit). Importing `../../off-chain/src/commitment.ts` would couple the
 * app build to a sibling package's source layout and ESM/.js specifiers,
 * and require next.config transpilePackages surgery. The encoding below
 * is the minimal subset the publish path needs (datum + reservations);
 * field order follows the blueprint definitions exactly, so the produced
 * datum is byte-identical to the off-chain encoder for the same input
 * (asserted in tests/onchain-publish.test.ts against the parameterised
 * script address from DEPLOYMENT.md). Keep in sync with
 * off-chain/src/commitment-data.ts if protocol.ak field order changes.
 */

export const MIN_UTXO_LOVELACE = 1_000_000n;

const STATUS_INDEX = {
  Draft: 0,
  Published: 1,
  PartiallyFunded: 2,
  Funded: 3,
  Expired: 4,
  Settling: 5,
  Settled: 6,
  Disputed: 7,
  Recovery: 8,
  Refunded: 9,
} as const;
export type CommitmentStatusName = keyof typeof STATUS_INDEX;

export interface ReservationData {
  providerPkh: string; // hex payment key hash
  amount: bigint;
  yieldBps: bigint;
  poolId: string; // hex bytes; "" = none
}

export interface CommitmentDatumData {
  id: string; // hex bytes
  originatorPkh: string;
  beneficiaryPkh: string;
  oraclePkh: string;
  arbitratorPkh: string;
  treasuryPkh: string;
  assetPolicy: string; // hex; "" = ADA
  assetName: string; // hex; "" = ADA
  targetAmount: bigint;
  fundedAmount: bigint;
  returnedAmount: bigint;
  status: CommitmentStatusName;
  opensSlot: number;
  closesSlot: number;
  maturitySlot: number;
  collateralAmount: bigint;
  collateralPolicy: string;
  collateralName: string;
  collateralRequiredBps: bigint;
  collateralReleased: boolean;
  settlementFeeBps: bigint;
  originationFeeBps: bigint;
  providerYieldBps: bigint;
  minCommitment: bigint;
  disputeBond: bigint;
  bondPaid: boolean;
  evidenceHash: string; // hex; "" = none
  version: bigint;
  settlementNonce: bigint;
  settlementConsumed: boolean;
  plannedRepayment: bigint;
  penaltyBps: bigint;
  reservations: ReservationData[];
}

const boolData = (v: boolean): Data => (v ? mConStr1([]) : mConStr0([]));

export function encodeReservation(r: ReservationData): Data {
  return mConStr0([r.providerPkh, r.amount, r.yieldBps, r.poolId]);
}

export function encodeDatum(d: CommitmentDatumData): Data {
  return mConStr0([
    d.id,
    d.originatorPkh,
    d.beneficiaryPkh,
    d.oraclePkh,
    d.arbitratorPkh,
    d.treasuryPkh,
    d.assetPolicy,
    d.assetName,
    d.targetAmount,
    d.fundedAmount,
    d.returnedAmount,
    mConStr(STATUS_INDEX[d.status], []),
    BigInt(d.opensSlot),
    BigInt(d.closesSlot),
    BigInt(d.maturitySlot),
    d.collateralAmount,
    d.collateralPolicy,
    d.collateralName,
    d.collateralRequiredBps,
    boolData(d.collateralReleased),
    d.settlementFeeBps,
    d.originationFeeBps,
    d.providerYieldBps,
    d.minCommitment,
    d.disputeBond,
    boolData(d.bondPaid),
    d.evidenceHash,
    d.version,
    d.settlementNonce,
    boolData(d.settlementConsumed),
    d.plannedRepayment,
    d.penaltyBps,
    d.reservations.map(encodeReservation),
  ]);
}

/* ------------------------------------------------------------------ */
/* Engine Commitment -> on-chain datum                                */
/* ------------------------------------------------------------------ */

export class OnchainMappingError extends Error {
  readonly code: string;
  constructor(message: string, code = "mapping_failed") {
    super(message);
    this.name = "OnchainMappingError";
    this.code = code;
  }
}

const hexOfUtf8 = (s: string): string =>
  Buffer.from(s, "utf8").toString("hex");

/**
 * Payment key hash (hex) for an engine party address, when the address is
 * a real bech32 credential. Engine demo/seed addresses are labels
 * (`addr_test1qzben00`-style), not parseable credentials; those fall back
 * to `fallbackPkh` (the operator wallet, which signs and pays for the
 * publish tx and will sign the on-chain PublishCommitment transition).
 * The fallback is recorded honestly: on-chain publish from the app is an
 * operator-wallet action, and party separation arrives with real wallet
 * credentials per actor (follow-up scope in docs/ONCHAIN-PUBLISH.md).
 */
export function pkhOfAddress(
  address: string | undefined,
  fallbackPkh: string,
  deserialize?: (address: string) => { pubKeyHash?: string }
): string {
  if (!address) return fallbackPkh;
  try {
    const deser = deserialize ?? defaultDeserialize;
    const pkh = deser(address)?.pubKeyHash;
    return pkh && /^[0-9a-f]{56}$/.test(pkh) ? pkh : fallbackPkh;
  } catch {
    return fallbackPkh;
  }
}

// Lazy require-free default: @meshsdk/core is a server dependency and
// statically imported by the publish service; the mapper itself stays
// synchronous and dependency-light for unit tests. Tests inject a fake.
import { deserializeAddress } from "@meshsdk/core";
const defaultDeserialize = (address: string) => deserializeAddress(address);

/** Evidence hash for the datum: first published evidence digest if any,
 *  else sha256(commitmentId|title) — deterministic, 32-byte hex, so the
 *  later on-chain PublishCommitment evidence guard has a value to check. */
export function datumEvidenceHash(c: Commitment): string {
  const first = c.evidence?.find((e) => /^[0-9a-f]{64}$/.test(e.sha256));
  if (first) return first.sha256;
  return createHash("sha256").update(`${c.id}|${c.title}`).digest("hex");
}

/**
 * Map a TS-engine Draft commitment + its reservations to the on-chain
 * datum. Amounts are engine lovelace/base units (numbers) -> bigint.
 * Slots come from genesis conversion of the funding-window/maturity
 * timestamps. Only ADA is publishable on-chain today: the engine's tUSDM
 * is a simulated asset with no policy id on preprod, so mapping it would
 * fabricate a policy — refuse with `unsupported_onchain_asset` instead.
 */
export function engineCommitmentToDatum(input: {
  commitment: Commitment;
  reservations: Reservation[];
  params: ProtocolParams;
  operatorPkh: string;
}): CommitmentDatumData {
  const { commitment: c, reservations, params, operatorPkh } = input;
  if (c.asset !== "ada") {
    throw new OnchainMappingError(
      `On-chain publish supports ADA commitments only; "${c.asset}" has no preprod policy in the engine.`,
      "unsupported_onchain_asset"
    );
  }
  if (!/^[0-9a-f]{56}$/.test(operatorPkh)) {
    throw new OnchainMappingError("Operator wallet payment key hash is not available.");
  }
  const mappedReservations: ReservationData[] = reservations.map((r) => ({
    // Engine reservations carry a provider label/id, not a credential;
    // see pkhOfAddress note. Amounts/yield map exactly.
    providerPkh: operatorPkh,
    amount: BigInt(Math.trunc(r.amount)),
    yieldBps: BigInt(Math.trunc(r.yieldBps)),
    poolId: r.poolId ? hexOfUtf8(r.poolId) : "",
  }));
  return {
    id: hexOfUtf8(c.id),
    originatorPkh: operatorPkh,
    beneficiaryPkh: pkhOfAddress(c.beneficiary?.address, operatorPkh),
    oraclePkh: operatorPkh,
    arbitratorPkh: operatorPkh,
    treasuryPkh: pkhOfAddress(params.treasuryAddress, operatorPkh),
    assetPolicy: "",
    assetName: "",
    targetAmount: BigInt(Math.trunc(c.targetAmount)),
    fundedAmount: BigInt(Math.trunc(c.fundedAmount)),
    returnedAmount: BigInt(Math.trunc(c.returnedAmount)),
    status: "Draft",
    opensSlot: timestampToSlot(c.fundingWindow.opensAt),
    closesSlot: timestampToSlot(c.fundingWindow.closesAt),
    maturitySlot: timestampToSlot(c.maturityAt),
    collateralAmount: BigInt(Math.trunc(c.collateral.postedAmount)),
    collateralPolicy: "",
    collateralName: "",
    collateralRequiredBps: BigInt(Math.trunc(c.collateral.requiredRatioBps)),
    collateralReleased: c.collateral.releasedAt != null,
    settlementFeeBps: BigInt(Math.trunc(c.fees.settlementBps)),
    originationFeeBps: BigInt(Math.trunc(c.fees.originationBps)),
    providerYieldBps: BigInt(Math.trunc(c.fees.providerYieldBps)),
    minCommitment: BigInt(Math.trunc(params.minCommitmentLovelace)),
    disputeBond: BigInt(Math.trunc(params.disputeBondLovelace)),
    bondPaid: false,
    evidenceHash: datumEvidenceHash(c),
    version: BigInt(Math.trunc(c.version)),
    settlementNonce: 0n,
    settlementConsumed: false,
    plannedRepayment: 0n,
    penaltyBps: 0n,
    reservations: mappedReservations,
  };
}

/**
 * Settlement-scale guard (mirrors the off-chain createCommitment guard):
 * the validator demands a distinct exact-amount output per positive
 * waterfall line with lovelace >= MIN_UTXO_LOVELACE. Projected at full
 * repayment of the datum: fee, per-reservation principal/yield, remainder
 * (or target when no reservations), and unreleased ADA collateral. Dust
 * lines are refused here instead of locking funds on-chain forever.
 * Zero lines are fine. The validator remains the final authority.
 */
export function assertSettlementScale(d: CommitmentDatumData): void {
  const repayment =
    d.reservations.length > 0
      ? d.reservations.reduce((s, r) => s + r.amount + (r.amount * r.yieldBps) / 10_000n, 0n)
      : d.targetAmount;
  if (repayment <= 0n) return;
  const fee = (repayment * d.settlementFeeBps) / 10_000n;
  const lines: { kind: string; amount: bigint }[] = [];
  if (fee > 0n) lines.push({ kind: "fee", amount: fee });
  d.reservations.forEach((r, i) => {
    if (r.amount > 0n) lines.push({ kind: `principal[${i}]`, amount: r.amount });
    const y = (r.amount * r.yieldBps) / 10_000n;
    if (y > 0n) lines.push({ kind: `yield[${i}]`, amount: y });
  });
  const remainder = repayment - fee - d.reservations.reduce((s, r) => s + r.amount, 0n);
  if (remainder > 0n) lines.push({ kind: "remainder", amount: remainder });
  if (d.collateralAmount > 0n && !d.collateralReleased) {
    lines.push({ kind: "collateral", amount: d.collateralAmount });
  }
  const dust = lines.filter((l) => l.amount > 0n && l.amount < MIN_UTXO_LOVELACE);
  if (dust.length > 0) {
    throw new OnchainMappingError(
      `Projected settlement line(s) below the validator minimum ${MIN_UTXO_LOVELACE} lovelace: ` +
        dust.map((l) => `${l.kind}=${l.amount}`).join(", ") +
        ` — scale target/reservations/fees so every positive line is >= ${MIN_UTXO_LOVELACE}.`,
      "settlement_scale"
    );
  }
}

/* ------------------------------------------------------------------ */
/* Redeemers, datum decode, waterfall mirror, fund/settle plans       */
/* (app-side mirrors of off-chain/src/commitment-data.ts + the plan    */
/*  halves of CommitmentContract.fundCommitment/completeFunding/     */
/*  prepareSettle/executeSettle in off-chain/src/commitment.ts)       */
/* ------------------------------------------------------------------ */

export const REDEEMER_INDEX = {
  PublishCommitment: 0,
  FundCommitment: 1,
  CompleteFunding: 2,
  PrepareSettle: 3,
  ExecuteSettle: 4,
} as const;
export type LifecycleRedeemerName = keyof typeof REDEEMER_INDEX;

export type CommitmentRedeemerData =
  | { name: "PublishCommitment" }
  | { name: "FundCommitment" | "CompleteFunding"; providerPkh: string; amount: bigint; yieldBps: bigint; poolId: string }
  | { name: "PrepareSettle" | "ExecuteSettle"; repaymentInput: bigint };

export function encodeRedeemer(r: CommitmentRedeemerData): Data {
  const idx = REDEEMER_INDEX[r.name];
  switch (r.name) {
    case "FundCommitment":
    case "CompleteFunding":
      return mConStr(idx, [r.providerPkh, r.amount, r.yieldBps, r.poolId]);
    case "PrepareSettle":
    case "ExecuteSettle":
      return mConStr(idx, [r.repaymentInput]);
    default:
      return mConStr(idx, []);
  }
}

// Mesh deserializes Plutus data as {constructor, fields} / {bytes} /
// {int} / {list}; narrowed here (mirrors off-chain decodeDatum).
type ConStrData = { constructor: number | bigint; fields: Data[] };
const asConStr = (d: Data): ConStrData => d as unknown as ConStrData;
const dField = (d: Data, i: number): Data => asConStr(d).fields[i]!;
const dBytes = (d: Data): string => (d as unknown as { bytes?: string }).bytes ?? String(d);
const dInt = (d: Data): bigint => BigInt((d as unknown as { int: bigint | number }).int);
const dBool = (d: Data): boolean => Number(asConStr(d).constructor) === 1;
function dList(d: Data): Data[] {
  if (typeof d === "object" && d !== null && "list" in d) {
    const list = (d as unknown as { list: unknown }).list;
    if (Array.isArray(list)) return list as Data[];
  }
  throw new OnchainMappingError("decodeDatum: expected Plutus list field");
}

const STATUS_BY_INDEX: CommitmentStatusName[] = [
  "Draft", "Published", "PartiallyFunded", "Funded", "Expired",
  "Settling", "Settled", "Disputed", "Recovery", "Refunded",
];

export function decodeReservationData(d: Data): ReservationData {
  return {
    providerPkh: dBytes(dField(d, 0)),
    amount: dInt(dField(d, 1)),
    yieldBps: dInt(dField(d, 2)),
    poolId: dBytes(dField(d, 3)),
  };
}

export function decodeDatum(d: Data): CommitmentDatumData {
  const statusIdx = Number(asConStr(dField(d, 11)).constructor);
  const status = STATUS_BY_INDEX[statusIdx];
  if (!status) throw new OnchainMappingError(`decodeDatum: unknown status index ${statusIdx}`);
  return {
    id: dBytes(dField(d, 0)),
    originatorPkh: dBytes(dField(d, 1)),
    beneficiaryPkh: dBytes(dField(d, 2)),
    oraclePkh: dBytes(dField(d, 3)),
    arbitratorPkh: dBytes(dField(d, 4)),
    treasuryPkh: dBytes(dField(d, 5)),
    assetPolicy: dBytes(dField(d, 6)),
    assetName: dBytes(dField(d, 7)),
    targetAmount: dInt(dField(d, 8)),
    fundedAmount: dInt(dField(d, 9)),
    returnedAmount: dInt(dField(d, 10)),
    status,
    opensSlot: Number(dInt(dField(d, 12))),
    closesSlot: Number(dInt(dField(d, 13))),
    maturitySlot: Number(dInt(dField(d, 14))),
    collateralAmount: dInt(dField(d, 15)),
    collateralPolicy: dBytes(dField(d, 16)),
    collateralName: dBytes(dField(d, 17)),
    collateralRequiredBps: dInt(dField(d, 18)),
    collateralReleased: dBool(dField(d, 19)),
    settlementFeeBps: dInt(dField(d, 20)),
    originationFeeBps: dInt(dField(d, 21)),
    providerYieldBps: dInt(dField(d, 22)),
    minCommitment: dInt(dField(d, 23)),
    disputeBond: dInt(dField(d, 24)),
    bondPaid: dBool(dField(d, 25)),
    evidenceHash: dBytes(dField(d, 26)),
    version: dInt(dField(d, 27)),
    settlementNonce: dInt(dField(d, 28)),
    settlementConsumed: dBool(dField(d, 29)),
    plannedRepayment: dInt(dField(d, 30)),
    penaltyBps: dInt(dField(d, 31)),
    reservations: dList(dField(d, 32)).map(decodeReservationData),
  };
}

/** Engine commitment id -> datum id hex (UTF-8 hex, as in engineCommitmentToDatum). */
export function commitmentIdToDatumId(commitmentId: string): string {
  return hexOfUtf8(commitmentId);
}

/* Waterfall mirror: byte-for-byte the off-chain computeWaterfall math,
 * which the TS engine waterfall (src/server/waterfall.ts) implements. */
export interface PayoutLineData { toPkh: string; amount: bigint }
export interface WaterfallSplitData {
  fee: bigint; penalty: bigint; principalPool: bigint; yieldPool: bigint;
  remainder: bigint; principalLines: PayoutLineData[]; yieldLines: PayoutLineData[];
}
const bpsOf = (amount: bigint, bps: bigint): bigint => (amount * bps) / 10_000n;
export const principalDueOf = (rs: ReservationData[]): bigint => rs.reduce((s, r) => s + r.amount, 0n);
export const yieldDueOf = (rs: ReservationData[]): bigint => rs.reduce((s, r) => s + bpsOf(r.amount, r.yieldBps), 0n);
export const fullRepaymentOf = (rs: ReservationData[]): bigint => principalDueOf(rs) + yieldDueOf(rs);

function linesFromShares(rs: ReservationData[], shares: bigint[], residue: bigint): PayoutLineData[] {
  const lines: PayoutLineData[] = [];
  rs.forEach((r, i) => {
    const amount = (shares[i] ?? 0n) + (i === 0 ? residue : 0n);
    if (amount > 0n) lines.push({ toPkh: r.providerPkh, amount });
  });
  return lines;
}

export function computeWaterfallMirror(
  rs: ReservationData[], repaymentInput: bigint, settlementFeeBps: bigint, penaltyBps: bigint,
): WaterfallSplitData {
  if (repaymentInput < 0n) throw new OnchainMappingError("repayment_input must be >= 0");
  if (settlementFeeBps + penaltyBps > 10_000n) throw new OnchainMappingError("settlement_fee_bps + penalty_bps exceeds 10_000");
  const fee = bpsOf(repaymentInput, settlementFeeBps);
  const penalty = bpsOf(repaymentInput, penaltyBps);
  const remaining = repaymentInput - fee - penalty;
  const pd = principalDueOf(rs);
  const yd = yieldDueOf(rs);
  const principalPool = remaining < pd ? remaining : pd;
  const afterPrincipal = remaining - principalPool;
  const yieldPool = afterPrincipal < yd ? afterPrincipal : yd;
  const principalShares = rs.map((r) => (pd === 0n ? 0n : (r.amount * principalPool) / pd));
  const yieldShares = rs.map((r) => (pd === 0n ? 0n : (r.amount * yieldPool) / pd));
  const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
  return {
    fee, penalty, principalPool, yieldPool,
    remainder: remaining - principalPool - yieldPool,
    principalLines: linesFromShares(rs, principalShares, principalPool - sum(principalShares)),
    yieldLines: linesFromShares(rs, yieldShares, yieldPool - sum(yieldShares)),
  };
}

/** Engine reservations -> datum reservations (operator-pkh fallback mapper kept local to caller). */
export function engineReservationsToData(reservations: Reservation[], operatorPkh: string): ReservationData[] {
  return reservations.map((r) => ({
    providerPkh: operatorPkh,
    amount: BigInt(Math.trunc(r.amount)),
    yieldBps: BigInt(Math.trunc(r.yieldBps)),
    poolId: r.poolId ? hexOfUtf8(r.poolId) : "",
  }));
}

/** Required full repayment from engine reservations (active only), integer lovelace. */
export function engineFullRepayment(reservations: Reservation[]): bigint {
  let total = 0n;
  for (const r of reservations.filter((x) => x.status === "active")) {
    if (!Number.isSafeInteger(r.amount) || !Number.isSafeInteger(r.yieldBps)) {
      throw new OnchainMappingError(`Reservation ${r.id} amount/yieldBps must be safe integers.`, "invalid_amount");
    }
    const amt = BigInt(r.amount);
    total += amt + (amt * BigInt(r.yieldBps)) / 10_000n;
  }
  return total;
}

/* Fund plan (mirror of off-chain fundPlan). ADA only: continuing value
 * lovelace grows by the funded amount. */
export interface FundPlan {
  next: CommitmentDatumData;
  redeemer: CommitmentRedeemerData;
  completing: boolean;
  reservation: ReservationData;
}
export function planFund(
  d: CommitmentDatumData,
  funding: { providerPkh: string; amount: bigint; yieldBps: bigint; poolId?: string },
): FundPlan {
  if (!["Published", "PartiallyFunded"].includes(d.status)) {
    throw new OnchainMappingError(`fundCommitment: commitment is ${d.status}, expected Published|PartiallyFunded`, "invalid_onchain_state");
  }
  if (funding.amount <= 0n) throw new OnchainMappingError("fundCommitment: amount must be > 0", "invalid_amount");
  if (funding.yieldBps < 0n) throw new OnchainMappingError("fundCommitment: yield_bps must be >= 0", "invalid_amount");
  const fundedAfter = d.fundedAmount + funding.amount;
  if (fundedAfter > d.targetAmount) {
    throw new OnchainMappingError(`fundCommitment: funded ${fundedAfter} exceeds target ${d.targetAmount}`, "invalid_amount");
  }
  const completing = fundedAfter === d.targetAmount;
  const reservation: ReservationData = {
    providerPkh: funding.providerPkh, amount: funding.amount, yieldBps: funding.yieldBps, poolId: funding.poolId ?? "",
  };
  const next: CommitmentDatumData = {
    ...d,
    status: completing ? "Funded" : "PartiallyFunded",
    fundedAmount: fundedAfter,
    version: d.version + 1n,
    reservations: [...d.reservations, reservation],
  };
  return {
    next, completing, reservation,
    redeemer: completing
      ? { name: "CompleteFunding", providerPkh: funding.providerPkh, amount: funding.amount, yieldBps: funding.yieldBps, poolId: funding.poolId ?? "" }
      : { name: "FundCommitment", providerPkh: funding.providerPkh, amount: funding.amount, yieldBps: funding.yieldBps, poolId: funding.poolId ?? "" },
  };
}

/** Publish-spend plan (Draft -> Published), mirror of publishCommitment guards. */
export function planActivate(d: CommitmentDatumData): { next: CommitmentDatumData; redeemer: CommitmentRedeemerData } {
  if (d.status !== "Draft") {
    throw new OnchainMappingError(`publishCommitment: commitment is ${d.status}, expected Draft`, "invalid_onchain_state");
  }
  if (d.targetAmount <= 0n) throw new OnchainMappingError("publishCommitment: target must be > 0");
  if (d.collateralAmount <= 0n) throw new OnchainMappingError("publishCommitment: collateral must be locked");
  if (d.collateralAmount * 10_000n < d.collateralRequiredBps * d.targetAmount) {
    throw new OnchainMappingError("publishCommitment: collateral coverage below required bps");
  }
  if (!d.evidenceHash) throw new OnchainMappingError("publishCommitment: evidence hash required");
  if (d.assetPolicy === "" && d.assetName === "" && d.targetAmount < d.minCommitment) {
    throw new OnchainMappingError("publishCommitment: target below min_commitment");
  }
  if (!(d.opensSlot < d.closesSlot)) throw new OnchainMappingError("publishCommitment: opens_slot must precede closes_slot");
  assertSettlementScale(d);
  return {
    next: { ...d, status: "Published", version: d.version + 1n },
    redeemer: { name: "PublishCommitment" },
  };
}

/** PrepareSettle plan (Funded -> Settling, locked nonce = next version). */
export function planPrepareSettle(
  d: CommitmentDatumData, repaymentInput: bigint,
): { next: CommitmentDatumData; redeemer: CommitmentRedeemerData } {
  if (d.status !== "Funded") {
    throw new OnchainMappingError(`prepareSettle: commitment is ${d.status}, expected Funded`, "invalid_onchain_state");
  }
  if (repaymentInput <= 0n) throw new OnchainMappingError("prepareSettle: repayment_input must be > 0", "invalid_amount");
  assertSettlementScale(d);
  return {
    next: {
      ...d, status: "Settling", version: d.version + 1n,
      settlementNonce: d.version + 1n, settlementConsumed: false, plannedRepayment: repaymentInput,
    },
    redeemer: { name: "PrepareSettle", repaymentInput },
  };
}

export interface SettlePayout { kind: "fee" | "penalty" | "principal" | "yield" | "collateral" | "bond" | "remainder"; toPkh: string; amount: bigint }

/** ExecuteSettle plan (Settling -> paid out). Repayment is re-derived as
 *  fullRepayment(reservations) exactly as the validator/off-chain builder do. */
export function planExecuteSettle(d: CommitmentDatumData): {
  redeemer: CommitmentRedeemerData; repayment: bigint; waterfall: WaterfallSplitData; payouts: SettlePayout[];
} {
  if (d.status !== "Settling") {
    throw new OnchainMappingError(`executeSettle: commitment is ${d.status}, expected Settling`, "invalid_onchain_state");
  }
  if (d.settlementConsumed) throw new OnchainMappingError("executeSettle: settlement nonce already consumed", "invalid_onchain_state");
  if (d.settlementNonce <= 0n) throw new OnchainMappingError("executeSettle: no prepared settlement nonce", "invalid_onchain_state");
  const repayment = fullRepaymentOf(d.reservations);
  const waterfall = computeWaterfallMirror(d.reservations, repayment, d.settlementFeeBps, d.penaltyBps);
  const payouts: SettlePayout[] = [];
  if (waterfall.fee > 0n) payouts.push({ kind: "fee", toPkh: d.treasuryPkh, amount: waterfall.fee });
  if (waterfall.penalty > 0n) payouts.push({ kind: "penalty", toPkh: d.treasuryPkh, amount: waterfall.penalty });
  for (const l of waterfall.principalLines) payouts.push({ kind: "principal", toPkh: l.toPkh, amount: l.amount });
  for (const l of waterfall.yieldLines) payouts.push({ kind: "yield", toPkh: l.toPkh, amount: l.amount });
  if (d.collateralAmount > 0n && !d.collateralReleased) payouts.push({ kind: "collateral", toPkh: d.originatorPkh, amount: d.collateralAmount });
  if (d.bondPaid && d.disputeBond > 0n) payouts.push({ kind: "bond", toPkh: d.arbitratorPkh, amount: d.disputeBond });
  if (waterfall.remainder > 0n) payouts.push({ kind: "remainder", toPkh: d.originatorPkh, amount: waterfall.remainder });
  return { redeemer: { name: "ExecuteSettle", repaymentInput: repayment }, repayment, waterfall, payouts };
}

/** Numeric waterfall summary recorded on the engine commitment (lovelace). */
export interface OnchainWaterfallSummary {
  repaymentLovelace: number; feeLovelace: number; penaltyLovelace: number;
  principalLovelace: number; yieldLovelace: number; residualLovelace: number; collateralLovelace: number;
}
export function summarizeWaterfall(d: CommitmentDatumData, repayment: bigint): OnchainWaterfallSummary {
  const wf = computeWaterfallMirror(d.reservations, repayment, d.settlementFeeBps, d.penaltyBps);
  const num = (b: bigint): number => {
    const n = Number(b);
    if (!Number.isSafeInteger(n)) throw new OnchainMappingError("Waterfall amount exceeds safe integer range.", "invalid_amount");
    return n;
  };
  return {
    repaymentLovelace: num(repayment),
    feeLovelace: num(wf.fee),
    penaltyLovelace: num(wf.penalty),
    principalLovelace: num(wf.principalPool),
    yieldLovelace: num(wf.yieldPool),
    residualLovelace: num(wf.remainder),
    collateralLovelace: num(d.collateralAmount > 0n && !d.collateralReleased ? d.collateralAmount : 0n),
  };
}
