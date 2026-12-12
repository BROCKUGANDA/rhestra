import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Commitment, Reservation } from "@/lib/protocol/types";

/**
 * POST /api/chain/fund + /api/chain/settle guards + success recording.
 * The lifecycle service seam is mocked at @/server/chain/lifecycle, so
 * no network/wallet is touched; the operator-wallet configuration check
 * stays real (env-driven) for the disabled-404 tests.
 */

const fundMock = vi.fn();
const settleMock = vi.fn();

vi.mock("@/server/chain/lifecycle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/chain/lifecycle")>();
  return {
    ...actual,
    fundCommitmentOnChain: (...args: unknown[]) => fundMock(...args),
    settleCommitmentOnChain: (...args: unknown[]) => settleMock(...args),
  };
});

import { POST as fundPOST } from "@/app/api/chain/fund/route";
import { POST as settlePOST } from "@/app/api/chain/settle/route";
import { createSession, SESSION_COOKIE } from "@/server/session";
import { getState, persist } from "@/server/store";

const PUB_TX = "cd".repeat(32);
const FUND_TX = "ef".repeat(32);
const PREP_TX = "12".repeat(32);
const SETTLE_TX = "34".repeat(32);
const SCRIPT =
  "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava";
const IDS = ["CM-LIFE01", "CM-LIFE02", "CM-LIFE03"];
const RS_IDS = ["RS-LIFE02"];

