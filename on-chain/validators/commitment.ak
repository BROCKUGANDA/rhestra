use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address
use cardano/assets
use cardano/transaction.{
  Datum, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  placeholder,
}
use protocol.{
  AuthorizeLateSettlement, AuthorizeRecovery, CommitmentDatum,
  CommitmentRedeemer, CompleteFunding, Disputed, Draft, ExecuteRefund,
  ExecuteSettle, ExpireUnfunded, Expired, FundCommitment, Funded, Line,
  MaturityDefault, PartiallyFunded, PrepareSettle, PublishCommitment, Published,
  RaiseDispute, Recovery, ReservationInfo, ResolveToFulfillment, Settled,
  Settling, Status, compute_waterfall, full_repayment,
  refund_lines,
}

// RHESTRA commitment lifecycle validator (spend) — one complete lifecycle:
// publish -> fund -> prepare -> waterfall settle, plus expire / dispute /
// recovery / refund failure branches. Mirrors the TS source of truth:
//   types.ts  — TRANSITIONS (14 rows), Commitment/Reservation fields
//   engine.ts — per-action guards (signer = actor, windows, pool-free
//               funding checks, attestation precondition, nonce rules)
//   waterfall.ts — computeWaterfall / computeRefundSplit (R1–R10)
//
// Deliberate phase scope (IMPLEMENTATION-PLAN Phases 4–7 are later):
// - Reservations are embedded in the datum (list), not separate UTxOs.
// - Pool POLICY caps are not enforced yet (pool_id carried per
//   reservation); pool validators are Phase 5.
// - Oracle/arbitrator authorization is by datum keys (params-tier config),
//   not a reference-input attestation UTxO (Phase 7). PrepareSettle's
//   TS attestation precondition is represented by the oracle signature.
// - Provider payouts are direct outputs asserted line-by-line (a claim
//   validator with claimant UTxOs is the Phase 6 scaling step).
// - `protocol` actor transitions (ExpireUnfunded, MaturityDefault,
//   ExecuteRefund) are permissionless beyond state/time gates, as in TS.
// - ExecuteSettle mirrors TS executeSettlement: the repayment input is
//   RE-DERIVED on-chain (principal + yield due); redeemer-supplied input
//   must equal it exactly. Shortfall repayments are therefore not
//   reachable in v1 (compute_waterfall still implements shortfall math).
//
// RESIDUE EDGE (RESEARCH §8): when principal_pool > 0 but every floor
// share is 0, TS emits no principal line and drops the residue
// (conservation.difference != 0). Here the residue folds into a CREATED
// first line (see protocol.ak lines_from_shares), so per-asset
// conservation holds exactly. Chosen over rejection: the amount is owed
// to providers collectively and TS's own yield branch already creates a
// residual line in the analogous case.

/// TS ASSETS.minUtxoLovelace. The ledger minimum follows protocol
/// parameters (builder's job); the validator refuses dust outputs.
pub const min_utxo_lovelace = 1_000_000

fn signed(tx: Transaction, pkh: VerificationKeyHash) -> Bool {
  list.any(tx.extra_signatories, fn(s) { s == pkh })
}

fn posix_of(system_start_ms: Int, slot_length_ms: Int, slot: Int) -> Int {
  system_start_ms + slot * slot_length_ms
}

/// Tx cannot execute before `slot` (validity entirely >= slot).
fn at_or_after(
  tx: Transaction,
  system_start_ms: Int,
  slot_length_ms: Int,
  slot: Int,
) -> Bool {
  interval.is_entirely_after(
    tx.validity_range,
    posix_of(system_start_ms, slot_length_ms, slot) - 1,
  )
}

/// Tx cannot execute after `slot` (validity entirely <= slot).
/// F1 FIX: the ledger presents validity ranges as SEMI-OPEN POSIX
/// intervals (exclusive upper bound at posix(last_valid_slot + 1)), not
/// inclusive ones. Comparing against posix(slot) + slot_length_ms makes
/// "valid throughout `slot`" pass for both the ledger's exclusive upper
/// bound at posix(slot)+slot_length_ms and inclusive test intervals
/// ending at posix(slot). The previous `+ 1` (ms) assumed inclusive
/// bounds and rejected every real funding tx (see BUILDERS-REPORT F1);
/// Aiken tests masked it via interval.between's inclusive upper bound.
fn at_or_before(
  tx: Transaction,
  system_start_ms: Int,
  slot_length_ms: Int,
  slot: Int,
) -> Bool {
  interval.is_entirely_before(
    tx.validity_range,
    posix_of(system_start_ms, slot_length_ms, slot) + slot_length_ms,
  )
}

/// Tx executes strictly before `slot`.
fn strictly_before(
  tx: Transaction,
  system_start_ms: Int,
  slot_length_ms: Int,
  slot: Int,
) -> Bool {
  interval.is_entirely_before(
    tx.validity_range,
    posix_of(system_start_ms, slot_length_ms, slot),
  )
}

fn datum_is(datum: Datum, expected: CommitmentDatum) -> Bool {
  when datum is {
    InlineDatum(x) -> x == expected
    _ -> False
  }
}

fn self_output(tx: Transaction, ref: OutputReference) -> Output {
  tx.inputs |> transaction.resolve_input(ref)
}

/// The unique continuing output: same address as the spent input, inline
/// datum exactly equal to `expected`. Fails (halts) if absent.
fn expect_continuing(
  tx: Transaction,
  ref: OutputReference,
  expected: CommitmentDatum,
) -> Output {
  let self_addr = (tx |> fn(t) { self_output(t, ref) }).address
  expect Some(out) =
    list.find(
      tx.outputs,
      fn(o) { o.address == self_addr && datum_is(o.datum, expected) },
    )
  out
}

fn no_continuing(tx: Transaction, ref: OutputReference) -> Bool {
  let self_addr = (tx |> fn(t) { self_output(t, ref) }).address
  !list.any(tx.outputs, fn(o) { o.address == self_addr })
}

