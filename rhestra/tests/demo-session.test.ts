import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/session/route";

/**
 * Demo session gate (POST /api/session): unauthenticated role minting is a
 * demo/verify harness only. Default OFF everywhere; enabled only with
 * RHESTRA_DEMO_SESSIONS=enabled, plus RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true
 * under NODE_ENV=production. Disabled -> 404 {error:"not_found"} (the
 * endpoint is not advertised), consistent with other missing routes.
 *
 * Env is manipulated exclusively via vi.stubEnv/vi.unstubAllEnvs: process.env
 * NODE_ENV is typed read-only, and stubEnv restores originals automatically.
 * Stubbing "" is equivalent to unset for these flags (config.optional()
 * trims empty values to undefined) and for NODE_ENV ("production" checks).
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

function post(role = "governance") {
  return new NextRequest("http://localhost:3000/api/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, label: "gate test" }),
  });
}

describe("POST /api/session demo gate", () => {
  it("refuses with 404 when RHESTRA_DEMO_SESSIONS is unset", async () => {
    vi.stubEnv("RHESTRA_DEMO_SESSIONS", "");
    vi.stubEnv("RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "");
    vi.stubEnv("NODE_ENV", "development");
    const res = await POST(post());
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("not_found");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses with 404 for non-'enabled' values (true/1/yes)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    for (const v of ["true", "1", "yes", "on"]) {
      vi.stubEnv("RHESTRA_DEMO_SESSIONS", v);
      const res = await POST(post());
      expect(res.status).toBe(404);
    }
  });

  it("mints a session cookie when enabled outside production", async () => {
    vi.stubEnv("RHESTRA_DEMO_SESSIONS", "enabled");
    vi.stubEnv("RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "");
    vi.stubEnv("NODE_ENV", "development");
    const res = await POST(post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.session.role).toBe("governance");
    expect(res.headers.get("set-cookie")).toContain("rhestra_session=");
  });

  it("refuses in production with enabled but without ALLOW_PROD", async () => {
    vi.stubEnv("RHESTRA_DEMO_SESSIONS", "enabled");
    vi.stubEnv("RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "");
    vi.stubEnv("NODE_ENV", "production");
    const res = await POST(post());
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("mints in production only with enabled + ALLOW_PROD=true", async () => {
    vi.stubEnv("RHESTRA_DEMO_SESSIONS", "enabled");
    vi.stubEnv("RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "true");
    vi.stubEnv("NODE_ENV", "production");
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("rhestra_session=");
  });

  it("refuses in production with ALLOW_PROD but no enabled flag", async () => {
    vi.stubEnv("RHESTRA_DEMO_SESSIONS", "");
    vi.stubEnv("RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "true");
    vi.stubEnv("NODE_ENV", "production");
    const res = await POST(post());
    expect(res.status).toBe(404);
  });
});