function baseCommitment(id: string, overrides: Partial<Commitment> = {}): Commitment {
  const now = Date.now();
  return {
    id,
    orgId: "org_kilifi",
    orgName: "Kilifi Solar Collective",
    title: "On-chain lifecycle route test commitment",
    description: "",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 10_000_000,
    fundedAmount: 0,
    returnedAmount: 0,
    status: "draft",
    riskCategory: "low",
    createdAt: now,
    maturityAt: now + 30 * 86_400_000,
    fundingWindow: { opensAt: now + 3_600_000, closesAt: now + 14 * 86_400_000 },
    beneficiary: { label: "Beneficiary", address: "addr_test1qzben00" },
    originator: { label: "Kilifi Solar Collective", address: "addr_test1qzkilifi00" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 11_000_000, postedAsset: "ada" },
    fees: { originationBps: 0, settlementBps: 0, providerYieldBps: 0 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 1,
    onchainTxHash: PUB_TX,
    onchainBlockHeight: 5_516_500,
    onchainScriptAddress: SCRIPT,
    ...overrides,
  } as Commitment;
}

function memberCookie(): string {
  const { token } = createSession({ role: "member", orgId: "org_kilifi", label: "Route Test" });
  return `${SESSION_COOKIE}=${token}`;
}

function oracleCookie(): string {
  const { token } = createSession({ role: "oracle", orgId: "org_kilifi", label: "Oracle Test" });
  return `${SESSION_COOKIE}=${token}`;
}

function req(path: string, body: unknown, cookie?: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function disableWalletEnv() {
  vi.stubEnv("RHSTRA_OPERATOR_MNEMONIC", "");
  vi.stubEnv("RHESTRA_OPERATOR_MNEMONIC", "");
  vi.stubEnv("RHESTRA_OPERATOR_WALLET_FILE", "");
  vi.stubEnv("RHSTRA_OPERATOR_WALLET_FILE", "");
}

function enableWalletEnv() {
  vi.stubEnv("RHSTRA_OPERATOR_MNEMONIC", "test test test test");
  vi.stubEnv("RHESTRA_OPERATOR_WALLET_FILE", "");
}

beforeAll(() => {
  const s0 = getState();
  if (!s0.subscriptions.some((x) => x.orgId === "org_kilifi")) {
    s0.subscriptions.push({
      id: "SUB-TEST",
      orgId: "org_kilifi",
      planId: "professional",
      status: "active",
      startedAt: Date.now(),
      renewsAt: Date.now() + 30 * 86_400_000,
    } as never);
  }

  const s = getState();
  const life1 = baseCommitment("CM-LIFE01");
  const life2 = baseCommitment("CM-LIFE02", {
    onchainFundTxHash: FUND_TX,
    onchainFundBlockHeight: 5_516_600,
    onchainFundedAt: Date.now(),
  });
  const life3 = baseCommitment("CM-LIFE03", {
    onchainFundTxHash: FUND_TX,
    onchainFundBlockHeight: 5_516_700,
    onchainFundedAt: Date.now(),
  });
  for (const c of [life1, life2, life3]) {
    if (!s.commitments.some((x) => x.id === c.id)) s.commitments.push(c);
    else Object.assign(s.commitments.find((x) => x.id === c.id)!, c);
  }
  const reservation: Reservation = {
    id: "RS-LIFE02",
    commitmentId: "CM-LIFE02",
    providerId: "p_demo",
    providerLabel: "Demo Provider",
    amount: 6_000_000,
    yieldBps: 500,
    status: "active",
    createdAt: Date.now(),
    lockUntil: Date.now() + 14 * 86_400_000,
  } as Reservation;
  if (!s.reservations.some((r) => r.id === reservation.id)) s.reservations.push(reservation);
});

afterAll(() => {
  const s = getState();
  s.commitments = s.commitments.filter((c) => !IDS.includes(c.id));
  s.reservations = s.reservations.filter((r) => !RS_IDS.includes(r.id));
  persist();
});

afterEach(() => {
  vi.unstubAllEnvs();
  fundMock.mockReset();
  settleMock.mockReset();
});

describe("POST /api/chain/fund", () => {
  it("answers 404 when unconfigured, without invoking the funder (fund + settle)", async () => {
    disableWalletEnv();
    const res = await fundPOST(req("/api/chain/fund", { commitmentId: "CM-LIFE01" }, memberCookie()));
    expect(res.status).toBe(404);
    expect(fundMock).not.toHaveBeenCalled();

    const res2 = await settlePOST(req("/api/chain/settle", { commitmentId: "CM-LIFE02" }, oracleCookie()));
    expect(res2.status).toBe(404);
    expect(settleMock).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests with 403 when enabled", async () => {
    enableWalletEnv();
    const res = await fundPOST(req("/api/chain/fund", { commitmentId: "CM-LIFE01" }));
    expect(res.status).toBe(403);
    expect(fundMock).not.toHaveBeenCalled();
  });

  it("funds via the mocked seam and records fund tx + activate step", async () => {
    enableWalletEnv();
    fundMock.mockResolvedValue({
      steps: [
        { action: "activate", txHash: PREP_TX, feeLovelace: 200_000, blockHeight: 5_516_800, slot: 1, scriptAddress: SCRIPT },
        { action: "completeFunding", txHash: FUND_TX, feeLovelace: 210_000, blockHeight: 5_516_900, slot: 2, scriptAddress: SCRIPT },
      ],
      fundStep: { action: "completeFunding", txHash: FUND_TX, feeLovelace: 210_000, blockHeight: 5_516_900, slot: 2, scriptAddress: SCRIPT },
      activateStep: { action: "activate", txHash: PREP_TX, feeLovelace: 200_000, blockHeight: 5_516_800, slot: 1, scriptAddress: SCRIPT },
      scriptAddress: SCRIPT,
      completing: true,
      amountLovelace: 10_000_000,
      yieldBps: 0,
    });
    const res = await fundPOST(req("/api/chain/fund", { commitmentId: "CM-LIFE01" }, memberCookie()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.txHash).toBe(FUND_TX);
    expect(body.activateTxHash).toBe(PREP_TX);
    expect(body.explorerUrl).toContain(FUND_TX);
    expect(fundMock).toHaveBeenCalledTimes(1);

    const stored = getState().commitments.find((c) => c.id === "CM-LIFE01");
    expect(stored?.onchainFundTxHash).toBe(FUND_TX);
    expect(stored?.onchainFundBlockHeight).toBe(5_516_900);
    expect(stored?.status).toBe("draft"); // engine state machine untouched
    expect(stored?.txs.some((t) => t.txHash === FUND_TX && t.purpose === "fund")).toBe(true);
    expect(stored?.txs.some((t) => t.txHash === PREP_TX && t.purpose === "onchain_publish")).toBe(true);
    expect(JSON.stringify(body)).not.toContain("test test test test");
  });

  it("answers 409 on a second fund attempt", async () => {
    enableWalletEnv();
    const res = await fundPOST(req("/api/chain/fund", { commitmentId: "CM-LIFE01" }, memberCookie()));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("already_funded_onchain");
    expect(body.txHash).toBe(FUND_TX);
    expect(fundMock).not.toHaveBeenCalled();
  });

  it("rejects non-integer amountLovelace with 400", async () => {
    enableWalletEnv();
    const res = await fundPOST(
      req("/api/chain/fund", { commitmentId: "CM-LIFE03", amountLovelace: 1.5 }, memberCookie()),
    );
    expect(res.status).toBe(400);
    expect(fundMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/chain/settle", () => {
  it("rejects member role with 403 (settle_execute is oracle-only)", async () => {
    enableWalletEnv();
    const res = await settlePOST(
      req("/api/chain/settle", { commitmentId: "CM-LIFE02", repaymentLovelace: 6_300_000 }, memberCookie()),
    );
    expect(res.status).toBe(403);
    expect(settleMock).not.toHaveBeenCalled();
  });

  it("rejects below-minimum repayment with 422 before calling the settler", async () => {
    enableWalletEnv();
    // Engine reservation: 6,000,000 principal + 5% yield = 6,300,000 minimum.
    const res = await settlePOST(
      req("/api/chain/settle", { commitmentId: "CM-LIFE02", repaymentLovelace: 6_000_000 }, oracleCookie()),
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("repayment_below_minimum");
    expect(body.requiredMinimumLovelace).toBe(6_300_000);
    expect(settleMock).not.toHaveBeenCalled();
  });

  it("rejects non-integer repaymentLovelace with 400", async () => {
    enableWalletEnv();
    const res = await settlePOST(
      req("/api/chain/settle", { commitmentId: "CM-LIFE02", repaymentLovelace: 6_300_000.5 }, oracleCookie()),
    );
    expect(res.status).toBe(400);
    expect(settleMock).not.toHaveBeenCalled();
  });

  it("settles via the mocked seam and records settle tx + waterfall summary", async () => {
    enableWalletEnv();
    const summary = {
      repaymentLovelace: 6_300_000,
      feeLovelace: 0,
      penaltyLovelace: 0,
      principalLovelace: 6_000_000,
      yieldLovelace: 300_000,
      residualLovelace: 0,
      collateralLovelace: 11_000_000,
    };
    settleMock.mockResolvedValue({
      steps: [
        { action: "prepareSettle", txHash: PREP_TX, feeLovelace: 200_000, blockHeight: 5_517_000, slot: 3, scriptAddress: SCRIPT },
        { action: "executeSettle", txHash: SETTLE_TX, feeLovelace: 220_000, blockHeight: 5_517_100, slot: 4, scriptAddress: SCRIPT },
      ],
      prepareStep: { action: "prepareSettle", txHash: PREP_TX, feeLovelace: 200_000, blockHeight: 5_517_000, slot: 3, scriptAddress: SCRIPT },
      executeStep: { action: "executeSettle", txHash: SETTLE_TX, feeLovelace: 220_000, blockHeight: 5_517_100, slot: 4, scriptAddress: SCRIPT },
      scriptAddress: SCRIPT,
      repaymentLovelace: 6_300_000,
      summary,
    });
    const res = await settlePOST(
      req("/api/chain/settle", { commitmentId: "CM-LIFE02", repaymentLovelace: 6_300_000 }, oracleCookie()),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.txHash).toBe(SETTLE_TX);
    expect(body.prepareTxHash).toBe(PREP_TX);
    expect(body.waterfall).toEqual(summary);
    expect(settleMock).toHaveBeenCalledTimes(1);

    const stored = getState().commitments.find((c) => c.id === "CM-LIFE02");
    expect(stored?.onchainSettleTxHash).toBe(SETTLE_TX);
    expect(stored?.onchainSettleBlockHeight).toBe(5_517_100);
    expect(stored?.onchainPrepareTxHash).toBe(PREP_TX);
    expect(stored?.onchainWaterfallSummary).toEqual(summary);
    expect(stored?.status).toBe("draft"); // engine untouched
    expect(stored?.txs.some((t) => t.txHash === SETTLE_TX && t.purpose === "settle_execute")).toBe(true);
    expect(stored?.txs.some((t) => t.txHash === PREP_TX && t.purpose === "settle_prepare")).toBe(true);
  });

  it("answers 409 on a second settle attempt", async () => {
    enableWalletEnv();
    const res = await settlePOST(
      req("/api/chain/settle", { commitmentId: "CM-LIFE02", repaymentLovelace: 6_300_000 }, oracleCookie()),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("already_settled_onchain");
    expect(body.txHash).toBe(SETTLE_TX);
    expect(settleMock).not.toHaveBeenCalled();
  });
});