fn asset_qty(out: Output, policy: ByteArray, name: ByteArray) -> Int {
  assets.quantity_of(out.value, policy, name)
}

/// A distinct collateral token locked in the spent UTxO must survive into
/// the continuing UTxO. (ADA collateral is covered by the lovelace checks,
/// and collateral equal to the commitment asset by the asset-qty checks;
/// a third asset was previously unpinned, so e.g. the permissionless
/// MaturityDefault could drain it to the submitter.)
fn collateral_preserved(
  cont: Output,
  datum: CommitmentDatum,
  in_out: Output,
) -> Bool {
  let is_ada = datum.collateral_policy == "" && datum.collateral_name == ""
  let same_asset =
    datum.collateral_policy == datum.asset_policy
      && datum.collateral_name == datum.asset_name
  if is_ada || same_asset {
    True
  } else {
    asset_qty(cont, datum.collateral_policy, datum.collateral_name)
      == asset_qty(in_out, datum.collateral_policy, datum.collateral_name)
  }
}

/// Does `outputs` contain a distinct output paying exactly `amount` of
/// the asset to `pkh` (and >= min lovelace)? Returns outputs with ONLY
/// the matched output removed (prefix preserved — dropping it would
/// lose earlier outputs such as the treasury fee line).
fn take_payout(
  outputs: List<Output>,
  pkh: VerificationKeyHash,
  policy: ByteArray,
  name: ByteArray,
  amount: Int,
) -> Option<List<Output>> {
  when outputs is {
    [] -> None
    [head, ..tail] ->
      if head.address == address.from_verification_key(pkh)
        && asset_qty(head, policy, name) == amount
        && assets.lovelace_of(head.value) >= min_utxo_lovelace {
        Some(tail)
      } else {
        when take_payout(tail, pkh, policy, name, amount) is {
          Some(rest) -> Some([head, ..rest])
          None -> None
        }
      }
  }
}



