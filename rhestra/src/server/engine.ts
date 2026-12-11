import {
  ASSETS,
  type Actor,
  type Commitment,
  type Pool,
  type ProtocolEvent,
  type ProtocolParams,
  type Reservation,
  type WaterfallResult,
} from "@/lib/protocol/types";
import { TRANSITIONS } from "@/lib/protocol/types";
import { getChain, getState, persist, pushEvent } from "./store";
import { computeWaterfall, computeRefundSplit } from "./waterfall";

/**
 * RHESTRA protocol engine.
 *
 * Every mutation goes through the state machine: it verifies the transition
 * exists, the actor is authorized, the redeemer guards hold, then records
 * the transaction reference and a protocol event. No caller can bypass
 * transition checks - the same discipline the Aiken validators enforce on
 * chain. A version nonce is consumed on every state change (replay
 * protection) and the settlement nonce guarantees single execution.
 */

export class ProtocolError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "invalid_transition"
      | "unauthorized_actor"
      | "forbidden_role"
      | "guard_failed"
      | "not_found"
      | "insufficient_funds"
      | "policy_violation"
      | "double_settlement"
      | "insufficient_ada"
  ) {
    super(message);
  }
}

export interface ActionResult {
  ok: true;
  commitment?: Commitment;
  reservation?: Reservation;
  waterfall?: WaterfallResult;
  txHash: string;
  message: string;
}

/** Money inputs must be positive safe integers: NaN/fractional amounts
 *  would otherwise slip past `<= 0` comparisons (NaN) and poison balances. */
function requirePositiveAmount(amount: number, label: string): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ProtocolError(`${label} must be a positive integer amount`, "guard_failed");
  }
}

function requireBps(value: number, label: string, max: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new ProtocolError(`${label} must be an integer between 0 and ${max} bps`, "guard_failed");
  }
}

function findCommitment(id: string): Commitment {
  const c = getState().commitments.find((x) => x.id === id);
  if (!c) throw new ProtocolError(`Commitment ${id} not found`, "not_found");
  return c;
}

function assertTransition(
  c: Commitment,
  to: Commitment["status"],
  actor: Actor
) {
  const t = TRANSITIONS.find((tr) => tr.from === c.status && tr.to === to);
  if (!t) {
    throw new ProtocolError(
      `Transition ${c.status} -> ${to} does not exist for ${c.id}`,
      "invalid_transition"
    );
  }
  if (t.actor !== actor) {
    throw new ProtocolError(
      `Actor ${actor} is not authorized for ${t.redeemer} (requires ${t.actor})`,
      "unauthorized_actor"
    );
  }
  return t;
}

function recordTx(c: Commitment, purpose: Commitment["txs"][number]["purpose"], note: string) {
  const ref = getChain().txRef(purpose, `${c.id}:${purpose}:${c.version}`);
  c.txs.push(ref);
  c.version += 1;
  return ref;
}

