import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Commitment } from "@/lib/protocol/types";

/**
 * POST /api/chain/publish guards + success recording.
 * The Mesh builder/provider seam is mocked at @/server/chain/publish
 * (publishCommitmentOnChain), so no network or wallet is touched; the
 * operator-wallet *configuration* check stays real (env-driven), which
 * is what the disabled-404 test exercises: with no wallet env/file the
 * route must answer 404 before constructing anything — if it fell
 * through to the (mocked) publisher the mock would record a call.
 */

const publishMock = vi.fn();

vi.mock("@/server/chain/publish", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/chain/publish")>();
  return {
    ...actual,
    publishCommitmentOnChain: (...args: unknown[]) => publishMock(...args),
  };
});

import { POST } from "@/app/api/chain/publish/route";
import { PublishError } from "@/server/chain/publish";
import { createSession, SESSION_COOKIE } from "@/server/session";
import { getState, persist } from "@/server/store";

const FAKE_TX = "cd".repeat(32);
const SCRIPT =
  "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava";
const IDS = ["CM-ONCH01", "CM-ONCH02", "CM-ONCH03"];

function draftCommitment(id: string): Commitment {
  const now = Date.now();
  return {
    id,
    orgId: "org_kilifi",
    orgName: "Kilifi Solar Collective",
    title: "On-chain publish route test commitment",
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
  } as Commitment;
}

function memberCookie(): string {
  const { token } = createSession({ role: "member", orgId: "org_kilifi", label: "Route Test" });
  return `${SESSION_COOKIE}=${token}`;
}

function postReq(commitmentId: string, cookie?: string) {
  return new NextRequest("http://localhost:3000/api/chain/publish", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ commitmentId }),
  });
}

function disableWalletEnv() {
  vi.stubEnv("RHSTRA_OPERATOR_MNEMONIC", "");
  vi.stubEnv("RHESTRA_OPERATOR_MNEMONIC", "");
  vi.stubEnv("RHESTRA_OPERATOR_WALLET_FILE", "");
  vi.stubEnv("RHSTRA_OPERATOR_WALLET_FILE", "");
}

function enableWalletEnv() {
  // Presence is all isOperatorWalletConfigured checks; the publish
  // service itself is mocked, so no real wallet is ever constructed.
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
  for (const id of IDS) {
    if (!s.commitments.some((c) => c.id === id)) s.commitments.push(draftCommitment(id));
  }
});

afterAll(() => {
  const s = getState();
  s.commitments = s.commitments.filter((c) => !IDS.includes(c.id));
  persist();
});

afterEach(() => {
  vi.unstubAllEnvs();
  publishMock.mockReset();
});

describe("POST /api/chain/publish", () => {
  it("answers 404 when the operator wallet is not configured, without invoking the publisher", async () => {
    disableWalletEnv();
    const res = await POST(postReq("CM-ONCH01", memberCookie()));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("not_found");
    expect(publishMock).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests with 403 when enabled", async () => {
    enableWalletEnv();
    const res = await POST(postReq("CM-ONCH02"));
    expect(res.status).toBe(403);
    expect(publishMock).not.toHaveBeenCalled();
  });

  it("publishes via the mocked seam and records txHash + block on the commitment", async () => {
    enableWalletEnv();
    publishMock.mockResolvedValue({
      result: { txHash: FAKE_TX, scriptAddress: SCRIPT, feeLovelace: 200_000 },
      block: { blockHeight: 5_516_500, slot: 141_200_000 },
    });
    const res = await POST(postReq("CM-ONCH01", memberCookie()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.txHash).toBe(FAKE_TX);
    expect(body.blockHeight).toBe(5_516_500);
    expect(body.explorerUrl).toBe(`https://preprod.cexplorer.io/tx/${FAKE_TX}`);
    expect(publishMock).toHaveBeenCalledTimes(1);

    const stored = getState().commitments.find((c) => c.id === "CM-ONCH01");
    expect(stored?.onchainTxHash).toBe(FAKE_TX);
    expect(stored?.onchainBlockHeight).toBe(5_516_500);
    expect(stored?.onchainScriptAddress).toBe(SCRIPT);
    // Engine state machine untouched: still a draft in-engine.
    expect(stored?.status).toBe("draft");
    expect(stored?.txs.some((t) => t.txHash === FAKE_TX && t.purpose === "publish")).toBe(true);
    // No secret material in the response.
    expect(JSON.stringify(body)).not.toContain("test test test test");
  });

  it("answers 409 on a second publish attempt for the same commitment", async () => {
    enableWalletEnv();
    const res = await POST(postReq("CM-ONCH01", memberCookie()));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("already_published_onchain");
    expect(body.txHash).toBe(FAKE_TX);
    expect(publishMock).not.toHaveBeenCalled();
  });
  it("answers 503 when the mocked publisher reports provider auth failure", async () => {
    enableWalletEnv();
    const { PublishError } = await import("@/server/chain/publish");
    publishMock.mockRejectedValue(new PublishError("Chain provider authentication failed.", "provider"));
    const res = await POST(postReq("CM-ONCH03", memberCookie()));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("chain_provider_unavailable");
  });
});