validator commitment(system_start_ms: Int, slot_length_ms: Int) {
  spend(
    datum_opt: Option<CommitmentDatum>,
    redeemer: CommitmentRedeemer,
    ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    let in_out = self_output(tx, ref)
    let in_asset_qty =
      asset_qty(in_out, datum.asset_policy, datum.asset_name)
    let in_lovelace = assets.lovelace_of(in_out.value)

    when redeemer is {
      // draft -> published (actor: originator; TS publishCommitment guards)
      PublishCommitment -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Published,
            version: datum.version + 1,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.originator_pkh),
          datum.status == Draft,
          datum.target_amount > 0,
          // A draft must be unfunded: no prior reservations or returns
          // may be smuggled into the datum providers fund against.
          datum.funded_amount == 0,
          datum.returned_amount == 0,
          datum.reservations == [],
          datum.collateral_required_bps >= 0,
          !datum.bond_paid,
          datum.penalty_bps == 0,
          datum.collateral_amount == 0 || !datum.collateral_released,
          // collateral locked + coverage (integer cross-multiplication
          // replacing TS float `(posted/target)*10_000 >= required_bps`)
          datum.collateral_amount > 0,
          datum.collateral_amount * 10_000
            >= datum.collateral_required_bps * datum.target_amount,
          // collateral actually locked in this UTxO (not just claimed
          // by the datum field providers fund against)
          if datum.collateral_policy == "" && datum.collateral_name == "" {
            in_lovelace >= datum.collateral_amount
          } else {
            asset_qty(
              in_out,
              datum.collateral_policy,
              datum.collateral_name,
            )
              >= datum.collateral_amount
          },
          // at least one evidence hash (TS: evidence.length >= 1)
          datum.evidence_hash != "",
          // funding window opens strictly in the future
          strictly_before(tx, system_start_ms, slot_length_ms, datum.opens_slot),
          // ADA minimum commitment (TS checks ADA asset only)
          if datum.asset_policy == "" && datum.asset_name == "" {
            datum.target_amount >= datum.min_commitment
          } else {
            True
          },
          datum.opens_slot < datum.closes_slot,
          // fee config must keep waterfall remaining non-negative (R1/R2)
          datum.settlement_fee_bps >= 0
            && datum.settlement_fee_bps <= 10_000,
          // funds stay locked: asset + lovelace unchanged
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // published|partially -> partially_funded (actor: provider)
      FundCommitment { provider_pkh, amount, yield_bps, pool_id } -> {
        let funded_after = datum.funded_amount + amount
        let expected =
          CommitmentDatum {
            ..datum,
            status: PartiallyFunded,
            funded_amount: funded_after,
            version: datum.version + 1,
            reservations: list.concat(datum.reservations, [
              ReservationInfo { provider_pkh, amount, yield_bps, pool_id },
            ]),
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, provider_pkh),
          datum.status == Published || datum.status == PartiallyFunded,
          at_or_after(tx, system_start_ms, slot_length_ms, datum.opens_slot),
          at_or_before(tx, system_start_ms, slot_length_ms, datum.closes_slot),
          amount > 0,
          yield_bps >= 0 && yield_bps <= 50_000,
          funded_after < datum.target_amount,
          // exact asset conservation into the continuing UTxO
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty + amount,
          assets.lovelace_of(cont.value) >= in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // published|partially -> funded: cumulative == target exactly
      CompleteFunding { provider_pkh, amount, yield_bps, pool_id } -> {
        let funded_after = datum.funded_amount + amount
        let expected =
          CommitmentDatum {
            ..datum,
            status: Funded,
            funded_amount: funded_after,
            version: datum.version + 1,
            reservations: list.concat(datum.reservations, [
              ReservationInfo { provider_pkh, amount, yield_bps, pool_id },
            ]),
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, provider_pkh),
          datum.status == Published || datum.status == PartiallyFunded,
          at_or_after(tx, system_start_ms, slot_length_ms, datum.opens_slot),
          at_or_before(tx, system_start_ms, slot_length_ms, datum.closes_slot),
          amount > 0,
          yield_bps >= 0 && yield_bps <= 50_000,
          funded_after == datum.target_amount,
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty + amount,
          assets.lovelace_of(cont.value) >= in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // funded -> settling (actor: settlement_oracle)
      PrepareSettle { repayment_input } -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Settling,
            version: datum.version + 1,
            settlement_nonce: datum.version + 1,
            settlement_consumed: False,
            planned_repayment: repayment_input,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.oracle_pkh),
          datum.status == Funded,
          repayment_input > 0,
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // settling -> settled: THE WATERFALL (actor: settlement_oracle).
      // Lines recomputed from datum reservations; every payout output is
      // asserted distinctly; per-asset conservation by construction.
      ExecuteSettle { repayment_input } -> {
        let derived = full_repayment(datum.reservations)
        let wf =
          compute_waterfall(
            datum.reservations,
            repayment_input,
            datum.settlement_fee_bps,
            datum.penalty_bps,
          )
        // distinct-output accounting across ALL lines incl. single pays:
        // principal+yield lines consume outputs first, then fee/penalty/
        // remainder/collateral must each find their own output.
        let after_principal =
          list.foldl(
            wf.principal_lines,
            Some(tx.outputs),
            fn(line, acc) {
              when acc is {
                Some(pool) ->
                  take_payout(
                    pool,
                    line.to_pkh,
                    datum.asset_policy,
                    datum.asset_name,
                    line.amount,
                  )
                None -> None
              }
            },
          )
        let after_yield =
          list.foldl(
            wf.yield_lines,
            after_principal,
            fn(line, acc) {
              when acc is {
                Some(pool) ->
                  take_payout(
                    pool,
                    line.to_pkh,
                    datum.asset_policy,
                    datum.asset_name,
                    line.amount,
                  )
                None -> None
              }
            },
          )
        let singles =
          [
            Line { to_pkh: datum.treasury_pkh, amount: wf.fee },
            Line { to_pkh: datum.treasury_pkh, amount: wf.penalty },
            Line { to_pkh: datum.originator_pkh, amount: wf.remainder },
          ]
          |> list.filter(fn(l) { l.amount > 0 })
        let after_singles =
          list.foldl(
            singles,
            after_yield,
            fn(line, acc) {
              when acc is {
                Some(pool) ->
                  take_payout(
                    pool,
                    line.to_pkh,
                    datum.asset_policy,
                    datum.asset_name,
                    line.amount,
                  )
                None -> None
              }
            },
          )
        // F2 FIX: collateral release is consumed from the REMAINING pool
        // after every line above, so one output cannot satisfy both a
        // payout line and the collateral return (previously an
        // independent pays() search allowed that double-count).
        let after_collateral =
          if datum.collateral_amount > 0 && !datum.collateral_released {
            when after_singles is {
              Some(pool) ->
                take_payout(
                  pool,
                  datum.originator_pkh,
                  datum.collateral_policy,
                  datum.collateral_name,
                  datum.collateral_amount,
                )
              None -> None
            }
          } else {
            after_singles
          }
        // Dispute bond (locked by RaiseDispute, still in the UTxO after
        // ResolveToFulfillment) must return to the arbitrator from the
        // remaining pool; otherwise the oracle submitting this tx can
        // pocket it as an unrestricted change output.
        let bond_back =
          if datum.bond_paid {
            when after_collateral is {
              Some(pool) ->
                when take_payout(
                  pool,
                  datum.arbitrator_pkh,
                  "",
                  "",
                  datum.dispute_bond,
                ) is {
                  Some(_) -> True
                  None -> False
                }
              None -> False
            }
          } else {
            when after_collateral is {
              Some(_) -> True
              None -> False
            }
          }
        let all_paid = bond_back
        and {
          signed(tx, datum.oracle_pkh),
          datum.status == Settling,
          // duplicate-settlement prevention: nonce unconsumed, and the
          // continuing UTxO is consumed with no successor (below).
          !datum.settlement_consumed,
          datum.settlement_nonce > 0,
          // repayment must equal the on-chain-derived full amount (TS
          // executeSettlement recomputes; never caller-supplied)
          repayment_input == derived,
          datum.settlement_fee_bps + datum.penalty_bps <= 10_000,
          datum.settlement_fee_bps >= 0 && datum.penalty_bps >= 0,
          all_paid,
          no_continuing(tx, ref),
          // internal conservation: fee+penalty+pools+remainder == input
          wf.fee + wf.penalty + wf.principal_pool + wf.yield_pool
            + wf.remainder == repayment_input,
        }
      }

      // published|partially -> expired (TS ExpireUnfunded; permissionless).
      // Refunds consume outputs sequentially, then the collateral (still
      // locked in this UTxO) must return to the originator in its own
      // asset from the remaining pool — otherwise any submitter could
      // pocket the collateral as an unrestricted extra output, since this
      // redeemer is permissionless.
      ExpireUnfunded -> {
        let refund_lines_list =
          list.map(
            datum.reservations,
            fn(r) { Line { to_pkh: r.provider_pkh, amount: r.amount } },
          )
        let after_refunds =
          list.foldl(
            refund_lines_list,
            Some(tx.outputs),
            fn(line, acc) {
              when acc is {
                Some(pool) ->
                  take_payout(
                    pool,
                    line.to_pkh,
                    datum.asset_policy,
                    datum.asset_name,
                    line.amount,
                  )
                None -> None
              }
            },
          )
        let collateral_back =
          if datum.collateral_amount > 0 && !datum.collateral_released {
            when after_refunds is {
              Some(pool) ->
                when take_payout(
                  pool,
                  datum.originator_pkh,
                  datum.collateral_policy,
                  datum.collateral_name,
                  datum.collateral_amount,
                ) is {
                  Some(_) -> True
                  None -> False
                }
              None -> False
            }
          } else {
            when after_refunds is {
              Some(_) -> True
              None -> False
            }
          }
        and {
          datum.status == Published || datum.status == PartiallyFunded,
          // TS: either closes_slot or maturity_slot reached (OR rule)
          at_or_after(tx, system_start_ms, slot_length_ms, datum.closes_slot)
            || at_or_after(
              tx,
              system_start_ms,
              slot_length_ms,
              datum.maturity_slot,
            ),
          collateral_back,
          no_continuing(tx, ref),
        }
      }

      // funded -> expired (TS MaturityDefault: freeze, claims preserved)
      MaturityDefault -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Expired,
            version: datum.version + 1,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          datum.status == Funded,
          at_or_after(tx, system_start_ms, slot_length_ms, datum.maturity_slot),
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // expired -> disputed (actor: arbitrator; bond locked in UTxO)
      RaiseDispute -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Disputed,
            version: datum.version + 1,
            bond_paid: True,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.arbitrator_pkh),
          datum.status == Expired,
          datum.dispute_bond > 0,
          // bond paid in lovelace on top of the locked value
          assets.lovelace_of(cont.value) == in_lovelace + datum.dispute_bond,
          collateral_preserved(cont, datum, in_out),
          // (for ADA the lovelace check above IS the asset check; for a
          // token asset the qty check below applies additionally)
          if datum.asset_policy == "" && datum.asset_name == "" {
            True
          } else {
            asset_qty(cont, datum.asset_policy, datum.asset_name)
              == in_asset_qty
          },
        }
      }

      // disputed -> settling (actor: arbitrator)
      ResolveToFulfillment -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Settling,
            version: datum.version + 1,
            settlement_nonce: datum.version + 1,
            settlement_consumed: False,
            penalty_bps: 0,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.arbitrator_pkh),
          datum.status == Disputed,
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // expired -> settling with penalty (actor: arbitrator).
      // TS engine dropped penalty on this path; redeemer carries it here.
      AuthorizeLateSettlement { penalty_bps } -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Settling,
            version: datum.version + 1,
            settlement_nonce: datum.version + 1,
            settlement_consumed: False,
            penalty_bps,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.arbitrator_pkh),
          datum.status == Expired,
          penalty_bps >= 0,
          datum.settlement_fee_bps + penalty_bps <= 10_000,
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // disputed -> recovery (actor: arbitrator)
      AuthorizeRecovery -> {
        let expected =
          CommitmentDatum {
            ..datum,
            status: Recovery,
            version: datum.version + 1,
          }
        let cont = expect_continuing(tx, ref, expected)
        and {
          signed(tx, datum.arbitrator_pkh),
          datum.status == Disputed,
          asset_qty(cont, datum.asset_policy, datum.asset_name)
            == in_asset_qty,
          assets.lovelace_of(cont.value) == in_lovelace,
          collateral_preserved(cont, datum, in_out),
        }
      }

      // recovery -> refunded (TS ExecuteRefund; permissionless).
      // recoverable derived exactly as TS: same-asset collateral +
      // outstanding principal. Deviation, for conservation: when the
      // collateral asset DIFFERS, TS drops it from the lines; here it is
      // returned to the originator in its own asset (per-asset books).
      // The dispute bond (if paid) returns to the arbitrator in lovelace.
      ExecuteRefund -> {
        let same_asset =
          datum.asset_policy == datum.collateral_policy
            && datum.asset_name == datum.collateral_name
        let outstanding =
          if datum.funded_amount > datum.returned_amount {
            datum.funded_amount - datum.returned_amount
          } else {
            0
          }
        let recoverable =
          (if same_asset {
            datum.collateral_amount
          } else {
            0
          }) + outstanding
        let lines = refund_lines(datum.reservations, recoverable)
        // F2 FIX: refund lines, cross-asset collateral and the bond return
        // all consume outputs sequentially from one pool — one output
        // cannot satisfy two obligations (previously collateral/bond
        // used independent pays() searches over the full output list).
        let after_lines =
          list.foldl(
            lines,
            Some(tx.outputs),
            fn(line, acc) {
              when acc is {
                Some(pool) ->
                  take_payout(
                    pool,
                    line.to_pkh,
                    datum.asset_policy,
                    datum.asset_name,
                    line.amount,
                  )
                None -> None
              }
            },
          )
        let after_collateral =
          if !same_asset && datum.collateral_amount > 0
            && !datum.collateral_released {
            when after_lines is {
              Some(pool) ->
                take_payout(
                  pool,
                  datum.originator_pkh,
                  datum.collateral_policy,
                  datum.collateral_name,
                  datum.collateral_amount,
                )
              None -> None
            }
          } else {
            after_lines
          }
        let bond_back =
          if datum.bond_paid {
            when after_collateral is {
              Some(pool) ->
                when take_payout(pool, datum.arbitrator_pkh, "", "", datum.dispute_bond) is {
                  Some(_) -> True
                  None -> False
                }
              None -> False
            }
          } else {
            when after_collateral is {
              Some(_) -> True
              None -> False
            }
          }
        and {
          datum.status == Recovery,
          bond_back,
          no_continuing(tx, ref),
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// Test parameters: system_start_ms = 0, slot_length_ms = 1000, so
// posix(slot) == slot * 1000. Test-only simplification of the genesis
// conversion; production parameters come from the network config.

const test_start = 0
const test_len = 1000

const orig_pkh = #"0101"
const bene_pkh = #"0202"
const oracle_pkh = #"0303"
const arb_pkh = #"0404"
const treasury_pkh = #"0505"
const prov1_pkh = #"1111"
const prov2_pkh = #"2222"
const script_addr_pkh = #"eeee"

fn mock_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }
}

