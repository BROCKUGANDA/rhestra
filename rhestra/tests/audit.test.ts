import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Commitment, Pool, ProtocolParams, Reservation } from "@/lib/protocol/types";
import { buildSeed } from "@/server/seed";
import { computeRefundSplit, computeWaterfall } from "@/server/waterfall";
import { ChainSim } from "@/server/chain";
import { idempotencyKeyOf } from "@/server/idempotency";
import { clientIp } from "@/server/rate-limit";
import { createSession, signSession, verifySessionToken, type SessionPayload } from "@/server/session";
import { acquireLock } from "@/server/lock";

// Type-only views of modules imported dynamically in beforeAll (see the
// comment there: the store must not load before RHESTRA_DATA_DIR is set).
import type * as StoreModule from "@/server/store";
import type * as EngineModule from "@/server/engine";
import type * as PoolsRouteModule from "@/app/api/pools/route";
import type * as GovernanceRouteModule from "@/app/api/governance/route";
import type * as BillingRouteModule from "@/app/api/billing/route";
import type * as ActionsRouteModule from "@/app/api/commitments/[id]/actions/route";
type Store = typeof StoreModule;
type Engine = typeof EngineModule;
type PoolsRoute = typeof PoolsRouteModule;
type GovernanceRoute = typeof GovernanceRouteModule;
type BillingRoute = typeof BillingRouteModule;
type ActionsRoute = typeof ActionsRouteModule;

/**
 * Backend audit regression tests. Each test pins a defect found in the
 * 2026-12-11 audit (see AUDIT-FIXES-BACKEND.md): every case here failed
 * against the pre-fix code.
 *
 * Engine/route tests run against an isolated state file (RHESTRA_DATA_DIR
 * is set before the store module is first imported), never the dev .data.
 */

const seedParams = buildSeed(1_700_000_000_000).params;

function params(over: Partial<ProtocolParams> = {}): ProtocolParams {
  return { ...structuredClone(seedParams), settlementFeeBps: 0, ...over };
}

