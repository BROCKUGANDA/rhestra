import { describe, expect, it } from "vitest";
import {
  EntitlementError,
  assertCanPublish,
  assertPaidPlan,
  assertSeatAvailable,
  getEntitlements,
} from "@/server/entitlements";

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0); // 2026-12-15 UTC

function fakeState(planId: string | null, publishesThisMonth = 0) {
  const commitments = Array.from({ length: publishesThisMonth }, (_, i) => ({
    orgId: "org_1",
    onchainTxHash: `hash${i}`,
    publishedAt: Date.UTC(2026, 11, 2, i),
  }));
  return {
    subscriptions: planId
      ? [{ orgId: "org_1", planId, status: "active", renewsAt: NOW + 86_400_000 }]
      : [],
    commitments,
  };
}

describe("plan entitlements", () => {
  it("no subscription falls back to read-only Community", () => {
    const ent = getEntitlements("org_1", fakeState(null), NOW);
    expect(ent.planId).toBe("community");
    expect(ent.canPublish).toBe(false);
    expect(ent.seats).toBe(1);
    expect(ent.developerApi).toBe(false);
    expect(() => assertCanPublish("org_1", fakeState(null), NOW)).toThrow(EntitlementError);
    expect(() => assertPaidPlan("org_1", fakeState(null), NOW)).toThrow(EntitlementError);
  });

  it("expired subscription is treated as Community", () => {
    const s = fakeState("professional");
    s.subscriptions[0].renewsAt = NOW - 1;
    expect(getEntitlements("org_1", s, NOW).planId).toBe("community");
  });

  it("Professional: 5 seats, 50 publishes/mo, developer API", () => {
    const ent = getEntitlements("org_1", fakeState("professional", 3), NOW);
    expect(ent.seats).toBe(5);
    expect(ent.monthlyPublishes).toBe(50);
    expect(ent.publishesUsedThisMonth).toBe(3);
    expect(ent.canPublish).toBe(true);
    expect(ent.developerApi).toBe(true);
    expect(() => assertCanPublish("org_1", fakeState("professional", 3), NOW)).not.toThrow();
  });

  it("Professional at quota is denied publishes but not fund", () => {
    expect(() => assertCanPublish("org_1", fakeState("professional", 50), NOW)).toThrow(EntitlementError);
    expect(() => assertPaidPlan("org_1", fakeState("professional", 50), NOW)).not.toThrow();
  });

  it("Business/Institutional limits scale up; institutional unlimited", () => {
    expect(getEntitlements("org_1", fakeState("business"), NOW).seats).toBe(25);
    expect(getEntitlements("org_1", fakeState("business"), NOW).monthlyPublishes).toBe(500);
    const inst = getEntitlements("org_1", fakeState("institutional", 9999), NOW);
    expect(inst.seats).toBeNull();
    expect(inst.monthlyPublishes).toBeNull();
    expect(inst.canPublish).toBe(true);
  });

  it("seat assertion respects the plan cap", () => {
    expect(() => assertSeatAvailable("org_1", fakeState("community"), NOW, 1)).toThrow(EntitlementError);
    expect(() => assertSeatAvailable("org_1", fakeState("professional"), NOW, 4)).not.toThrow();
    expect(() => assertSeatAvailable("org_1", fakeState("professional"), NOW, 5)).toThrow(EntitlementError);
  });

  it("publishes from other months/orgs do not consume quota", () => {
    const s = fakeState("professional", 0);
    s.commitments.push({ orgId: "org_1", onchainTxHash: "old", publishedAt: Date.UTC(2026, 10, 30) });
    s.commitments.push({ orgId: "org_2", onchainTxHash: "x", publishedAt: Date.UTC(2026, 11, 3) });
    s.commitments.push({ orgId: "org_1", onchainTxHash: null as unknown as string, publishedAt: Date.UTC(2026, 11, 3) });
    expect(getEntitlements("org_1", s, NOW).publishesUsedThisMonth).toBe(0);
  });
});