fn script_addr() {
  address.from_verification_key(script_addr_pkh)
}

// Amounts scaled x100 vs a 10 ADA commitment so every payout line clears
// the 1 ADA min-UTxO validator floor: target 1000 ADA, collateral 20%.
fn base_datum(status: Status) -> CommitmentDatum {
  CommitmentDatum {
    id: #"c1",
    originator_pkh: orig_pkh,
    beneficiary_pkh: bene_pkh,
    oracle_pkh: oracle_pkh,
    arbitrator_pkh: arb_pkh,
    treasury_pkh: treasury_pkh,
    asset_policy: "",
    asset_name: "",
    target_amount: 1_000_000_000,
    funded_amount: 0,
    returned_amount: 0,
    status,
    opens_slot: 100,
    closes_slot: 200,
    maturity_slot: 300,
    collateral_amount: 200_000_000,
    collateral_policy: "",
    collateral_name: "",
    collateral_required_bps: 2000,
    collateral_released: False,
    settlement_fee_bps: 100,
    origination_fee_bps: 0,
    provider_yield_bps: 500,
    min_commitment: 1_000_000,
    dispute_bond: 50_000_000,
    bond_paid: False,
    evidence_hash: #"0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
    version: 0,
    settlement_nonce: 0,
    settlement_consumed: False,
    planned_repayment: 0,
    penalty_bps: 0,
    reservations: [],
  }
}