function commitment(over: Partial<Commitment> = {}): Commitment {
  return {
    id: "CM-AUDIT1",
    orgId: "org_kilifi",
    orgName: "Audit Org",
    title: "Audit commitment",
    description: "",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 10_000_000,
    fundedAmount: 0,
    returnedAmount: 0,
    status: "draft",
    riskCategory: "low",
    createdAt: 0,
    maturityAt: 0,
    fundingWindow: { opensAt: 0, closesAt: 0 },
    beneficiary: { label: "B", address: "addr_test1beneficiary" },
    originator: { label: "Audit Org", address: "addr_test1originator" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 0, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 520 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 1,
    ...over,
  } as Commitment;
}

function reservation(id: string, amount: number, over: Partial<Reservation> = {}): Reservation {
  return {
    id,
    commitmentId: "CM-AUDIT1",
    providerId: "p_audit",
    providerLabel: "Audit Provider",
    amount,
    yieldBps: 0,
    status: "active",
    createdAt: 0,
    lockUntil: 0,
    ...over,
  };
}

/* ------------------------------------------------------------------ */
/* Waterfall: residue, bounds, precision                              */
/* ------------------------------------------------------------------ */

describe("waterfall audit defects", () => {
  it("conserves when every principal share floors to zero (residue not dropped)", () => {
    const wf = computeWaterfall({
      commitment: commitment(),
      reservations: [reservation("RS-SML001", 1), reservation("RS-SML002", 1), reservation("RS-SML003", 1)],
      params: params(),
      repaymentInput: 2,
    });
    expect(wf.conservation.difference).toBe(0);
    const principal = wf.lines.filter((l) => l.role === "provider_principal");
    expect(principal).toHaveLength(1);
    expect(principal[0].amount).toBe(2);
    expect(principal[0].note).toContain("RS-SML001");
  });

  it("rejects fee + penalty above 100% of the repayment input", () => {
    expect(() =>
      computeWaterfall({
        commitment: commitment(),
        reservations: [reservation("RS-BIG001", 1_000_000)],
        params: params({ settlementFeeBps: 6_000 }),
        repaymentInput: 10_000,
        penaltyBps: 6_000,
      }),
    ).toThrow(/10000|100%/);
    expect(() =>
      computeWaterfall({
        commitment: commitment(),
        reservations: [reservation("RS-BIG001", 1_000_000)],
        params: params(),
        repaymentInput: 10_000,
        penaltyBps: 15_000,
      }),
    ).toThrow();
  });

  it("rejects negative, fractional and NaN repayment inputs", () => {
    const base = { commitment: commitment(), reservations: [reservation("RS-BIG001", 100)], params: params() };
    expect(() => computeWaterfall({ ...base, repaymentInput: -5 })).toThrow();
    expect(() => computeWaterfall({ ...base, repaymentInput: 1.5 })).toThrow();
    expect(() => computeWaterfall({ ...base, repaymentInput: NaN })).toThrow();
    expect(() => computeRefundSplit(commitment(), [reservation("RS-BIG001", 100)], -1)).toThrow();
  });

  it("computes pro-rata shares with exact integer math at large magnitudes", () => {
    // Float `amount * pool / due` gives 255502994020030 for the second
    // reservation; the exact integer share is 255502994020029.
    const wf = computeWaterfall({
      commitment: commitment(),
      reservations: [
        reservation("RS-BIG001", 392_180_765_628_814),
        reservation("RS-BIG002", 323_174_179_553_985),
        reservation("RS-BIG003", 484_195_555_210_113),
      ],
      params: params(),
      repaymentInput: 948_370_147_490_129,
    });
    expect(wf.conservation.difference).toBe(0);
    const second = wf.lines.find((l) => l.role === "provider_principal" && l.note.includes("RS-BIG002"));
    expect(second?.amount).toBe(255_502_994_020_029);
  });
});

/* ------------------------------------------------------------------ */
/* Idempotency / rate-limit / session / lock / chain                  */
/* ------------------------------------------------------------------ */

describe("idempotency digest scoping", () => {
  const mk = (url: string, cookie: string) =>
    new Request(url, { headers: { "x-idempotency-key": "audit-key-123456", cookie } });

  it("binds the digest to the endpoint path (incl. commitment id)", () => {
    const body = { action: "fund", amount: 100 };
    const a = idempotencyKeyOf(mk("http://x/api/commitments/CM-AAAA1/actions", "rhestra_session=a"), body);
    const b = idempotencyKeyOf(mk("http://x/api/commitments/CM-BBBB2/actions", "rhestra_session=a"), body);
    const c = idempotencyKeyOf(mk("http://x/api/pools", "rhestra_session=a"), body);
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it("binds the digest to the caller session", () => {
    const url = "http://x/api/pools";
    const body = { action: "deposit", amount: 100 };
    const a = idempotencyKeyOf(mk(url, "rhestra_session=alice"), body);
    const b = idempotencyKeyOf(mk(url, "rhestra_session=mallory"), body);
    expect(a).not.toBe(b);
    // Same caller retrying still hits the same digest.
    expect(idempotencyKeyOf(mk(url, "rhestra_session=alice"), body)).toBe(a);
  });
});

describe("clientIp behind proxy chains", () => {
  it("takes the last X-Forwarded-For entry (appended by the nearest trusted proxy)", () => {
    const req = new Request("http://x/api/session", {
      headers: { "x-forwarded-for": "10.9.9.9, 203.0.113.7" },
    });
    expect(clientIp(req)).toBe("203.0.113.7");
    const single = new Request("http://x/api/session", { headers: { "x-forwarded-for": "198.51.100.3" } });
    expect(clientIp(single)).toBe("198.51.100.3");
  });
});

describe("session expiry boundary", () => {
  it("rejects a token at its exp instant, accepts one before it", () => {
    vi.useFakeTimers();
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const base: SessionPayload = {
        sid: "audit-sid",
        role: "member",
        orgId: "org_kilifi",
        providerId: "p_demo",
        label: "Audit",
        iat: nowSec - 3600,
        exp: nowSec,
      };
      expect(verifySessionToken(signSession(base))).toBeNull();
      expect(verifySessionToken(signSession({ ...base, exp: nowSec + 60 }))?.sid).toBe("audit-sid");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("protocol lock", () => {
  it("a second release() call does not unlock the next holder early", async () => {
    const releaseA = await acquireLock();
    let bResolved = false;
    let cResolved = false;
    let releaseB: (() => void) | undefined;
    let releaseC: (() => void) | undefined;
    try {
      void acquireLock().then((r) => { bResolved = true; releaseB = r; });
      void acquireLock().then((r) => { cResolved = true; releaseC = r; });
      releaseA();
      releaseA(); // erroneous double release must be a no-op
      await Promise.resolve();
      await Promise.resolve();
      expect(bResolved).toBe(true);
      expect(cResolved).toBe(false);
      releaseB?.();
      await Promise.resolve();
      expect(cResolved).toBe(true);
    } finally {
      // Always drain the queue so a failure here cannot poison the shared
      // lock singleton for later tests in this file.
      releaseB?.();
      releaseC?.();
      releaseA();
    }
  });
});

describe("chain simulator epoch math", () => {
  it("uses the Cardano epoch length of 432000 slots", () => {
    const snap = new ChainSim({ startedAt: Date.now() }).snapshot();
    expect(snap.epoch).toBe(Math.floor(snap.slot / 432_000));
  });
});

/* ------------------------------------------------------------------ */
/* Engine + route handlers against an isolated store                  */
/* ------------------------------------------------------------------ */

let store: Store;
let engine: Engine;
let poolsRoute: PoolsRoute;
let governanceRoute: GovernanceRoute;
let billingRoute: BillingRoute;
let actionsRoute: ActionsRoute;

const tmpDir = mkdtempSync(path.join(tmpdir(), "rhestra-audit-"));
let counter = 0;

function uniqId(prefix: string): string {
  counter += 1;
  return `${prefix}${String(counter).padStart(4, "0")}`;
}

function freshCommitment(over: Partial<Commitment> = {}): Commitment {
  const s = store.getState();
  const base = structuredClone(s.commitments.find((c) => c.id === "CM-SOLINSTALL")!) as Commitment;
  const now = Date.now();
  const c: Commitment = {
    ...base,
    id: uniqId("CM-AUD"),
    status: "published",
    fundedAmount: 0,
    returnedAmount: 0,
    maturityAt: now + 30 * 86_400_000,
    fundingWindow: { opensAt: now - 1000, closesAt: now + 7 * 86_400_000 },
    attestations: [],
    evidence: [...base.evidence],
    txs: [],
    version: 1,
    collateral: { requiredRatioBps: 11_000, postedAmount: 20_000_000, postedAsset: "ada" },
    ...over,
  };
  s.commitments.push(c);
  return c;
}

function freshPool(over: Partial<Pool> = {}) {
  const s = store.getState();
  const base = structuredClone(s.pools.find((p) => p.id === "pool_alpha")!);
  const pool: Pool = {
    ...base,
    id: uniqId("pool_audit"),
    deposited: 0,
    reserved: 0,
    deployed: 0,
    returned: 0,
    positions: [],
    policy: {
      ...base.policy,
      allowedCategories: ["renewable_energy"],
      maxPerCommitmentBps: 10_000,
      maxCategoryConcentrationBps: 10_000,
      minCollateralRatioBps: 0,
    },
    ...over,
  };
  s.pools.push(pool);
  return pool;
}

function addReservation(commitmentId: string, amount: number, over: Partial<Reservation> = {}): Reservation {
  const s = store.getState();
  const r: Reservation = {
    ...reservation(uniqId("RS-AUD"), amount),
    commitmentId,
    createdAt: Date.now(),
    lockUntil: Date.now() + 86_400_000,
    ...over,
  };
  s.reservations.push(r);
  return r;
}

function cookieFor(role: SessionPayload["role"], orgId?: string): string {
  const { token } = createSession({ role, orgId, label: `audit ${role}`, providerId: "p_demo" });
  return `rhestra_session=${token}`;
}

beforeAll(async () => {
  process.env.RHESTRA_DATA_DIR = tmpDir;
  // Dynamic import is required below: RHESTRA_DATA_DIR must be set before
  // the store module (and anything importing it) is first evaluated, which
  // a static import would already have done.
  store = await import("@/server/store");
  engine = await import("@/server/engine");
  poolsRoute = await import("@/app/api/pools/route");
  governanceRoute = await import("@/app/api/governance/route");
  billingRoute = await import("@/app/api/billing/route");
  actionsRoute = await import("@/app/api/commitments/[id]/actions/route");
  store.getState(); // seed the isolated store
});

afterAll(() => {
  delete process.env.RHESTRA_DATA_DIR;
});

describe("engine amount guards", () => {
  it("rejects NaN / fractional / negative pool amounts instead of poisoning balances", () => {
    const pool = freshPool();
    expect(() => engine.depositToPool(pool.id, "p_audit", "Audit", NaN)).toThrow();
    expect(() => engine.depositToPool(pool.id, "p_audit", "Audit", 10.5)).toThrow();
    expect(() => engine.withdrawFromPool(pool.id, "p_audit", -100)).toThrow();
    engine.depositToPool(pool.id, "p_audit", "Audit", 1_000);
    expect(() => engine.withdrawFromPool(pool.id, "p_audit", NaN)).toThrow();
    expect(() => engine.withdrawFromPool(pool.id, "p_audit", 0)).toThrow();
    const after = store.getState().pools.find((p) => p.id === pool.id)!;
    expect(after.deposited).toBe(1_000);
  });

  it("withdrawals debit idle position exactly once", () => {
    const pool = freshPool();
    engine.depositToPool(pool.id, "p_audit", "Audit", 1_000);
    engine.withdrawFromPool(pool.id, "p_audit", 400);
    const pos = store.getState().pools.find((p) => p.id === pool.id)!.positions.find((x) => x.providerId === "p_audit")!;
    expect(pos.deposited - pos.withdrawn).toBe(600);
    // The remaining 600 must actually be withdrawable.
    expect(() => engine.withdrawFromPool(pool.id, "p_audit", 600)).not.toThrow();
  });

  it("rejects NaN / fractional fund amounts and out-of-range yield bps", () => {
    expect(() => engine.fundCommitment(freshCommitment().id, "p_audit", "Audit", NaN)).toThrow();
    expect(() => engine.fundCommitment(freshCommitment().id, "p_audit", "Audit", 1.5)).toThrow();
    expect(() => engine.fundCommitment(freshCommitment().id, "p_audit", "Audit", 100, undefined, -1)).toThrow();
    expect(() => engine.fundCommitment(freshCommitment().id, "p_audit", "Audit", 100, undefined, 50_001)).toThrow();
  });

  it("tracks pool deployed/reserved/returned across fund then unfunded expire", () => {
    const pool = freshPool({ deposited: 100_000_000 });
    const c = freshCommitment({ category: "renewable_energy", targetAmount: 10_000 });
    engine.fundCommitment(c.id, "p_audit", "Audit", 4_000, pool.id);
    let p = store.getState().pools.find((x) => x.id === pool.id)!;
    expect(p.reserved).toBe(4_000);
    expect(p.deployed).toBe(4_000);
    c.fundingWindow.closesAt = Date.now() - 1000;
    engine.expireCommitment(c.id);
    p = store.getState().pools.find((x) => x.id === pool.id)!;
    expect(p.reserved).toBe(0);
    expect(p.deployed).toBe(0);
    expect(p.returned).toBe(4_000);
  });
});

describe("engine evidence + settlement guards", () => {
  it("publishEvidence rejects non-hex / wrong-length hashes and normalizes case", () => {
    const c = freshCommitment();
    expect(() => engine.publishEvidence(c.id, "doc", "", "application/pdf", 1, "public", "not-hex")).toThrow();
    expect(() => engine.publishEvidence(c.id, "doc", "", "application/pdf", 1, "public", "abcd")).toThrow();
    engine.publishEvidence(c.id, "doc", "", "application/pdf", 1, "public", "A".repeat(64));
    const stored = store.getState().commitments.find((x) => x.id === c.id)!.evidence.at(-1)!;
    expect(stored.sha256).toBe("a".repeat(64));
  });

  it("prepareSettlement is blocked once maturity has passed on the funded path", () => {
    const now = Date.now();
    const c = freshCommitment({
      status: "funded",
      maturityAt: now - 1000,
      fundedAmount: 5_000,
      attestations: [{
        id: "AT-AUDIT1", subject: "repayment_authorized", claim: "ok", issuer: "settlement_oracle",
        status: "attested", issuedAt: now, txHash: "x",
      }],
    });
    expect(() => engine.prepareSettlement(c.id, 5_000)).toThrow(/Validity interval/);
  });

  it("late settlement carries the arbitrator penalty into the executed waterfall", () => {
    const now = Date.now();
    const c = freshCommitment({ status: "funded", maturityAt: now - 1000, fundedAmount: 1_000_000 });
    addReservation(c.id, 600_000, { yieldBps: 500 });
    addReservation(c.id, 400_000, { yieldBps: 500 });
    engine.expireCommitment(c.id); // funded -> expired (MaturityDefault)
    engine.authorizeLateSettlement(c.id, 200);
    const res = engine.executeSettlement(c.id);
    const penalty = res.waterfall!.lines.find((l) => l.role === "penalty_fee");
    // derived = 1_000_000 principal + 50_000 yield; 200 bps penalty = 21_000
    expect(penalty?.amount).toBe(21_000);
    expect(res.waterfall!.conservation.difference).toBe(0);
    expect(res.commitment!.status).toBe("settled");
  });
});

describe("route handlers (direct invocation, isolated store)", () => {
  it("concurrent duplicate pool deposits with one idempotency key credit once", async () => {
    const pool = freshPool();
    const cookie = cookieFor("member", "org_kilifi");
    const url = "http://localhost:3000/api/pools";
    const mkReq = () =>
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, "x-idempotency-key": "audit-concurrent-deposit-1" },
        body: JSON.stringify({ action: "deposit", poolId: pool.id, amount: 1_000_000 }),
      });
    const results = await Promise.all([mkReq(), mkReq(), mkReq(), mkReq(), mkReq(), mkReq()].map((r) => poolsRoute.POST(r)));
    const bodies = await Promise.all(results.map((r) => r.clone().text()));
    // Exactly one execution; concurrent duplicates are told the key is in
    // flight (409) rather than executing a second deposit.
    const winnerIdx = results.findIndex((r) => r.status === 200);
    expect(winnerIdx).toBeGreaterThanOrEqual(0);
    for (const res of results) expect([200, 409]).toContain(res.status);
    const after = store.getState().pools.find((p) => p.id === pool.id)!;
    expect(after.deposited).toBe(1_000_000);
    // A sequential retry after completion replays the winner's response.
    const retry = await poolsRoute.POST(mkReq());
    expect(retry.status).toBe(200);
    expect(await retry.clone().text()).toBe(bodies[winnerIdx]);
  });

  it("an idempotent replay requires the original caller's session", async () => {
    const c = freshCommitment({ targetAmount: 10_000_000 });
    const cookie = cookieFor("member", "org_kilifi");
    const url = `http://localhost:3000/api/commitments/${c.id}/actions`;
    const mkReq = (headers: Record<string, string>) =>
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-idempotency-key": "audit-replay-auth-0001", ...headers },
        body: JSON.stringify({ action: "fund", amount: 2_000 }),
      });
    const first = await actionsRoute.POST(mkReq({ cookie }), { params: Promise.resolve({ id: c.id }) });
    expect(first.status).toBe(200);
    const replay = await actionsRoute.POST(mkReq({ cookie }), { params: Promise.resolve({ id: c.id }) });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replay")).toBe("true");
    // No session at all: must NOT receive the cached success.
    const anon = await actionsRoute.POST(mkReq({}), { params: Promise.resolve({ id: c.id }) });
    expect(anon.status).toBe(403);
  });

  it("governance rejects bps parameters above 100%", async () => {
    const cookie = cookieFor("governance");
    const mkReq = (param: string, value: number) =>
      new NextRequest("http://localhost:3000/api/governance", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ param, value, proposal: "audit bounds check" }),
      });
    expect((await governanceRoute.POST(mkReq("settlementFeeBps", 200_000))).status).toBe(400);
    expect((await governanceRoute.POST(mkReq("originationFeeBps", 200_000))).status).toBe(400);
    expect((await governanceRoute.POST(mkReq("settlementFeeBps", 27))).status).toBe(200);
  });

  it("billing GET does not leak other orgs' invoices to anonymous callers", async () => {
    const s = store.getState();
    s.invoices.push({
      id: "INV-AUDIT1", reference: "rhestra-sbx-audit1", orgId: "org_amani", orgName: "Amani",
      planId: "business", amountMinor: 100, currency: "USD", status: "pending",
      provider: "sandbox", providerMode: "sandbox", createdAt: Date.now(),
    });
    const res = await billingRoute.GET(new NextRequest("http://localhost:3000/api/billing"));
    const data = await res.json();
    expect(data.invoices).toEqual([]);
    expect(data.subscription).toBeNull();
  });

  it("billing sandbox_pay cannot settle another org's invoice", async () => {
    const s = store.getState();
    const invoice = {
      id: "INV-AUDIT2", reference: "rhestra-sbx-audit2", orgId: "org_amani", orgName: "Amani",
      planId: "business" as const, amountMinor: 100, currency: "USD", status: "pending" as const,
      provider: "sandbox", providerMode: "sandbox" as const, createdAt: Date.now(),
    };
    s.invoices.push(invoice);
    const cookie = cookieFor("member", "org_kilifi");
    const req = new NextRequest("http://localhost:3000/api/billing", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action: "sandbox_pay", reference: invoice.reference }),
    });
    const res = await billingRoute.POST(req);
    expect(res.status).toBe(404);
    expect(s.invoices.find((i) => i.id === invoice.id)?.status).toBe("pending");
  });

  it("late settlement via the actions route carries penaltyBps into the executed waterfall", async () => {
    const now = Date.now();
    const c = freshCommitment({ status: "funded", maturityAt: now - 1000, fundedAmount: 1_000_000 });
    addReservation(c.id, 600_000, { yieldBps: 500 });
    addReservation(c.id, 400_000, { yieldBps: 500 });
    engine.expireCommitment(c.id); // funded -> expired (MaturityDefault)
    const url = `http://localhost:3000/api/commitments/${c.id}/actions`;
    const lateReq = new NextRequest(url, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookieFor("arbitrator") },
      body: JSON.stringify({ action: "late_settlement", penaltyBps: 200 }),
    });
    const late = await actionsRoute.POST(lateReq, { params: Promise.resolve({ id: c.id }) });
    expect(late.status).toBe(200);
    expect(store.getState().commitments.find((x) => x.id === c.id)!.latePenaltyBps).toBe(200);

    const execReq = new NextRequest(url, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookieFor("oracle") },
      body: JSON.stringify({ action: "settle_execute" }),
    });
    const exec = await actionsRoute.POST(execReq, { params: Promise.resolve({ id: c.id }) });
    expect(exec.status).toBe(200);
    const data = await exec.json();
    const penalty = data.waterfall.lines.find((l: { role: string }) => l.role === "penalty_fee");
    // derived repayment = 1_000_000 principal + 50_000 yield; 200 bps = 21_000
    expect(penalty?.amount).toBe(21_000);
    expect(data.waterfall.conservation.difference).toBe(0);
    expect(data.commitment.status).toBe("settled");
  });

  it("actions route rejects out-of-range penaltyBps before the engine", async () => {
    const c = freshCommitment();
    const url = `http://localhost:3000/api/commitments/${c.id}/actions`;
    for (const penaltyBps of [10_001, -1, 12.5]) {
      const req = new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookieFor("arbitrator") },
        body: JSON.stringify({ action: "late_settlement", penaltyBps }),
      });
      const res = await actionsRoute.POST(req, { params: Promise.resolve({ id: c.id }) });
      expect(res.status).toBe(400);
    }
  });
});