function event(
  type: string,
  summary: string,
  severity: ProtocolEvent["severity"],
  commitmentId?: string,
  actor?: Actor
) {
  pushEvent({ at: Date.now(), type, summary, severity, commitmentId, actor });
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

export function getCommitments(): Commitment[] {
  return getState().commitments;
}

export function getCommitment(id: string): Commitment {
  return findCommitment(id);
}

export function getReservations(commitmentId?: string): Reservation[] {
  const rs = getState().reservations;
  return commitmentId ? rs.filter((r) => r.commitmentId === commitmentId) : rs;
}

export function getPools(): Pool[] {
  return getState().pools;
}

export function getParams(): ProtocolParams {
  return getState().params;
}

export function previewWaterfall(commitmentId: string, repaymentInput: number, penaltyBps?: number): WaterfallResult {
  const c = findCommitment(commitmentId);
  const rs = getReservations(commitmentId);
  return computeWaterfall({
    commitment: c,
    reservations: rs,
    params: getParams(),
    repaymentInput,
    penaltyBps,
    collateralRelease: c.collateral.postedAmount > 0 && !c.collateral.releasedAt,
  });
}

/* ------------------------------------------------------------------ */
/* Actions - Journey A through D                                       */
/* ------------------------------------------------------------------ */

/** Journey A step 10: sign and publish. */
export function publishCommitment(id: string, actorAddress: string): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  const t = assertTransition(c, "published", "originator");

  // Guards: collateral locked, evidence present, window opens in future,
  // target above protocol minimum.
  if (c.collateral.postedAmount <= 0) {
    throw new ProtocolError("Collateral must be locked before publishing", "guard_failed");
  }
  const coverage =
    (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 10_000;
  if (coverage < c.collateral.requiredRatioBps) {
    throw new ProtocolError(
      `Collateral coverage ${(coverage / 100).toFixed(1)}% is below required ${(c.collateral.requiredRatioBps / 100).toFixed(1)}%`,
      "guard_failed"
    );
  }
  if (c.evidence.length === 0) {
    throw new ProtocolError("At least one evidence hash must be published", "guard_failed");
  }
  if (c.fundingWindow.opensAt <= Date.now()) {
    throw new ProtocolError("Funding window must open in the future at publish time", "guard_failed");
  }
  if (c.asset === "ada" && c.targetAmount < s.params.minCommitmentLovelace) {
    throw new ProtocolError("Commitment target is below the protocol minimum", "guard_failed");
  }

  recordTx(c, "collateral_lock", "collateral");
  recordTx(c, "publish", "publish");
  c.status = "published";
  c.publishedAt = Date.now();
  event("commitment.published", `${c.id} published: ${c.title}`, "info", c.id, "originator");
  return {
    ok: true,
    commitment: c,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: `${t.redeemer} accepted. Commitment is live on the Exchange.`,
  };
}

/** Journey B step 7: provider signs the funding transaction. */
export function fundCommitment(
  id: string,
  providerId: string,
  providerLabel: string,
  amount: number,
  poolId?: string,
  yieldBps?: number
): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  const t = assertTransition(c, "partially_funded", "provider");

  if (!(c.status === "published" || c.status === "partially_funded")) {
    throw new ProtocolError("Commitment is not open for funding", "invalid_transition");
  }
  const now = Date.now();
  if (now < c.fundingWindow.opensAt || now > c.fundingWindow.closesAt) {
    throw new ProtocolError("Funding window is closed", "guard_failed");
  }
  const remaining = c.targetAmount - c.fundedAmount;
  requirePositiveAmount(amount, "Allocation");
  if (amount > remaining) {
    throw new ProtocolError(
      `Allocation must be between 1 and the remaining ${remaining} base units`,
      "guard_failed"
    );
  }
  if (yieldBps !== undefined) requireBps(yieldBps, "yieldBps", 50_000);

  const reservation: Reservation = {
    id: `RS-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    commitmentId: c.id,
    providerId,
    providerLabel,
    poolId,
    amount,
    yieldBps: yieldBps ?? c.fees.providerYieldBps,
    status: "active",
    createdAt: now,
    lockUntil: c.maturityAt,
  };

  if (poolId) {
    const pool = s.pools.find((p) => p.id === poolId);
    if (!pool) throw new ProtocolError("Pool not found", "not_found");
    if (!pool.policy.allowedCategories.includes(c.category)) {
      throw new ProtocolError(
        `Pool ${pool.id} does not fund category ${c.category}`,
        "policy_violation"
      );
    }
    const coverage = (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 10_000;
    if (coverage < pool.policy.minCollateralRatioBps) {
      throw new ProtocolError(
        `Commitment collateral coverage below pool minimum ${(pool.policy.minCollateralRatioBps / 100).toFixed(0)}%`,
        "policy_violation"
      );
    }
    const available = pool.deposited - pool.reserved;
    if (amount > available) {
      throw new ProtocolError("Pool has insufficient available liquidity", "insufficient_funds");
    }
    if (amount > (pool.deposited * pool.policy.maxPerCommitmentBps) / 10_000) {
      throw new ProtocolError(
        `Allocation exceeds pool per-commitment limit (${(pool.policy.maxPerCommitmentBps / 100).toFixed(1)}% of deposits)`,
        "policy_violation"
      );
    }
    const categoryExposure = s.reservations
      .filter((r) => r.poolId === poolId && r.status === "active")
      .reduce((sum, r) => {
        const cc = s.commitments.find((x) => x.id === r.commitmentId);
        return sum + (cc?.category === c.category ? r.amount : 0);
      }, 0);
    if (categoryExposure + amount > (pool.deposited * pool.policy.maxCategoryConcentrationBps) / 10_000) {
      throw new ProtocolError(
        "Category concentration limit would be exceeded",
        "policy_violation"
      );
    }
    pool.reserved += amount;
    pool.deployed += amount;
  }

  s.reservations.push(reservation);
  c.fundedAmount += amount;
  recordTx(c, "fund", "fund");
  if (c.fundedAmount === c.targetAmount) {
    assertTransition(c, "funded", "provider");
    c.status = "funded";
    c.fundedAt = now;
    event("funding.completed", `${c.id} fully funded (${amount} base units final allocation).`, "info", c.id, "provider");
  } else {
    assertTransition(c, "partially_funded", "provider");
    c.status = "partially_funded";
    event(
      "funding.partial",
      `${c.id} funded to ${((c.fundedAmount / c.targetAmount) * 100).toFixed(0)}% by ${providerLabel}.`,
      "info",
      c.id,
      "provider"
    );
  }
  persist();
  return {
    ok: true,
    commitment: c,
    reservation,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: `Reservation ${reservation.id} recorded. ${t.redeemer} accepted.`,
  };
}

/** Journey C: prepare then execute the deterministic waterfall. */
export function prepareSettlement(id: string, repaymentInput: number): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  assertTransition(c, "settling", "settlement_oracle");

  const hasAuthorization = c.attestations.some(
    (a) => a.subject === "repayment_authorized" && a.status === "attested"
  );
  if (!hasAuthorization) {
    throw new ProtocolError(
      "No authorized repayment attestation present; settlement cannot be prepared",
      "guard_failed"
    );
  }
  // Validity interval: the funded -> settling transition above guarantees
  // status === "funded", so a maturity that has already passed must go
  // through MaturityDefault + arbitrator-authorized late settlement
  // (with penalty) instead of the normal path.
  if (Date.now() > c.maturityAt) {
    throw new ProtocolError("Validity interval violated", "guard_failed");
  }
  if (!Number.isSafeInteger(repaymentInput) || repaymentInput <= 0) {
    throw new ProtocolError("Repayment input must be positive", "guard_failed");
  }
  c.latePenaltyBps = 0;

  const wf = previewWaterfall(id, repaymentInput);
  c.settlementNonce = `${c.id}:${c.version}:${Date.now()}`;
  recordTx(c, "settle_prepare", "settle_prepare");
  c.status = "settling";
  event(
    "settlement.prepared",
    `${c.id} settlement prepared; waterfall of ${wf.lines.length} lines locked pending execution.`,
    "info",
    c.id,
    "settlement_oracle"
  );
  persist();
  return {
    ok: true,
    commitment: c,
    waterfall: wf,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: "Settlement prepared. Waterfall locked; execute to distribute.",
  };
}

export function executeSettlement(id: string): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  assertTransition(c, "settled", "settlement_oracle");

  if (!c.settlementNonce) {
    throw new ProtocolError("No prepared settlement; prepare before executing", "guard_failed");
  }
  // Double-settlement protection: a consumed nonce can never execute again.
  if ((c as Commitment & { nonceConsumed?: boolean }).nonceConsumed) {
    throw new ProtocolError("Settlement nonce already consumed; double settlement blocked", "double_settlement");
  }

  // The prepared repayment input is derived from the commitment's outstanding
  // principal plus yield - deterministic, no caller-supplied distribution.
  const rs = getReservations(id);
  const principal = rs.filter((r) => r.status === "active").reduce((x, r) => x + r.amount, 0);
  const yieldDue = rs
    .filter((r) => r.status === "active")
    .reduce((x, r) => {
      if (!Number.isSafeInteger(r.amount) || !Number.isSafeInteger(r.yieldBps)) {
        throw new ProtocolError(`Reservation ${r.id} has a non-integer amount or yield`, "guard_failed");
      }
      return x + Number((BigInt(r.amount) * BigInt(r.yieldBps)) / 10_000n);
    }, 0);
  const repaymentInput = principal + yieldDue;

  const wf = computeWaterfall({
    commitment: c,
    reservations: rs,
    params: s.params,
    repaymentInput,
    penaltyBps: c.latePenaltyBps ?? 0,
    collateralRelease: !c.collateral.releasedAt,
  });

  // Apply lines to state.
  for (const r of rs.filter((x) => x.status === "active")) {
    const principalLine = wf.lines.find(
      (l) => l.role === "provider_principal" && l.note.includes(r.id)
    );
    const yieldLine = wf.lines.find(
      (l) => l.role === "provider_yield" && l.note.includes(r.id)
    );
    r.status = "repaid";
    r.settledAt = Date.now();
    r.repaidAmount = principalLine?.amount ?? 0;
    r.yieldedAmount = yieldLine?.amount ?? 0;
  }
  if (c.collateral.postedAmount > 0) c.collateral.releasedAt = Date.now();
  c.returnedAmount = wf.providersTotal;
  c.status = "settled";
  c.settledAt = Date.now();
  c.closedAt = Date.now();
  (c as Commitment & { nonceConsumed?: boolean }).nonceConsumed = true;
  recordTx(c, "settle_execute", "settle_execute");

  for (const pool of s.pools) {
    const poolRs = rs.filter((r) => r.poolId === pool.id);
    const deployed = poolRs.reduce((x, r) => x + r.amount, 0);
    pool.deployed = Math.max(0, pool.deployed - deployed);
    pool.reserved = Math.max(0, pool.reserved - deployed);
    pool.returned += poolRs.reduce((x, r) => x + (r.repaidAmount ?? 0) + (r.yieldedAmount ?? 0), 0);
  }

  event(
    "settlement.executed",
    `${c.id} waterfall executed; ${wf.providersTotal} base units to providers, ${wf.feesTotal} in protocol fees.`,
    "info",
    c.id,
    "settlement_oracle"
  );
  persist();
  return {
    ok: true,
    commitment: c,
    waterfall: wf,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: "Waterfall executed. Capital and fees distributed deterministically.",
  };
}

/** Journey D: failure paths. The validator blocks unauthorized withdrawal. */
export function expireCommitment(id: string): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  const now = Date.now();
  if (now < c.maturityAt && now < c.fundingWindow.closesAt) {
    throw new ProtocolError("Neither funding window nor maturity has elapsed", "guard_failed");
  }

  if (c.status === "published" || c.status === "partially_funded") {
    assertTransition(c, "expired", "protocol");
    // ExpireUnfunded: deposits return pro rata to providers.
    const rs = getReservations(id).filter((r) => r.status === "active");
    const total = rs.reduce((x, r) => x + r.amount, 0);
    for (const r of rs) {
      r.status = "refunded";
      r.settledAt = now;
      r.repaidAmount = r.amount;
      r.yieldedAmount = 0;
      if (r.poolId) {
        const pool = s.pools.find((p) => p.id === r.poolId);
        if (pool) {
          pool.reserved = Math.max(0, pool.reserved - r.amount);
          pool.deployed = Math.max(0, pool.deployed - r.amount);
          pool.returned += r.amount;
        }
      }
    }
    c.returnedAmount = total;
    c.status = "expired";
    c.closedAt = now;
    recordTx(c, "refund", "expire");
    event(
      "commitment.expired",
      `${c.id} funding window closed; ${rs.length} reservation(s) refunded.`,
      "attention",
      c.id,
      "protocol"
    );
    persist();
    return { ok: true, commitment: c, txHash: c.txs[c.txs.length - 1].txHash, message: "Funding window expired; deposits returned." };
  }

  if (c.status === "funded") {
    assertTransition(c, "expired", "protocol");
    // MaturityDefault: no withdrawal, claims preserved.
    c.status = "expired";
    recordTx(c, "refund", "maturity_default");
    event(
      "maturity.default",
      `${c.id} reached maturity without authorized repayment; provider claims preserved, withdrawals frozen.`,
      "critical",
      c.id,
      "protocol"
    );
    persist();
    return { ok: true, commitment: c, txHash: c.txs[c.txs.length - 1].txHash, message: "Maturity default recorded; claims preserved." };
  }

  throw new ProtocolError(`Commitment ${c.id} in ${c.status} cannot expire`, "invalid_transition");
}

export function raiseDispute(id: string, note: string): ActionResult {
  const c = findCommitment(id);
  assertTransition(c, "disputed", "arbitrator");
  const s = getState();
  const org = s.organizations.find((o) => o.id === c.orgId);
  if (org && org.treasuryLovelace < s.params.disputeBondLovelace) {
    throw new ProtocolError("Organization treasury cannot cover the dispute bond", "insufficient_funds");
  }
  if (org) org.treasuryLovelace -= s.params.disputeBondLovelace;

  c.attestations.push({
    id: `AT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    subject: "dispute",
    claim: note || "Dispute raised on unresolved obligation.",
    issuer: "arbitrator",
    status: "disputed",
    issuedAt: Date.now(),
    txHash: getChain().txHash(`${c.id}:dispute`),
    note: `Dispute bond ${(s.params.disputeBondLovelace / 1_000_000).toLocaleString("en-US")} ADA locked.`,
  });
  recordTx(c, "dispute", "dispute");
  c.status = "disputed";
  event("dispute.raised", `${c.id} dispute bond posted; withdrawals frozen.`, "critical", c.id, "arbitrator");
  persist();
  return { ok: true, commitment: c, txHash: c.txs[c.txs.length - 1].txHash, message: "Dispute recorded; state frozen." };
}