fn res1() -> ReservationInfo {
  ReservationInfo {
    provider_pkh: prov1_pkh,
    amount: 300_000_000,
    yield_bps: 500,
    pool_id: "",
  }
}

fn res2() -> ReservationInfo {
  ReservationInfo {
    provider_pkh: prov2_pkh,
    amount: 700_000_000,
    yield_bps: 500,
    pool_id: "",
  }
}

fn funded_datum() -> CommitmentDatum {
  CommitmentDatum {
    ..base_datum(Funded),
    funded_amount: 1_000_000_000,
    version: 3,
    reservations: [res1(), res2()],
  }
}

fn settling_datum() -> CommitmentDatum {
  CommitmentDatum {
    ..funded_datum(),
    status: Settling,
    version: 4,
    settlement_nonce: 4,
  }
}

fn in_utxo(datum: CommitmentDatum, lovelace: Int) -> Input {
  Input {
    output_reference: mock_ref(),
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(lovelace),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn cont_out(datum: CommitmentDatum, lovelace: Int) -> Output {
  Output {
    address: script_addr(),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn pay_out(pkh: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: address.from_verification_key(pkh),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn vr_at(slot: Int) {
  interval.after(slot * test_len + test_start)
}

fn vr_between(first: Int, last: Int) {
  interval.between(first * test_len + test_start, last * test_len + test_start)
}

fn vr_before(slot: Int) {
  interval.before(slot * test_len + test_start - 1)
}

fn mk_tx(
  input: Input,
  outputs: List<Output>,
  signers: List<VerificationKeyHash>,
  vr,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [input],
    outputs,
    extra_signatories: signers,
    validity_range: vr,
  }
}


fn spend(
  datum: CommitmentDatum,
  redeemer: CommitmentRedeemer,
  tx: Transaction,
) -> Bool {
  commitment.spend(
    test_start,
    test_len,
    Some(datum),
    redeemer,
    mock_ref(),
    tx,
  )
}

// ---- Positive lifecycle: draft -> published -> fund -> funded -> settle

test publish_ok() {
  let d = base_datum(Draft)
  let expected =
    CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}

test fund_partial_ok() {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 500_000_000)],
      [prov1_pkh],
      vr_between(100, 200),
    )
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fund_complete_ok() {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let expected =
    CommitmentDatum {
      ..d,
      status: Funded,
      funded_amount: 1_000_000_000,
      version: 3,
      reservations: [res1(), res2()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 500_000_000),
      [cont_out(expected, 1_200_000_000)],
      [prov2_pkh],
      vr_between(100, 200),
    )
  spend(
    d,
    CompleteFunding {
      provider_pkh: prov2_pkh,
      amount: 700_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test prepare_settle_ok() {
  let d = funded_datum()
  let expected =
    CommitmentDatum {
      ..d,
      status: Settling,
      version: 4,
      settlement_nonce: 4,
      planned_repayment: 1_050_000_000,
    }
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [cont_out(expected, 1_200_000_000)],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, PrepareSettle { repayment_input: 1_050_000_000 }, tx)
}

// fee 1% = 10_500_000; principal 1_000_000_000; yield_pool = 39_500_000
// (short by the fee, TS-identical); yield shares 11_850_000 / 27_650_000;
// collateral 200_000_000 back to originator; remainder 0.
test execute_settle_ok() {
  let d = settling_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

// Late path: penalty 200 bps = 21_000_000 on the original input; fee
// 10_500_000; yield_pool = 18_500_000 (shares 5_550_000 / 12_950_000).
test late_settle_ok() {
  let d =
    CommitmentDatum {
      ..funded_datum(),
      status: Settling,
      version: 4,
      settlement_nonce: 4,
      penalty_bps: 200,
    }
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(treasury_pkh, 21_000_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 5_550_000),
        pay_out(prov2_pkh, 12_950_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(350),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test expire_unfunded_ok() {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 500_000_000),
      [pay_out(prov1_pkh, 300_000_000), pay_out(orig_pkh, 200_000_000)],
      [],
      vr_at(200),
    )
  spend(d, ExpireUnfunded, tx)
}

// Audit 2026-12-11: ExpireUnfunded must return the collateral (200 ADA in
// the mock UTxO) to the originator. Before the fix the validator only
// asserted the provider refunds, so any submitter could pocket the
// collateral as an unrestricted extra output.
test fail_expire_unfunded_collateral_pocketed() fail {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 500_000_000),
      [pay_out(prov1_pkh, 300_000_000), pay_out(bene_pkh, 200_000_000)],
      [],
      vr_at(200),
    )
  spend(d, ExpireUnfunded, tx)
}

// Audit 2026-12-11: a draft datum claiming prior funding/reservations
// must not publish — providers fund against the datum, and a fabricated
// funded_amount/reservation list would corrupt the derived settlement.
test fail_publish_with_prefunded_datum() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Draft),
      funded_amount: 300_000_000,
      returned_amount: 5,
      reservations: [res1()],
    }
  let expected =
    CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}

