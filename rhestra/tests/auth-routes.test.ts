import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Signup/signin routes end-to-end against the real account registry, with
 * the Resend transport mocked at the fetch seam so we can assert which
 * emails leave the server (welcome + sign-in notice) and to whom.
 */

const sent: { to: unknown; cc?: unknown; subject: string }[] = [];

vi.stubGlobal(
  "fetch",
  vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { to: unknown; cc?: unknown; subject: string };
    sent.push({ to: body.to, cc: body.cc, subject: body.subject });
    return new Response(JSON.stringify({ id: `msg-${sent.length}` }), { status: 200 });
  }),
);

import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as signinPost } from "@/app/api/auth/signin/route";
import { SESSION_COOKIE, verifySessionToken } from "@/server/session";
import { config } from "@/server/config";

const EMAIL = `route-test-${process.pid}@acme.test`;
const PASSWORD = "route-test-pass1";

function post(handler: typeof signupPost, body: unknown) {
  return handler(
    new NextRequest("http://localhost:3000/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" },
      body: JSON.stringify(body),
    }),
  );
}

describe("auth routes", () => {
  beforeAll(() => {
    // Emails are fail-soft without a key; give the transport a fake key so
    // the mocked fetch above is reached.
    vi.spyOn(config as unknown as { resendApiKey?: string }, "resendApiKey", "get").mockReturnValue("re_test_key");
  });
  afterEach(() => sent.length = 0);
  afterAll(() => vi.unstubAllGlobals());

  it("signs up, issues a session cookie, and emails the welcome", async () => {
    const res = await post(signupPost, {
      email: EMAIL,
      password: PASSWORD,
      orgId: "org_acme_route_test",
      workspaceName: "Acme Route Test",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; session: { role: string; orgId: string } };
    expect(body.ok).toBe(true);
    expect(body.session.role).toBe("member");
    expect(body.session.orgId).toBe("org_acme_route_test");
    expect(res.cookies.get(SESSION_COOKIE)?.value).toBeTruthy();

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(sent[0].subject).toContain("Welcome");
  });

  it("rejects a duplicate email with the catalog code and friendly message", async () => {
    const res = await post(signupPost, { email: EMAIL, password: PASSWORD, orgId: "org_acme_route_test" });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("email_taken");
    expect(body.message).toContain("already exists");
    expect(sent).toHaveLength(0);
  });

  it("signs in, keeps the workspace for operator roles, and sends the sign-in notice", async () => {
    const res = await post(signinPost, { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(200);
    const token = res.cookies.get(SESSION_COOKIE)?.value;
    expect(verifySessionToken(token)?.orgId).toBe("org_acme_route_test");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(sent[0].subject).toContain("sign-in");
  });

  it("answers wrong credentials uniformly (no account enumeration)", async () => {
    const wrongPw = await post(signinPost, { email: EMAIL, password: "wrong-password1" });
    const unknown = await post(signinPost, { email: "nobody@acme.test", password: "wrong-password1" });
    expect(wrongPw.status).toBe(401);
    expect(unknown.status).toBe(401);
    const a = (await wrongPw.json()) as { error: string; message: string };
    const b = (await unknown.json()) as { error: string; message: string };
    expect(a).toEqual(b);
    expect(a.error).toBe("invalid_credentials");
  });
});
