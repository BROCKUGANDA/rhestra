use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}

// RHESTRA protocol types + settlement money math.
//
// Source of truth: `rhestra/src/lib/protocol/types.ts` (TRANSITIONS, tiers)
// and `rhestra/src/server/waterfall.ts` (computeWaterfall /
// computeRefundSplit). Amounts are integers in base units (lovelace or
// token base units, 6 decimals in TS); NO floats anywhere — every bps
// computation is integer floor division by 10_000 on non-negative amounts
// (Aiken `/` truncates toward zero, identical to Math.floor for >= 0).
//
// Lifecycle TIMES ARE SLOTS (Int) in the datum, per IMPLEMENTATION-PLAN
// Phase 2 — not epoch-ms. The validator converts slot -> POSIX ms via its
// (system_start_ms, slot_length_ms) parameters when checking the tx
// validity range, which Plutus exposes in POSIX milliseconds.
//
// RESIDUE-EDGE DECISION (see VALIDATORS-REPORT.md): TS drops the rounding
// residue when every principal share floors to 0 (no principal line is
// emitted, so `conservation.difference != 0`). The validator instead folds
// the residue into a CREATED first line (the first reservation's effective
// line), so per-asset conservation always holds exactly. Whenever TS does
// emit a line, the two behaviours coincide.

/// The ten commitment states, same order as `CommitmentStatus` in types.ts.
pub type Status {
  Draft
  Published
  PartiallyFunded
  Funded
  Expired
  Settling
  Settled
  Disputed
  Recovery
  Refunded
}

/// One provider funding of a commitment (`Reservation` in types.ts).
/// Embedded in the commitment datum for this phase; the plan's separate
/// reservation-validator UTxOs (Phase 4) replace this list later — the
/// fields already match one-to-one. `pool_id` "" means no pool (pool
/// policy enforcement is Phase 5; the id is carried for parity).
pub type ReservationInfo {
  provider_pkh: VerificationKeyHash,
  amount: Int,
  yield_bps: Int,
  pool_id: ByteArray,
}

/// Commitment datum — mirrors `Commitment` (types.ts) field-for-field
/// where the ledger needs it. Labels, graph edges and tx history stay in
/// the off-chain projection; tx hashes are the receipts.
/// `asset_policy`/`asset_name` identify the commitment asset
/// (ADA = "" / ""). `evidence_hash` is the 32-byte SHA-256 anchor
/// ("" = none recorded yet).
pub type CommitmentDatum {
  id: ByteArray,
  originator_pkh: VerificationKeyHash,
  beneficiary_pkh: VerificationKeyHash,
  oracle_pkh: VerificationKeyHash,
  arbitrator_pkh: VerificationKeyHash,
  treasury_pkh: VerificationKeyHash,
  asset_policy: ByteArray,
  asset_name: ByteArray,
  target_amount: Int,
  funded_amount: Int,
  returned_amount: Int,
  status: Status,
  opens_slot: Int,
  closes_slot: Int,
  maturity_slot: Int,
  collateral_amount: Int,
  collateral_policy: ByteArray,
  collateral_name: ByteArray,
  collateral_required_bps: Int,
  collateral_released: Bool,
  settlement_fee_bps: Int,
  origination_fee_bps: Int,
  provider_yield_bps: Int,
  min_commitment: Int,
  dispute_bond: Int,
  bond_paid: Bool,
  evidence_hash: ByteArray,
  version: Int,
  settlement_nonce: Int,
  settlement_consumed: Bool,
  planned_repayment: Int,
  penalty_bps: Int,
  reservations: List<ReservationInfo>,
}

/// Redeemers — constructors named as `RedeemerName` in types.ts, with the
/// two funding redeemers split exactly as TS does (FundCommitment lands
/// strictly below target; CompleteFunding lands exactly on target).
pub type CommitmentRedeemer {
  PublishCommitment
  FundCommitment {
    provider_pkh: VerificationKeyHash,
    amount: Int,
    yield_bps: Int,
    pool_id: ByteArray,
  }
  CompleteFunding {
    provider_pkh: VerificationKeyHash,
    amount: Int,
    yield_bps: Int,
    pool_id: ByteArray,
  }
  PrepareSettle {
    repayment_input: Int,
  }
  ExecuteSettle {
    repayment_input: Int,
  }
  ExpireUnfunded
  MaturityDefault
  RaiseDispute
  ResolveToFulfillment
  AuthorizeLateSettlement {
    penalty_bps: Int,
  }
  AuthorizeRecovery
  ExecuteRefund
}

/// One payout line (`WaterfallLine` in types.ts, reduced to payee+amount;
/// rank is list order = TS priority order).
pub type Line {
  to_pkh: VerificationKeyHash,
  amount: Int,
}