test fail_publish_negative_collateral_ratio() fail {
  let d =
    CommitmentDatum { ..base_datum(Draft), collateral_required_bps: -1 }
  let expected =
    CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}

// Audit 2026-12-11: TS caps reservation yieldBps at 50_000 (fund schema +
// creation fees); the redeemer value must be bounded on-chain too.
test fail_fund_yield_bps_above_cap() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [
        ReservationInfo {
          provider_pkh: prov1_pkh,
          amount: 300_000_000,
          yield_bps: 999_999,
          pool_id: "",
        },
      ],
    }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 500_000_000)],
      [prov1_pkh],
      vr_between(100, 200),
    )
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 999_999,
      pool_id: "",
    },
    tx,
  )
}

test maturity_default_dispute_recovery_refund_ok() {
  // funded -> expired (freeze) at maturity
  let d0 = funded_datum()
  let d1 = CommitmentDatum { ..d0, status: Expired, version: 4 }
  let tx0 =
    mk_tx(
      in_utxo(d0, 1_200_000_000),
      [cont_out(d1, 1_200_000_000)],
      [],
      vr_at(300),
    )
  // expired -> disputed (bond 50_000_000 locked in)
  let d2 =
    CommitmentDatum { ..d1, status: Disputed, version: 5, bond_paid: True }
  let tx1 =
    mk_tx(
      in_utxo(d1, 1_200_000_000),
      [cont_out(d2, 1_250_000_000)],
      [arb_pkh],
      vr_at(310),
    )
  // disputed -> recovery
  let d3 = CommitmentDatum { ..d2, status: Recovery, version: 6 }
  let tx2 =
    mk_tx(
      in_utxo(d2, 1_250_000_000),
      [cont_out(d3, 1_250_000_000)],
      [arb_pkh],
      vr_at(320),
    )
  // recovery -> refunded: recoverable = 200M collateral (same asset) +
  // 1_000M outstanding = 1_200M; pro-rata 360M / 840M; bond back.
  let tx3 =
    mk_tx(
      in_utxo(d3, 1_250_000_000),
      [
        pay_out(prov1_pkh, 360_000_000),
        pay_out(prov2_pkh, 840_000_000),
        pay_out(arb_pkh, 50_000_000),
      ],
      [],
      vr_at(330),
    )
  commitment.spend(test_start, test_len, Some(d0), MaturityDefault, mock_ref(), tx0)
    && commitment.spend(test_start, test_len, Some(d1), RaiseDispute, mock_ref(), tx1)
    && commitment.spend(test_start, test_len, Some(d2), AuthorizeRecovery, mock_ref(), tx2)
    && commitment.spend(test_start, test_len, Some(d3), ExecuteRefund, mock_ref(), tx3)
}

// ---- Adversarial tests (each must FAIL the validator) ----

test fail_publish_wrong_signer() fail {
  let d = base_datum(Draft)
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 200_000_000)], [prov1_pkh], vr_before(100))
  spend(d, PublishCommitment, tx)
}

test fail_publish_collateral_short_by_one() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Draft),
      collateral_amount: 199_999_999,
    }
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(in_utxo(d, 199_999_999), [cont_out(expected, 199_999_999)], [orig_pkh], vr_before(100))
  spend(d, PublishCommitment, tx)
}

test fail_publish_after_window_opens() fail {
  let d = base_datum(Draft)
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 200_000_000)], [orig_pkh], vr_at(100))
  spend(d, PublishCommitment, tx)
}

test fail_fund_wrong_signer() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 500_000_000)], [orig_pkh], vr_between(100, 200))
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_fund_beyond_target() fail {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let big =
    ReservationInfo {
      provider_pkh: prov2_pkh,
      amount: 800_000_000,
      yield_bps: 500,
      pool_id: "",
    }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 1_100_000_000,
      version: 3,
      reservations: [res1(), big],
    }
  let tx =
    mk_tx(in_utxo(d, 500_000_000), [cont_out(expected, 1_300_000_000)], [prov2_pkh], vr_between(100, 200))
  spend(
    d,
    FundCommitment {
      provider_pkh: prov2_pkh,
      amount: 800_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_fund_exact_target_must_use_complete() fail {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 1_000_000_000,
      version: 3,
      reservations: [res1(), res2()],
    }
  let tx =
    mk_tx(in_utxo(d, 500_000_000), [cont_out(expected, 1_200_000_000)], [prov2_pkh], vr_between(100, 200))
  spend(
    d,
    FundCommitment {
      provider_pkh: prov2_pkh,
      amount: 700_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_fund_outside_window() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 500_000_000)], [prov1_pkh], vr_at(201))
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_fund_overspend_conservation() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 499_999_999)], [prov1_pkh], vr_between(100, 200))
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_prepare_before_funded() fail {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let expected =
    CommitmentDatum {
      ..d,
      status: Settling,
      version: 3,
      settlement_nonce: 3,
      planned_repayment: 315_000_000,
    }
  let tx =
    mk_tx(in_utxo(d, 500_000_000), [cont_out(expected, 500_000_000)], [oracle_pkh], vr_at(250))
  spend(d, PrepareSettle { repayment_input: 315_000_000 }, tx)
}

