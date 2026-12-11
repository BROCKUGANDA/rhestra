import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/session/route";

/**
 * Demo session gate (POST /api/session): unauthenticated role minting is a
 * demo/verify harness only. Default OFF everywhere; enabled only with
 * RHESTRA_DEMO_SESSIONS=enabled, plus RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true
 * under NODE_ENV=production. Disabled -> 404 {error:"not_found"} (the
 * endpoint is not advertised), consistent with other missing routes.
 */

const KEYS = ["RHESTRA_DEMO_SESSIONS", "RHESTRA_DEMO_SESSIONS_ALLOW_PROD", "NODE_ENV"] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const k of KEYS) saved.set(k, process.env[k]);
});

afterEach(() => {
  for (const k of KEYS) {
    const v = saved.get(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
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
    delete process.env.RHESTRA_DEMO_SESSIONS;
    delete process.env.RHESTRA_DEMO_SESSIONS_ALLOW_PROD;
    process.env.NODE_ENV = "development";
    const res = await POST(post());
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("not_found");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses with 404 for non-'enabled' values (true/1/yes)", async () => {
    process.env.NODE_ENV = "development";
    for (const v of ["true", "1", "yes", "on"]) {
      process.env.RHESTRA_DEMO_SESSIONS = v;
      const res = await POST(post());
      expect(res.status).toBe(404);
    }
  });

  it("mints a session cookie when enabled outside production", async () => {
    process.env.RHESTRA_DEMO_SESSIONS = "enabled";
    delete process.env.RHESTRA_DEMO_SESSIONS_ALLOW_PROD;
    process.env.NODE_ENV = "development";
    const res = await POST(post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.session.role).toBe("governance");
    expect(res.headers.get("set-cookie")).toContain("rhestra_session=");
  });

  it("refuses in production with enabled but without ALLOW_PROD", async () => {
    process.env.RHESTRA_DEMO_SESSIONS = "enabled";
    delete process.env.RHESTRA_DEMO_SESSIONS_ALLOW_PROD;
    process.env.NODE_ENV = "production";
    const res = await POST(post());
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("mints in production only with enabled + ALLOW_PROD=true", async () => {
    process.env.RHESTRA_DEMO_SESSIONS = "enabled";
    process.env.RHESTRA_DEMO_SESSIONS_ALLOW_PROD = "true";
    process.env.NODE_ENV = "production";
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("rhestra_session=");
  });

  it("refuses in production with ALLOW_PROD but no enabled flag", async () => {
    delete process.env.RHESTRA_DEMO_SESSIONS;
    process.env.RHESTRA_DEMO_SESSIONS_ALLOW_PROD = "true";
    process.env.NODE_ENV = "production";
    const res = await POST(post());
    expect(res.status).toBe(404);
  });
});