export function resolveToFulfillment(id: string): ActionResult {
  const c = findCommitment(id);
  assertTransition(c, "settling", "arbitrator");
  c.latePenaltyBps = 0;
  c.settlementNonce = `${c.id}:${c.version}:${Date.now()}`;
  recordTx(c, "settle_prepare", "resolve");
  c.status = "settling";
  event("dispute.resolved", `${c.id} arbitration authorizes repayment; settlement prepared.`, "info", c.id, "arbitrator");
  persist();
  return prepareExecution(id);
}

export function authorizeLateSettlement(id: string, penaltyBps = 0): ActionResult {
  const c = findCommitment(id);
  assertTransition(c, "settling", "arbitrator");
  requireBps(penaltyBps, "penaltyBps", 10_000);
  if (getState().params.settlementFeeBps + penaltyBps > 10_000) {
    throw new ProtocolError("settlementFeeBps + penaltyBps exceeds 10000 bps (100%)", "guard_failed");
  }
  c.settlementNonce = `${c.id}:${c.version}:${Date.now()}`;
  c.latePenaltyBps = penaltyBps;
  recordTx(c, "settle_prepare", "late_settlement");
  c.status = "settling";
  event("settlement.late_authorized", `${c.id} late settlement authorized with penalty.`, "attention", c.id, "arbitrator");
  persist();
  return prepareExecution(id);
}

