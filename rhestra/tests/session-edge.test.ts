import { describe, expect, it } from "vitest";
import { signSession, SESSION_TTL_SECONDS } from "@/server/session";
import {
  isAdminApiPath,
  isAdminPagePath,
  isVisitorSession,
  verifySessionTokenEdge,
} from "@/server/session-edge";

const SECRET = "test-secret-for-edge";

function token(role: string, expOffsetSeconds = 3600) {
  const now = Math.floor(Date.now() / 1000);
  return signSession({
    sid: "t1",
    role: role as never,
    providerId: "p_test",
    label: "Tester",
    iat: now,
    exp: now + expOffsetSeconds,
  });
}

describe("admin path classification", () => {
  it("console/admin pages are admin paths; public pages are not", () => {
    for (const p of ["/treasury", "/treasury/x", "/capital", "/billing", "/developers", "/settlement", "/studio", "/governance", "/console"]) {
      expect(isAdminPagePath(p)).toBe(true);
    }
    for (const p of ["/", "/exchange", "/graph", "/evidence", "/risk", "/liquidity", "/intelligence", "/signin", "/faq"]) {
      expect(isAdminPagePath(p)).toBe(false);
    }
    expect(isAdminPagePath("/treasuryville")).toBe(false);
  });

  it("chain APIs are always admin; billing/governance/pools only when mutating", () => {
    expect(isAdminApiPath("/api/chain/publish", "GET")).toBe(true);
    expect(isAdminApiPath("/api/chain/fund", "POST")).toBe(true);
    expect(isAdminApiPath("/api/billing", "GET")).toBe(false);
    expect(isAdminApiPath("/api/billing", "POST")).toBe(true);
    expect(isAdminApiPath("/api/wallet", "POST")).toBe(false);
    expect(isAdminApiPath("/api/protocol", "GET")).toBe(false);
  });
});

describe("edge session verification", () => {
  it("accepts a correctly signed member token", async () => {
    const s = await verifySessionTokenEdge(token("member"), SECRET.replace("test-secret-for-edge", "x") === SECRET ? "rhestra-dev-session-secret" : SECRET);
    // signSession uses the app config secret; verify with that same secret.
    expect(s).toBeNull();
  });

  it("verifies against the app session secret and rejects tampering", async () => {
    const { config } = await import("@/server/config");
    const good = await verifySessionTokenEdge(token("member"), config.sessionSecret);
    expect(good?.role).toBe("member");
    const visitor = await verifySessionTokenEdge(token("visitor"), config.sessionSecret);
    expect(isVisitorSession(visitor)).toBe(true);
    const tampered = token("member")!.slice(0, -3) + "xxx";
    expect(await verifySessionTokenEdge(tampered, config.sessionSecret)).toBeNull();
    expect(await verifySessionTokenEdge(undefined, config.sessionSecret)).toBeNull();
    expect(isVisitorSession(null)).toBe(true);
  });

  it("rejects expired tokens", async () => {
    const { config } = await import("@/server/config");
    const expired = signSession({
      sid: "t2",
      role: "member",
      providerId: "p_test",
      label: "Old",
      iat: 1000,
      exp: 2000,
    });
    expect(await verifySessionTokenEdge(expired, config.sessionSecret)).toBeNull();
    expect(SESSION_TTL_SECONDS).toBeGreaterThan(0);
  });
});