test fail_execute_before_prepare() fail {
  let d = funded_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [pay_out(prov1_pkh, 300_000_000)],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_execute_zero_nonce() fail {
  let d = CommitmentDatum { ..settling_datum(), settlement_nonce: 0 }
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_execute_missing_yield_payout() fail {
  let d = settling_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_execute_wrong_signer() fail {
  let d = settling_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [orig_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_execute_wrong_repayment_input() fail {
  let d = settling_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_049_999_999 }, tx)
}

test fail_duplicate_settle_replay() fail {
  let d =
    CommitmentDatum {
      ..settling_datum(),
      status: Settled,
      version: 5,
      settlement_consumed: True,
    }
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
      ],
      [oracle_pkh],
      vr_at(260),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_refund_from_wrong_state() fail {
  let d = funded_datum()
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [pay_out(prov1_pkh, 360_000_000)],
      [],
      vr_at(330),
    )
  spend(d, ExecuteRefund, tx)
}

test fail_dispute_from_published() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: Disputed,
      version: 2,
      bond_paid: True,
    }
  let tx =
    mk_tx(in_utxo(d, 200_000_000), [cont_out(expected, 250_000_000)], [arb_pkh], vr_at(150))
  spend(d, RaiseDispute, tx)
}

test fail_expire_before_deadline() fail {
  let d =
    CommitmentDatum {
      ..base_datum(PartiallyFunded),
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 500_000_000),
      [pay_out(prov1_pkh, 300_000_000)],
      [],
      vr_at(150),
    )
  spend(d, ExpireUnfunded, tx)
}

// ---- Pure waterfall math (compute_waterfall / refund_lines directly) ----

test waterfall_residue_edge_created_first_line() {
  let rs = [
    ReservationInfo { provider_pkh: prov1_pkh, amount: 1, yield_bps: 0, pool_id: "" },
    ReservationInfo { provider_pkh: prov2_pkh, amount: 1, yield_bps: 0, pool_id: "" },
  ]
  let wf = compute_waterfall(rs, 1, 0, 0)
  expect [line] = wf.principal_lines
  line.to_pkh == prov1_pkh && line.amount == 1 && wf.remainder == 0
}

test waterfall_fee_penalty_on_original_input() {
  let rs = [
    ReservationInfo { provider_pkh: prov1_pkh, amount: 10_000, yield_bps: 0, pool_id: "" },
  ]
  let wf = compute_waterfall(rs, 10_000, 100, 100)
  wf.fee == 100 && wf.penalty == 100 && wf.principal_pool == 9_800
}

test waterfall_overpay_remainder() {
  let rs = [
    ReservationInfo { provider_pkh: prov1_pkh, amount: 100, yield_bps: 1000, pool_id: "" },
    ReservationInfo { provider_pkh: prov2_pkh, amount: 100, yield_bps: 1000, pool_id: "" },
  ]
  let wf = compute_waterfall(rs, 300, 0, 0)
  wf.principal_pool == 200 && wf.yield_pool == 20 && wf.remainder == 80
}

test waterfall_yield_residue_first_line() {
  let rs = [
    ReservationInfo { provider_pkh: prov1_pkh, amount: 2, yield_bps: 5000, pool_id: "" },
    ReservationInfo { provider_pkh: prov2_pkh, amount: 2, yield_bps: 5000, pool_id: "" },
  ]
  let wf0 = compute_waterfall(rs, 4, 0, 0)
  let wf = compute_waterfall(rs, 6, 0, 0)
  expect [l1, l2] = wf.yield_lines
  wf0.yield_pool == 0 && l1.amount == 1 && l2.amount == 1
}

test refund_split_residue_to_first() {
  let rs = [
    ReservationInfo { provider_pkh: prov1_pkh, amount: 2, yield_bps: 0, pool_id: "" },
    ReservationInfo { provider_pkh: prov2_pkh, amount: 2, yield_bps: 0, pool_id: "" },
    ReservationInfo { provider_pkh: orig_pkh, amount: 2, yield_bps: 0, pool_id: "" },
  ]
  let lines = refund_lines(rs, 100)
  expect [l1, l2, l3] = lines
  l1.amount == 34 && l2.amount == 33 && l3.amount == 33
}

// ---- F1 regression: EXCLUSIVE (semi-open) validity upper bounds ----
// The ledger presents validity ranges with exclusive upper bounds
// (posix(last_valid_slot + 1)); interval.between (inclusive upper)
// masked the old at_or_before bug. These tests build intervals the way
// the ledger presents them.

fn vr_excl(lo_posix: Int, hi_posix_exclusive: Int) {
  interval.Interval {
    lower_bound: interval.IntervalBound {
      bound_type: interval.Finite(lo_posix),
      is_inclusive: True,
    },
    upper_bound: interval.IntervalBound {
      bound_type: interval.Finite(hi_posix_exclusive),
      is_inclusive: False,
    },
  }
}

fn tx_with_vr(vr) -> Transaction {
  Transaction { ..placeholder, validity_range: vr }
}

test at_or_before_exclusive_upper_bound_semantics() {
  let through_closes = tx_with_vr(vr_excl(0, 201_000))
  let ends_at_closes = tx_with_vr(vr_excl(0, 200_000))
  let beyond_closes = tx_with_vr(vr_excl(0, 202_000))
  and {
    at_or_before(through_closes, test_start, test_len, 200),
    !at_or_before(through_closes, test_start, test_len, 199),
    at_or_before(ends_at_closes, test_start, test_len, 199),
    !at_or_before(ends_at_closes, test_start, test_len, 198),
    !at_or_before(beyond_closes, test_start, test_len, 200),
  }
}

test fund_in_closes_slot_exclusive_upper_ok() {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 500_000_000)],
      [prov1_pkh],
      vr_excl(100_000, 201_000),
    )
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