function prepareExecution(id: string): ActionResult {
  const c = findCommitment(id);
  return {
    ok: true,
    commitment: c,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: "Arbitration recorded. Execute the waterfall to settle.",
  };
}

export function authorizeRecovery(id: string): ActionResult {
  const c = findCommitment(id);
  assertTransition(c, "recovery", "arbitrator");
  c.attestations.push({
    id: `AT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    subject: "recovery_ruling",
    claim: "Arbitration ruling: recovery approved, collateral liquidation to claims.",
    issuer: "arbitrator",
    status: "attested",
    issuedAt: Date.now(),
    txHash: getChain().txHash(`${c.id}:recover`),
  });
  recordTx(c, "recover", "recover");
  c.status = "recovery";
  event("recovery.authorized", `${c.id} recovery ruling recorded; collateral liquidation scheduled.`, "critical", c.id, "arbitrator");
  persist();
  return { ok: true, commitment: c, txHash: c.txs[c.txs.length - 1].txHash, message: "Recovery authorized." };
}

export function executeRefund(id: string): ActionResult {
  const s = getState();
  const c = findCommitment(id);
  assertTransition(c, "refunded", "protocol");

  const rs = getReservations(id);
  const collateral = c.collateral.postedAmount;
  const outstandingFunds = Math.max(0, c.fundedAmount - c.returnedAmount);
  const recoverable =
    (c.collateral.postedAsset === c.asset ? collateral : 0) + outstandingFunds;

  const split = computeRefundSplit(c, rs, recoverable);
  let returned = 0;
  for (const row of split) {
    const r = rs.find((x) => x.id === row.reservationId)!;
    r.status = "refunded";
    r.settledAt = Date.now();
    r.repaidAmount = row.amount;
    r.yieldedAmount = 0;
    returned += row.amount;
    if (r.poolId) {
      const pool = s.pools.find((p) => p.id === r.poolId);
      if (pool) {
        pool.reserved = Math.max(0, pool.reserved - r.amount);
        pool.deployed = Math.max(0, pool.deployed - r.amount);
        pool.returned += row.amount;
      }
    }
  }
  c.returnedAmount += returned;
  c.collateral.releasedAt = Date.now();
  c.status = "refunded";
  c.closedAt = Date.now();
  recordTx(c, "refund", "refund_execute");
  event(
    "refund.executed",
    `${c.id} refund executed pro rata; ${(recoverable > 0 ? (returned / (c.fundedAmount || 1)) * 100 : 0).toFixed(0)}% of principal recovered.`,
    "critical",
    c.id,
    "protocol"
  );
  persist();
  return {
    ok: true,
    commitment: c,
    txHash: c.txs[c.txs.length - 1].txHash,
    message: `Refund executed: ${returned.toLocaleString("en-US")} base units returned pro rata.`,
  };
}

/** Evidence registry: publish a content hash on-chain. */
export function publishEvidence(
  id: string,
  label: string,
  content: string,
  contentType: string,
  sizeBytes: number,
  disclosedTo: "public" | "counterparties",
  sha256Hex: string
): ActionResult {
  const c = findCommitment(id);
  if (!/^[a-fA-F0-9]{64}$/.test(sha256Hex)) {
    throw new ProtocolError("Evidence hash must be a 64-character SHA-256 hex digest", "guard_failed");
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new ProtocolError("Evidence sizeBytes must be a non-negative integer", "guard_failed");
  }
  const ref = getChain().txRef("publish", `${c.id}:evidence:${c.version}`);
  c.evidence.push({
    id: `EV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    label,
    sha256: sha256Hex.toLowerCase(),
    sizeBytes,
    contentType,
    disclosedTo,
    publishedAt: Date.now(),
    txHash: ref.txHash,
  });
  c.version += 1;
  event("evidence.published", `Evidence hash published for ${c.id}: ${label}.`, "info", c.id, "originator");
  persist();
  return { ok: true, commitment: c, txHash: ref.txHash, message: "Evidence hash published on-chain." };
}

