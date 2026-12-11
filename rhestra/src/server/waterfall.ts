import type {
  Commitment,
  ProtocolParams,
  Reservation,
  WaterfallLine,
  WaterfallResult,
} from "@/lib/protocol/types";

/**
 * Deterministic settlement waterfall.
 *
 * Given a repayment input and the commitment's reservations, produce the
 * exact distribution lines. The sum of all lines equals the input by
 * construction - the difference is folded into the final remainder line,
 * which is what the Aiken settlement validator asserts (asset conservation).
 *
 * Priority order:
 *   1. protocol settlement fee (to the protocol treasury)
 *   2. late penalty fee, when an arbitrator authorized a late settlement
 *   3. provider principal, FIFO by reservation creation, pro rata on shortfall
 *   4. provider yield
 *   5. collateral release to the originator
 *   6. originator remainder
 */

export interface WaterfallInput {
  commitment: Commitment;
  reservations: Reservation[];
  params: ProtocolParams;
  repaymentInput: number;
  penaltyBps?: number;
  collateralRelease?: boolean;
}

/**
 * Exact floor(a * b / denom) via BigInt. JS number products overflow
 * integer precision above 2^53 (amounts up to ~1e15 lovelace are accepted
 * at the API boundary, and amount * pool products exceed 2^53 well below
 * that), which silently skews pro-rata shares by whole base units.
 */
function mulDivFloor(a: number, b: number, denom: number): number {
  return Number((BigInt(a) * BigInt(b)) / BigInt(denom));
}

