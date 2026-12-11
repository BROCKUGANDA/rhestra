import {
  BuiltinByteString,
  Data,
  deserializeDatum,
  Integer,
  mConStr,
  mConStr0,
  mConStr1,
  serializeData,
} from "@meshsdk/core";

// RHESTRA commitment datum/redeemer encoding + waterfall arithmetic.
//
// Mirrors the frozen on-chain contract:
//   on-chain/lib/protocol.ak   — CommitmentDatum / ReservationInfo /
//                                CommitmentRedeemer / Status field order
//   on-chain/validators/commitment.ak — guards + payout rules
// Blueprint definitions (protocol/CommitmentDatum etc. in
// ../blueprint/plutus.json) are the encoding source of truth; field order
// below follows them exactly. All amounts are bigint base units; slots
// are plain numbers. No floats cross this boundary.

export const STATUS_INDEX = {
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
export const STATUS_BY_INDEX: CommitmentStatusName[] = [
  "Draft",
  "Published",
  "PartiallyFunded",
  "Funded",
  "Expired",
  "Settling",
  "Settled",
  "Disputed",
  "Recovery",
  "Refunded",
];

export const REDEEMER_INDEX = {
  PublishCommitment: 0,
  FundCommitment: 1,
  CompleteFunding: 2,
  PrepareSettle: 3,
  ExecuteSettle: 4,
  ExpireUnfunded: 5,
  MaturityDefault: 6,
  RaiseDispute: 7,
  ResolveToFulfillment: 8,
  AuthorizeLateSettlement: 9,
  AuthorizeRecovery: 10,
  ExecuteRefund: 11,
} as const;
export type CommitmentRedeemerName = keyof typeof REDEEMER_INDEX;

/** Validator floor for every output we create (TS minUtxoLovelace). */
export const MIN_UTXO_LOVELACE = 1_000_000n;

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

export type CommitmentRedeemerData =
  | { name: "PublishCommitment" }
  | {
      name: "FundCommitment" | "CompleteFunding";
      providerPkh: string;
      amount: bigint;
      yieldBps: bigint;
      poolId: string;
    }
  | { name: "PrepareSettle" | "ExecuteSettle"; repaymentInput: bigint }
  | { name: "ExpireUnfunded" | "MaturityDefault" | "RaiseDispute" }
  | { name: "ResolveToFulfillment" }
  | { name: "AuthorizeLateSettlement"; penaltyBps: bigint }
  | { name: "AuthorizeRecovery" | "ExecuteRefund" };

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

export function encodeRedeemer(r: CommitmentRedeemerData): Data {
  const idx = REDEEMER_INDEX[r.name];
  switch (r.name) {
    case "FundCommitment":
    case "CompleteFunding":
      return mConStr(idx, [r.providerPkh, r.amount, r.yieldBps, r.poolId]);
    case "PrepareSettle":
    case "ExecuteSettle":
      return mConStr(idx, [r.repaymentInput]);
    case "AuthorizeLateSettlement":
      return mConStr(idx, [r.penaltyBps]);
    default:
      return mConStr(idx, []);
  }
}

// deserializeDatum's runtime shape ({constructor: bigint, fields} /
// {bytes} / {int}) differs from Mesh's construct-side Data union, hence
// the `unknown` hop at this decode boundary (probed in tests).
type ConStrData = { constructor: number | bigint; fields: Data[] };

const asConStr = (d: Data): ConStrData => d as unknown as ConStrData;
const field = (d: Data, i: number): Data => asConStr(d).fields[i]!;
const bytes = (d: Data): string =>
  (d as unknown as BuiltinByteString).bytes ?? String(d);
const int = (d: Data): bigint => BigInt((d as unknown as Integer).int);
const bool = (d: Data): boolean => Number(asConStr(d).constructor) === 1;
// Mesh deserializes Plutus lists as `{ list: [...] }` (probed against
// @meshsdk/core 2.0.1 deserializeDatum), not bare arrays. Narrowed with
// a runtime check at this decode boundary.
function listField(d: Data): Data[] {
  if (typeof d === "object" && d !== null && "list" in d) {
    const list: unknown = d.list;
    if (Array.isArray(list)) return list as Data[];
  }
  throw new Error("decodeDatum: expected Plutus list field");
}

export function decodeReservation(d: Data): ReservationData {
  return {
    providerPkh: bytes(field(d, 0)),
    amount: int(field(d, 1)),
    yieldBps: int(field(d, 2)),
    poolId: bytes(field(d, 3)),
  };
}

export function decodeDatum(d: Data): CommitmentDatumData {
  const statusIdx = Number(asConStr(field(d, 11)).constructor);
  return {
    id: bytes(field(d, 0)),
    originatorPkh: bytes(field(d, 1)),
    beneficiaryPkh: bytes(field(d, 2)),
    oraclePkh: bytes(field(d, 3)),
    arbitratorPkh: bytes(field(d, 4)),
    treasuryPkh: bytes(field(d, 5)),
    assetPolicy: bytes(field(d, 6)),
    assetName: bytes(field(d, 7)),
    targetAmount: int(field(d, 8)),
    fundedAmount: int(field(d, 9)),
    returnedAmount: int(field(d, 10)),
    status: STATUS_BY_INDEX[statusIdx]!,
    opensSlot: Number(int(field(d, 12))),
    closesSlot: Number(int(field(d, 13))),
    maturitySlot: Number(int(field(d, 14))),
    collateralAmount: int(field(d, 15)),
    collateralPolicy: bytes(field(d, 16)),
    collateralName: bytes(field(d, 17)),
    collateralRequiredBps: int(field(d, 18)),
    collateralReleased: bool(field(d, 19)),
    settlementFeeBps: int(field(d, 20)),
    originationFeeBps: int(field(d, 21)),
    providerYieldBps: int(field(d, 22)),
    minCommitment: int(field(d, 23)),
    disputeBond: int(field(d, 24)),
    bondPaid: bool(field(d, 25)),
    evidenceHash: bytes(field(d, 26)),
    version: int(field(d, 27)),
    settlementNonce: int(field(d, 28)),
    settlementConsumed: bool(field(d, 29)),
    plannedRepayment: int(field(d, 30)),
    penaltyBps: int(field(d, 31)),
    reservations: listField(field(d, 32)).map(decodeReservation),
  };
}

export function decodeDatumHex(plutusDataHex: string): CommitmentDatumData {
  return decodeDatum(deserializeDatum(plutusDataHex));
}

export function encodeDatumHex(d: CommitmentDatumData): string {
  return serializeData(encodeDatum(d));
}

// --- Waterfall arithmetic: exact port of waterfall.ts / protocol.ak ---

export interface PayoutLine {
  toPkh: string;
  amount: bigint;
}

export interface WaterfallSplit {
  fee: bigint;
  penalty: bigint;
  principalPool: bigint;
  yieldPool: bigint;
  remainder: bigint;
  principalLines: PayoutLine[];
  yieldLines: PayoutLine[];
}

const bpsOf = (amount: bigint, bps: bigint): bigint =>
  (amount * bps) / 10_000n;

export const principalDue = (rs: ReservationData[]): bigint =>
  rs.reduce((s, r) => s + r.amount, 0n);

export const yieldDue = (rs: ReservationData[]): bigint =>
  rs.reduce((s, r) => s + bpsOf(r.amount, r.yieldBps), 0n);

export const fullRepayment = (rs: ReservationData[]): bigint =>
  principalDue(rs) + yieldDue(rs);

// Residue folded into the FIRST reservation's effective line (creating
// it when the raw share is 0) — the validator's chosen edge behaviour,
// identical to TS whenever TS emits a line. Zero lines dropped.
function linesFromShares(
  rs: ReservationData[],
  shares: bigint[],
  residue: bigint,
): PayoutLine[] {
  const lines: PayoutLine[] = [];
  rs.forEach((r, i) => {
    const amount = (shares[i] ?? 0n) + (i === 0 ? residue : 0n);
    if (amount > 0n) lines.push({ toPkh: r.providerPkh, amount });
  });
  return lines;
}

export function computeWaterfall(
  rs: ReservationData[],
  repaymentInput: bigint,
  settlementFeeBps: bigint,
  penaltyBps: bigint,
): WaterfallSplit {
  if (repaymentInput < 0n) throw new Error("repayment_input must be >= 0");
  if (settlementFeeBps + penaltyBps > 10_000n)
    throw new Error("settlement_fee_bps + penalty_bps exceeds 10_000");
  const fee = bpsOf(repaymentInput, settlementFeeBps);
  const penalty = bpsOf(repaymentInput, penaltyBps);
  const remaining = repaymentInput - fee - penalty;
  const pd = principalDue(rs);
  const yd = yieldDue(rs);
  const principalPool = remaining < pd ? remaining : pd;
  const afterPrincipal = remaining - principalPool;
  const yieldPool = afterPrincipal < yd ? afterPrincipal : yd;
  const principalShares = rs.map((r) =>
    pd === 0n ? 0n : (r.amount * principalPool) / pd,
  );
  const yieldShares = rs.map((r) =>
    pd === 0n ? 0n : (r.amount * yieldPool) / pd,
  );
  const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
  return {
    fee,
    penalty,
    principalPool,
    yieldPool,
    remainder: remaining - principalPool - yieldPool,
    principalLines: linesFromShares(
      rs,
      principalShares,
      principalPool - sum(principalShares),
    ),
    yieldLines: linesFromShares(
      rs,
      yieldShares,
      yieldPool - sum(yieldShares),
    ),
  };
}

export function refundLines(
  rs: ReservationData[],
  recoverable: bigint,
): PayoutLine[] {
  const due = principalDue(rs);
  if (due === 0n) return [];
  const shares = rs.map((r) => (r.amount * recoverable) / due);
  const residue =
    recoverable - shares.reduce((s, x) => s + x, 0n);
  return linesFromShares(rs, shares, residue);
}

/** TS executeRefund recoverable derivation, from datum fields only. */
export function recoverableOf(d: CommitmentDatumData): bigint {
  const sameAsset =
    d.assetPolicy === d.collateralPolicy && d.assetName === d.collateralName;
  const outstanding =
    d.fundedAmount > d.returnedAmount
      ? d.fundedAmount - d.returnedAmount
      : 0n;
  return (sameAsset ? d.collateralAmount : 0n) + outstanding;
}

export const isAdaAsset = (policy: string, name: string): boolean =>
  policy === "" && name === "";

export const assetUnit = (policy: string, name: string): string =>
  policy + name;