/// Result of `computeWaterfall` (types.ts WaterfallResult, reduced).
pub type Waterfall {
  fee: Int,
  penalty: Int,
  principal_pool: Int,
  yield_pool: Int,
  remainder: Int,
  principal_lines: List<Line>,
  yield_lines: List<Line>,
}

/// floor(amount * bps / 10_000) for non-negative amount/bps — the only
/// rounding primitive in waterfall.ts.
pub fn bps_of(amount: Int, bps: Int) -> Int {
  amount * bps / 10_000
}

pub fn principal_due(reservations: List<ReservationInfo>) -> Int {
  list.foldl(reservations, 0, fn(r, acc) { acc + r.amount })
}

/// Per-reservation floor BEFORE summing (TS yieldDue definition).
pub fn yield_due(reservations: List<ReservationInfo>) -> Int {
  list.foldl(reservations, 0, fn(r, acc) { acc + bps_of(r.amount, r.yield_bps) })
}

fn sum_ints(xs: List<Int>) -> Int {
  list.foldl(xs, 0, fn(x, acc) { acc + x })
}

// Build effective lines from raw floor shares: residue is added to the
// FIRST reservation's share (creating its line when the raw share is 0 —
// the residue-edge decision above), then zero lines are dropped, order
// preserved. Mirrors TS: principal residue -> first principal line;
// yield residue -> first yield line, else a created line for the first
// reservation.
fn lines_from_shares(
  reservations: List<ReservationInfo>,
  shares: List<Int>,
  residue: Int,
) -> List<Line> {
  let adjusted =
    list.indexed_map(
      shares,
      fn(i, s) {
        if i == 0 {
          s + residue
        } else {
          s
        }
      },
    )
  list.filter_map(
    list.zip(reservations, adjusted),
    fn(pair) {
      let (r, amount) = pair
      if amount > 0 {
        Some(Line { to_pkh: r.provider_pkh, amount })
      } else {
        None
      }
    },
  )
}

/// Exact port of computeWaterfall's money math (R1–R9 in RESEARCH.md §8):
/// fee and penalty on the ORIGINAL repayment input; principal strictly
/// senior to yield; principal shares pro-rata by amount over
/// principal_due; yield shares pro-rata by amount over principal_due
/// (NOT yield_due); residues per lines_from_shares; remainder absorbs
/// what is left. Caller must guarantee fee_bps + penalty_bps <= 10_000
/// and repayment >= 0 (validator asserts both).
pub fn compute_waterfall(
  reservations: List<ReservationInfo>,
  repayment_input: Int,
  settlement_fee_bps: Int,
  penalty_bps: Int,
) -> Waterfall {
  let fee = bps_of(repayment_input, settlement_fee_bps)
  let penalty = bps_of(repayment_input, penalty_bps)
  let remaining = repayment_input - fee - penalty
  let pd = principal_due(reservations)
  let yd = yield_due(reservations)
  let principal_pool = if remaining < pd {
    remaining
  } else {
    pd
  }
  let after_principal = remaining - principal_pool
  let yield_pool = if after_principal < yd {
    after_principal
  } else {
    yd
  }
  let principal_shares =
    list.map(
      reservations,
      fn(r) {
        if pd == 0 {
          0
        } else {
          r.amount * principal_pool / pd
        }
      },
    )
  let yield_shares =
    list.map(
      reservations,
      fn(r) {
        if pd == 0 {
          0
        } else {
          r.amount * yield_pool / pd
        }
      },
    )
  Waterfall {
    fee,
    penalty,
    principal_pool,
    yield_pool,
    remainder: remaining - principal_pool - yield_pool,
    principal_lines: lines_from_shares(
      reservations,
      principal_shares,
      principal_pool - sum_ints(principal_shares),
    ),
    yield_lines: lines_from_shares(
      reservations,
      yield_shares,
      yield_pool - sum_ints(yield_shares),
    ),
  }
}

/// Full-repayment input as TS `executeSettlement` derives it (never
/// caller-supplied): principal + yield due over active reservations.
pub fn full_repayment(reservations: List<ReservationInfo>) -> Int {
  principal_due(reservations) + yield_due(reservations)
}

/// Exact port of computeRefundSplit: pro-rata floor shares over
/// active/defaulted (here: all listed reservations — status is tracked
/// off-chain/Phase 4), residue to the first row, zero rows dropped.
/// Caller supplies `recoverable` derived from datum fields exactly as
/// TS executeRefund does.
pub fn refund_lines(
  reservations: List<ReservationInfo>,
  recoverable: Int,
) -> List<Line> {
  let due = principal_due(reservations)
  if due == 0 {
    []
  } else {
    let shares =
      list.map(reservations, fn(r) { r.amount * recoverable / due })
    lines_from_shares(reservations, shares, recoverable - sum_ints(shares))
  }
}
