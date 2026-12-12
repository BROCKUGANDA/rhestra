import { describe, expect, it } from "vitest";

import { buildSettlementReceipt } from "@/lib/client/settlement-receipt";
import { buildRouteOpenGraph } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";
import type { Commitment } from "@/lib/protocol/types";

function commitment(overrides: Partial<Commitment> = {}): Commitment {
  return {
    id: "CMT-TEST-1",
    orgId: "org-1",
    orgName: "Test Org",
    title: "Widget procurement",
    description: "test fixture",
    category: "procurement",
    asset: "ada",
    targetAmount: 10_000,
    fundedAmount: 10_000,
    returnedAmount: 9_500,
    status: "settled",
    riskCategory: "low",
    createdAt: 1_700_000_000_000,
    publishedAt: 1_700_000_100_000,
    fundedAt: 1_700_000_200_000,
    settledAt: 1_700_086_400_000,
    maturityAt: 1_700_086_400_000,
    fundingWindow: { opensAt: 1_700_000_000_000, closesAt: 1_700_060_000_000 },
    beneficiary: { label: "Beneficiary", address: "addr_test" },
    originator: { label: "Originator", address: "addr_test" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 11_000, postedAsset: "ada" },
    fees: { originationBps: 50, settlementBps: 25, providerYieldBps: 500 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [
      { purpose: "settle_execute", txHash: "deadbeefcafe", feeLovelace: 200_000, blockHeight: 42, slot: 100, at: 1_700_086_400_000, status: "confirmed" },
      { purpose: "publish", txHash: "abc123", feeLovelace: 100_000, blockHeight: 40, slot: 90, at: 1_700_000_100_000, status: "confirmed" },
    ],
    version: 3,
    settlementNonce: "nonce-9",
    ...overrides,
  };
}

describe("buildSettlementReceipt", () => {
  it("summarizes the commitment, sorts tx hashes by time, and keeps explicit fields", () => {
    const receipt = buildSettlementReceipt(commitment(), null, 1_700_100_000_000);
    expect(receipt.header).toBe("RHESTRA");
    expect(receipt.title).toBe("Settlement receipt");
    const byKey = Object.fromEntries(receipt.summary.map((r) => [r.key, r.value]));
    expect(byKey["Commitment"]).toBe("CMT-TEST-1");
    expect(byKey["Originator"]).toBe("Test Org");
    expect(byKey["Settlement nonce"]).toBe("nonce-9");
    expect(byKey["Settled"]).toBeTruthy();
    // publish (earlier) before settle_execute, despite fixture order
    expect(receipt.txHashes.map((t) => t.purpose)).toEqual(["publish", "settle_execute"]);
    expect(receipt.txHashes[0].txHash).toBe("abc123");
    expect(receipt.waterfall).toBeNull();
    expect(receipt.footer).toContain("not a guarantee of repayment");
  });

  it("formats waterfall lines in rank order with conservation, and never invents hashes", () => {
    const receipt = buildSettlementReceipt(
      commitment({ txs: [] }),
      {
        asset: "ada",
        inputAmount: 10_500,
        lines: [
          { rank: 2, toLabel: "Providers", role: "provider_return", amount: 10_000, note: "principal" },
          { rank: 1, toLabel: "Protocol", role: "settlement_fee", amount: 500, note: "fee line" },
        ],
        conservation: { input: 10_500, allocated: 10_500, difference: 0 },
        shortfall: false,
      },
      1_700_100_000_000,
    );
    expect(receipt.txHashes).toEqual([]);
    expect(receipt.waterfall?.lines.map((l) => l.rank)).toEqual([1, 2]);
    expect(receipt.waterfall?.lines[0].toLabel).toBe("Protocol");
    expect(receipt.waterfall?.conservationLabel).toContain("allocated of");
    expect(receipt.waterfall?.shortfall).toBe(false);
  });
});

describe("buildRouteOpenGraph", () => {
  it("wires canonical og:url plus a 1200x630 card and twitter image", () => {
    const og = buildRouteOpenGraph({
      path: "/exchange",
      title: "Exchange - fund verified commitments",
      description: "desc",
      image: "/og-exchange.png",
      imageAlt: "alt text",
    });
    expect(og.openGraph.url).toBe(`${SITE_URL}/exchange`);
    expect(og.openGraph.images).toEqual([
      { url: "/og-exchange.png", width: 1200, height: 630, alt: "alt text" },
    ]);
    expect(og.twitter).toMatchObject({ card: "summary_large_image", images: ["/og-exchange.png"] });
  });
});