function requireSafeInt(value: number, label: string, min: number): number {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${label} must be a safe integer >= ${min}; got ${value}`);
  }
  return value;
}

export function computeWaterfall(input: WaterfallInput): WaterfallResult {
  const { commitment, reservations, params, repaymentInput } = input;
  // Guard the money inputs before any arithmetic: a fee+penalty above
  // 100% (or a negative/NaN/fractional input) would drive `remaining`
  // negative and emit negative pools — the Aiken validator asserts the
  // same bounds (commitment.ak ExecuteSettle).
  requireSafeInt(repaymentInput, "repaymentInput", 0);
  const settlementFeeBps = requireSafeInt(params.settlementFeeBps, "settlementFeeBps", 0);
  if (settlementFeeBps > 10_000) {
    throw new RangeError(`settlementFeeBps must be <= 10000 (100%); got ${settlementFeeBps}`);
  }
  const penaltyBps =
    input.penaltyBps === undefined ? 0 : requireSafeInt(input.penaltyBps, "penaltyBps", 0);
  if (penaltyBps > 10_000) {
    throw new RangeError(`penaltyBps must be <= 10000 (100%); got ${penaltyBps}`);
  }
  if (settlementFeeBps + penaltyBps > 10_000) {
    throw new RangeError(
      `settlementFeeBps + penaltyBps must be <= 10000 (100%); got ${settlementFeeBps + penaltyBps}`,
    );
  }
  requireSafeInt(commitment.collateral.postedAmount, "collateral.postedAmount", 0);
  const asset = commitment.asset;
  const lines: WaterfallLine[] = [];
  let remaining = repaymentInput;
  let rank = 1;
  let feesTotal = 0;
  let providersTotal = 0;

  const treasury = params.treasuryAddress;

  // 1. Protocol settlement fee
  const settlementFee = mulDivFloor(repaymentInput, settlementFeeBps, 10_000);
  if (settlementFee > 0) {
    lines.push({
      rank: rank++,
      to: treasury,
      toLabel: "Protocol treasury",
      role: "protocol_fee",
      amount: settlementFee,
      asset,
      note: `Settlement fee ${params.settlementFeeBps} bps`,
    });
    remaining -= settlementFee;
    feesTotal += settlementFee;
  }

  // 2. Late penalty, if any
  const penalty = mulDivFloor(repaymentInput, penaltyBps, 10_000);
  if (penalty > 0) {
    lines.push({
      rank: rank++,
      to: treasury,
      toLabel: "Protocol treasury",
      role: "penalty_fee",
      amount: penalty,
      asset,
      note: `Arbitrator-authorized late penalty ${input.penaltyBps} bps`,
    });
    remaining -= penalty;
    feesTotal += penalty;
  }

  // 3 + 4. Provider principal then yield, pro rata on shortfall
  const active = reservations.filter((r) => r.status === "active");
  for (const r of active) {
    requireSafeInt(r.amount, `reservation ${r.id} amount`, 0);
    requireSafeInt(r.yieldBps, `reservation ${r.id} yieldBps`, 0);
  }
  const principalDue = active.reduce((s, r) => s + r.amount, 0);
  const yieldDue = active.reduce(
    (s, r) => s + mulDivFloor(r.amount, r.yieldBps, 10_000),
    0
  );
  const shortfall = remaining < principalDue + yieldDue;

  let availableForProviders = remaining;
  const principalPool = Math.min(availableForProviders, principalDue);
  availableForProviders -= principalPool;
  const yieldPool = Math.min(availableForProviders, yieldDue);

  // Principal lines (FIFO)
  let principalLeft = principalPool;
  const principalShares = active.map((r) => ({
    r,
    share:
      principalDue === 0
        ? 0
        : mulDivFloor(r.amount, principalPool, principalDue),
  }));
  for (const { r, share } of principalShares) {
    const amount = share;
    if (amount > 0) {
      lines.push({
        rank: rank++,
        to: r.providerId,
        toLabel: r.providerLabel,
        role: "provider_principal",
        amount,
        asset,
        note: `Principal repayment, reservation ${r.id}`,
      });
      principalLeft -= amount;
    }
  }
  // Fold the rounding remainder into the FIRST principal line in
  // reservation order. When every share floors to 0 no principal line
  // exists yet: create one for the first reservation carrying the full
  // residue, mirroring the yield branch below and the Aiken
  // lines_from_shares rule — otherwise conservation.difference != 0.
  if (principalLeft > 0) {
    const firstPrincipal = lines.find((l) => l.role === "provider_principal");
    if (firstPrincipal) {
      firstPrincipal.amount += principalLeft;
    } else if (principalShares[0]) {
      lines.push({
        rank: rank++,
        to: principalShares[0].r.providerId,
        toLabel: principalShares[0].r.providerLabel,
        role: "provider_principal",
        amount: principalLeft,
        asset,
        note: `Principal repayment, reservation ${principalShares[0].r.id} (rounding residue)`,
      });
    }
  }

  // Yield lines
  let yieldLeft = yieldPool;
  for (const { r } of principalShares) {
    const amount =
      principalDue === 0
        ? 0
        : mulDivFloor(r.amount, yieldPool, principalDue);
    if (amount > 0) {
      lines.push({
        rank: rank++,
        to: r.providerId,
        toLabel: r.providerLabel,
        role: "provider_yield",
        amount,
        asset,
        note: `Provider yield ${r.yieldBps} bps, reservation ${r.id}`,
      });
      yieldLeft -= amount;
    }
  }
  if (yieldLeft !== 0) {
    const firstYield = lines.find((l) => l.role === "provider_yield");
    if (firstYield) {
      firstYield.amount += yieldLeft;
    } else if (principalShares[0]) {
      lines.push({
        rank: rank++,
        to: principalShares[0].r.providerId,
        toLabel: principalShares[0].r.providerLabel,
        role: "provider_yield",
        amount: yieldLeft,
        asset,
        note: `Provider yield ${principalShares[0].r.yieldBps} bps, reservation ${principalShares[0].r.id} (rounding residue)`,
      });
    }
  }
  providersTotal = principalPool + yieldPool;
  remaining -= principalPool + yieldPool;

  // 5. Collateral release
  let collateralTotal = 0;
  if (input.collateralRelease && commitment.collateral.postedAmount > 0) {
    collateralTotal = commitment.collateral.postedAmount;
    lines.push({
      rank: rank++,
      to: commitment.originator.address,
      toLabel: `${commitment.originator.label} - collateral return`,
      role: "collateral_release",
      amount: collateralTotal,
      asset: commitment.collateral.postedAsset,
      note: "Collateral released after authorized settlement",
    });
  }

  // 6. Originator remainder - absorbs every rounding unit by construction
  if (remaining > 0) {
    lines.push({
      rank: rank++,
      to: commitment.originator.address,
      toLabel: `${commitment.originator.label} - settlement remainder`,
      role: "originator_remainder",
      amount: remaining,
      asset,
      note: "Residual after fees, principal and yield",
    });
  }

  const allocated = lines.reduce((s, l) => s + l.amount, 0);
  // Total inputs = the repayment input plus any collateral released by the
  // same redeemer. The Aiken validator asserts this exact equality.
  const totalInputs = repaymentInput + collateralTotal;
  return {
    commitmentId: commitment.id,
    inputAmount: repaymentInput,
    asset,
    lines,
    conservation: {
      input: totalInputs,
      allocated,
      difference: totalInputs - allocated,
    },
    feesTotal,
    providersTotal,
    shortfall,
  };
}

/** Pro-rata refund distribution for a recovery closing. */
export function computeRefundSplit(
  commitment: Commitment,
  reservations: Reservation[],
  recoverable: number
): { reservationId: string; providerId: string; providerLabel: string; amount: number }[] {
  requireSafeInt(recoverable, "recoverable", 0);
  const active = reservations.filter(
    (r) => r.status === "active" || r.status === "defaulted"
  );
  for (const r of active) {
    requireSafeInt(r.amount, `reservation ${r.id} amount`, 0);
  }
  const due = active.reduce((s, r) => s + r.amount, 0);
  if (due === 0) return [];
  let left = recoverable;
  const rows = active.map((r) => {
    const amount = mulDivFloor(r.amount, recoverable, due);
    left -= amount;
    return {
      reservationId: r.id,
      providerId: r.providerId,
      providerLabel: r.providerLabel,
      amount,
    };
  });
  if (left !== 0 && rows.length > 0) rows[0].amount += left;
  return rows;
}
