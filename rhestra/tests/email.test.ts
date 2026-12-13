import { describe, expect, it, vi } from "vitest";
import { commitmentEventEmail, sendEmail, signInNoticeEmail, welcomeEmail } from "@/server/email";

describe("sendEmail", () => {
  it("skips without an API key and never calls the provider", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const r = await sendEmail(
      { to: "a@b.test", subject: "s", html: "<p>h</p>", text: "t" },
      { apiKey: "", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(r).toEqual({ ok: false, skipped: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts branded payload to Resend with from/to/subject", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.resend.com/emails");
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "msg-1" }), { status: 200 });
    });
    const r = await sendEmail(
      { to: "a@b.test", subject: "Hello", html: "<p>hi</p>", text: "hi" },
      { apiKey: "re_test_key", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(r).toEqual({ ok: true, id: "msg-1" });
    expect(body.from).toContain("Rhestra");
    expect(body.to).toEqual("a@b.test");
    expect(body.subject).toBe("Hello");
  });

  it("provider failure returns ok:false instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ message: "bad domain" }), { status: 422 }));
    const r = await sendEmail(
      { to: "a@b.test", subject: "s", html: "h", text: "t" },
      { apiKey: "re_test_key", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(r.ok).toBe(false);
  });
});

describe("templates", () => {
  it("commitment event mails owner copy to the contact address", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "msg-2" }), { status: 200 });
    });
    const r = await commitmentEventEmail(
      "settled",
      { id: "CM-TEST99", title: "Test commitment", orgId: "org_nonexistent_test", txHash: "ab12", amountAda: "25" },
      { apiKey: "re_test_key", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(r.ok).toBe(true);
    const to = body.to as string[];
    expect(to).toContain("otemaach@gmail.com");
    expect(String(body.subject)).toContain("CM-TEST99");
    expect(String(body.html)).toContain("RHESTRA");
  });

  it("welcome email addresses the new user", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "m" }), { status: 200 }));
    const r = await welcomeEmail("new@acme.test", "org_acme", "Acme Solar", {
      apiKey: "re_test_key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.ok).toBe(true);
  });

  it("welcome email cc's the workspace and never duplicates the recipient", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "m" }), { status: 200 });
    });
    await welcomeEmail("new@acme.test", "org_acme", "Acme Solar", {
      apiKey: "re_test_key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      cc: ["owner@acme.test", "new@acme.test", "owner@acme.test"],
    });
    expect(body.cc).toEqual(["owner@acme.test"]);
  });

  it("sign-in notice names the workspace, time and IP", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "m" }), { status: 200 });
    });
    const r = await signInNoticeEmail(
      "member@acme.test",
      { workspace: "org_acme", ip: "203.0.113.7", at: new Date("2026-12-13T10:00:00Z") },
      { apiKey: "re_test_key", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(r.ok).toBe(true);
    expect(body.to).toBe("member@acme.test");
    const text = String(body.text);
    expect(text).toContain("org_acme");
    expect(text).toContain("203.0.113.7");
    expect(text).toContain("2026");
  });
});
