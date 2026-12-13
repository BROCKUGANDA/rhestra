import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  errorMessage,
  errorStatus,
  fieldErrorsFrom,
  friendlyError,
  isErrorCode,
} from "@/lib/protocol/errors";
import { createSession, verifySessionToken } from "@/server/session";

describe("error catalog", () => {
  it("every code has a status and a human message", () => {
    for (const [code, meta] of Object.entries(ERROR_CODES)) {
      expect(isErrorCode(code)).toBe(true);
      expect(meta.status).toBeGreaterThanOrEqual(400);
      expect(meta.message.length).toBeGreaterThan(10);
      expect(meta.message.endsWith(".")).toBe(true);
    }
  });

  it("friendlyError prefers the server detail, falls back to the catalog, then status", () => {
    expect(friendlyError({ error: "email_taken", message: "Specific." })).toBe("Specific.");
    expect(friendlyError({ error: "email_taken" })).toBe(ERROR_CODES.email_taken.message);
    expect(friendlyError({ error: "some_future_code" })).toContain("some_future_code");
    expect(friendlyError(null, 429)).toBe(ERROR_CODES.rate_limited.message);
    expect(friendlyError(null, 502)).toBe(ERROR_CODES.server_error.message);
    expect(friendlyError(null)).toBe(ERROR_CODES.server_error.message);
  });

  it("errorMessage ignores blank overrides", () => {
    expect(errorMessage("locked", "   ")).toBe(ERROR_CODES.locked.message);
    expect(errorStatus("unauthorized")).toBe(401);
  });

  it("maps auth codes onto inline fields", () => {
    expect(fieldErrorsFrom({ error: "email_taken" })).toEqual({ email: ERROR_CODES.email_taken.message });
    expect(fieldErrorsFrom({ error: "invalid_workspace" })).toHaveProperty("workspace");
    expect(fieldErrorsFrom({ error: "role_not_allowed" })).toHaveProperty("role");
    expect(fieldErrorsFrom({ error: "rate_limited" })).toEqual({});
    expect(fieldErrorsFrom(null)).toEqual({});
  });
});

describe("session payload", () => {
  it("carries the workspace for every authenticated role (not only member)", () => {
    for (const role of ["member", "oracle", "arbitrator", "governance"] as const) {
      const { payload } = createSession({ role, orgId: "org_acme", label: "T" });
      expect(payload.orgId).toBe("org_acme");
      expect(verifySessionToken(createSession({ role, orgId: "org_acme", label: "T" }).token)?.orgId).toBe("org_acme");
    }
  });

  it("never grants a workspace to a visitor session", () => {
    const { payload } = createSession({ role: "visitor", orgId: "org_acme", label: "Visitor" });
    expect(payload.orgId).toBeUndefined();
  });
});
