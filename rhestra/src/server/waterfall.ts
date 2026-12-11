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

export function computeWaterfall(input: WaterfallInput): WaterfallResult {
  const { commitment, reservations, params, repaymentInput } = input;
  const asset = commitment.asset;
  const lines: WaterfallLine[] = [];
  let remaining = repaymentInput;
  let rank = 1;
  let feesTotal = 0;
  let providersTotal = 0;

  const treasury = params.treasuryAddress;

  // 1. Protocol settlement fee
  const settlementFee = Math.floor(
    (repaymentInput * params.settlementFeeBps) / 10_000
  );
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
  const penalty = input.penaltyBps
    ? Math.floor((repaymentInput * input.penaltyBps) / 10_000)
    : 0;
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
  const principalDue = active.reduce((s, r) => s + r.amount, 0);
  const yieldDue = active.reduce(
    (s, r) => s + Math.floor((r.amount * r.yieldBps) / 10_000),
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
        : Math.floor((r.amount * principalPool) / principalDue),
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
  // Fold rounding remainder into the largest principal line so conservation is exact.
  if (principalLeft !== 0 && lines.length > 0) {
    const firstPrincipal = lines.find((l) => l.role === "provider_principal");
    if (firstPrincipal) {
      firstPrincipal.amount += principalLeft;
    }
  }

  // Yield lines
  let yieldLeft = yieldPool;
  for (const { r } of principalShares) {
    const amount =
      principalDue === 0
        ? 0
        : Math.floor((r.amount * yieldPool) / principalDue);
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
        note: `Provider yield residual`,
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
  const active = reservations.filter(
    (r) => r.status === "active" || r.status === "defaulted"
  );
  const due = active.reduce((s, r) => s + r.amount, 0);
  if (due === 0) return [];
  let left = recoverable;
  const rows = active.map((r) => {
    const amount = Math.floor((r.amount * recoverable) / due);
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