/** Attestation registry: settlement oracle authorizes repayment. */
export function authorizeRepayment(id: string, note: string): ActionResult {
  const c = findCommitment(id);
  const pending = c.attestations.find(
    (a) => a.subject === "repayment_authorized" && a.status === "pending"
  );
  const txHash = getChain().txHash(`${c.id}:attest:${c.version}`);
  if (pending) {
    pending.status = "attested";
    pending.issuedAt = Date.now();
    pending.txHash = txHash;
    pending.note = note || pending.note;
  } else {
    c.attestations.push({
      id: `AT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      subject: "repayment_authorized",
      claim: note || "Repayment authorized by the settlement oracle.",
      issuer: "settlement_oracle",
      status: "attested",
      issuedAt: Date.now(),
      txHash,
    });
  }
  c.version += 1;
  event("evidence.attested", `Repayment authorization attested for ${c.id}.`, "info", c.id, "settlement_oracle");
  persist();
  return { ok: true, commitment: c, txHash, message: "Repayment authorization attested." };
}

/* ------------------------------------------------------------------ */
/* Pools                                                               */
/* ------------------------------------------------------------------ */

export function depositToPool(
  poolId: string,
  providerId: string,
  providerLabel: string,
  amount: number
): ActionResult {
  const s = getState();
  const pool = s.pools.find((p) => p.id === poolId);
  if (!pool) throw new ProtocolError("Pool not found", "not_found");
  requirePositiveAmount(amount, "Deposit");
  pool.deposited += amount;
  const pos = pool.positions.find((x) => x.providerId === providerId);
  if (pos) pos.deposited += amount;
  else pool.positions.push({ providerId, providerLabel, deposited: amount, withdrawn: 0 });
  event("pool.deposit", `${pool.name} received a deposit from ${providerLabel}.`, "info");
  persist();
  return { ok: true, txHash: getChain().txHash(`${poolId}:deposit`), message: "Deposit accepted." };
}

export function withdrawFromPool(
  poolId: string,
  providerId: string,
  amount: number
): ActionResult {
  const s = getState();
  const pool = s.pools.find((p) => p.id === poolId);
  if (!pool) throw new ProtocolError("Pool not found", "not_found");
  requirePositiveAmount(amount, "Withdrawal");
  const pos = pool.positions.find((x) => x.providerId === providerId);
  if (!pos) throw new ProtocolError("No position for provider", "not_found");
  const idle = pos.deposited - pos.withdrawn;
  // Only unreserved capital can leave; reserved capital is locked to live commitments.
  const reservedByProvider = s.reservations
    .filter((r) => r.providerId === providerId && r.poolId === poolId && r.status === "active")
    .reduce((x, r) => x + r.amount, 0);
  const available = Math.max(0, idle - reservedByProvider);
  if (amount > available) {
    throw new ProtocolError(
      `Withdrawal exceeds unreserved capital (${available} base units available)`,
      "insufficient_funds"
    );
  }
  // deposited/withdrawn are gross lifetime totals (idle = deposited -
  // withdrawn); debiting deposited here as well would charge the
  // withdrawal twice. pool.deposited is the net current balance.
  pos.withdrawn += amount;
  pool.deposited -= amount;
  event("pool.withdrawal", `${pos.providerLabel} withdrew from ${pool.name}.`, "info");
  persist();
  return { ok: true, txHash: getChain().txHash(`${poolId}:withdraw`), message: "Withdrawal executed." };
}
