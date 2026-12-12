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