test fail_fund_exclusive_upper_beyond_closes() fail {
  let d = CommitmentDatum { ..base_datum(Published), version: 1 }
  let expected =
    CommitmentDatum {
      ..d,
      status: PartiallyFunded,
      funded_amount: 300_000_000,
      version: 2,
      reservations: [res1()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 500_000_000)],
      [prov1_pkh],
      vr_excl(100_000, 202_000),
    )
  spend(
    d,
    FundCommitment {
      provider_pkh: prov1_pkh,
      amount: 300_000_000,
      yield_bps: 500,
      pool_id: "",
    },
    tx,
  )
}

// ---- F2 regression: one output must not satisfy two obligations ----

test fail_execute_collateral_double_count() fail {
  let d =
    CommitmentDatum {
      ..settling_datum(),
      originator_pkh: prov1_pkh,
      collateral_amount: 300_000_000,
    }
  let tx =
    mk_tx(
      in_utxo(d, 1_200_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test fail_execute_refund_bond_double_count() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Recovery),
      funded_amount: 1_000_000_000,
      version: 6,
      arbitrator_pkh: prov1_pkh,
      dispute_bond: 360_000_000,
      bond_paid: True,
      reservations: [res1(), res2()],
    }
  let tx =
    mk_tx(
      in_utxo(d, 1_560_000_000),
      [
        pay_out(prov1_pkh, 360_000_000),
        pay_out(prov2_pkh, 840_000_000),
      ],
      [],
      vr_at(330),
    )
  spend(d, ExecuteRefund, tx)
}

// ---- Residual-risk audit 2026-12-11 (follow-up): distinct-token collateral
// preservation, locked-collateral check at publish, smuggled payout fields,
// and dispute-bond accounting on the settle path. Each fail-test below
// PASSED the validator before its fix (spend succeeded) — i.e. failed as a
// `fail` test — demonstrating the bug.

const coll_policy = #"c001"
const coll_name = #"434f4c"

fn token_value(lovelace: Int, policy: ByteArray, name: ByteArray, qty: Int) {
  assets.from_lovelace(lovelace) |> assets.add(policy, name, qty)
}

fn in_utxo_token(
  datum: CommitmentDatum,
  lovelace: Int,
  policy: ByteArray,
  name: ByteArray,
  qty: Int,
) -> Input {
  Input {
    output_reference: mock_ref(),
    output: Output {
      address: script_addr(),
      value: token_value(lovelace, policy, name, qty),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn pay_out_token(
  pkh: VerificationKeyHash,
  lovelace: Int,
  policy: ByteArray,
  name: ByteArray,
  qty: Int,
) -> Output {
  Output {
    address: address.from_verification_key(pkh),
    value: token_value(lovelace, policy, name, qty),
    datum: NoDatum,
    reference_script: None,
  }
}

// Permissionless MaturityDefault must not drain a distinct collateral
// token: continuing output drops the token, attacker output takes it.
test fail_maturity_default_collateral_token_drained() fail {
  let d =
    CommitmentDatum {
      ..funded_datum(),
      collateral_policy: coll_policy,
      collateral_name: coll_name,
      collateral_amount: 200_000_000,
    }
  let expected = CommitmentDatum { ..d, status: Expired, version: 4 }
  let tx =
    mk_tx(
      in_utxo_token(d, 1_000_000_000, coll_policy, coll_name, 200_000_000),
      [
        cont_out(expected, 1_000_000_000),
        pay_out_token(oracle_pkh, 1_000_000, coll_policy, coll_name, 200_000_000),
      ],
      [],
      vr_at(300),
    )
  spend(d, MaturityDefault, tx)
}

// Publish must verify the collateral is actually locked in the UTxO, not
// merely claimed by the datum field providers fund against.
test fail_publish_collateral_not_locked() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Draft),
      collateral_policy: coll_policy,
      collateral_name: coll_name,
      collateral_amount: 200_000_000,
    }
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}

// A draft smuggling bond_paid / a nonzero penalty_bps changes later payout
// behaviour (bond windfall on refund; penalty on the normal settle path).
// Publish must reject both.
test fail_publish_with_bond_paid_and_penalty_smuggled() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Draft),
      bond_paid: True,
      penalty_bps: 500,
    }
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}

// After RaiseDispute -> ResolveToFulfillment, the bond lovelace remains in
// the UTxO. ExecuteSettle must return it to the arbitrator; here the
// oracle pockets it as an unrestricted change output instead.
test fail_execute_settle_bond_pocketed() fail {
  let d = CommitmentDatum { ..settling_datum(), bond_paid: True }
  let tx =
    mk_tx(
      in_utxo(d, 1_250_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
        pay_out(oracle_pkh, 50_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

test execute_settle_bond_returned_ok() {
  let d = CommitmentDatum { ..settling_datum(), bond_paid: True }
  let tx =
    mk_tx(
      in_utxo(d, 1_250_000_000),
      [
        pay_out(treasury_pkh, 10_500_000),
        pay_out(prov1_pkh, 300_000_000),
        pay_out(prov2_pkh, 700_000_000),
        pay_out(prov1_pkh, 11_850_000),
        pay_out(prov2_pkh, 27_650_000),
        pay_out(orig_pkh, 200_000_000),
        pay_out(arb_pkh, 50_000_000),
      ],
      [oracle_pkh],
      vr_at(250),
    )
  spend(d, ExecuteSettle { repayment_input: 1_050_000_000 }, tx)
}

// collateral_released=true in the draft datum would make every terminal
// branch skip the collateral return while the token stays locked in the
// UTxO — pocketable by the tx submitter. No redeemer ever sets the flag,
// so publish must reject it whenever collateral is posted.
test fail_publish_with_collateral_released_smuggled() fail {
  let d =
    CommitmentDatum {
      ..base_datum(Draft),
      collateral_released: True,
    }
  let expected = CommitmentDatum { ..d, status: Published, version: 1 }
  let tx =
    mk_tx(
      in_utxo(d, 200_000_000),
      [cont_out(expected, 200_000_000)],
      [orig_pkh],
      vr_before(100),
    )
  spend(d, PublishCommitment, tx)
}
