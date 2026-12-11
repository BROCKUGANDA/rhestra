/**
 * Full production verification: protocol journeys under RBAC, session
 * lifecycle, billing sandbox flow, idempotency, origin guard, rate limit.
 * WARNING — demo sessions gate: signIn() below uses POST /api/session,
 * which mints any role unauthenticated and is therefore DISABLED by
 * default. The SERVER process must be booted with
 *   RHESTRA_DEMO_SESSIONS=enabled
 * and, for a production build (`npm run start`, NODE_ENV=production),
 * also RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true, e.g.
 *   RHESTRA_DEMO_SESSIONS=enabled RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true SESSION_SECRET=<32+ chars> npm run start
 * (PowerShell: $env:RHESTRA_DEMO_SESSIONS="enabled"; $env:RHESTRA_DEMO_SESSIONS_ALLOW_PROD="true")
 * Setting the env on this script's process does nothing — the gate is
 * read by the server. With the gate off, signIn fails with 404.
 */
import { createHash } from "crypto";

const BASE = "http://localhost:3000";
let failures = 0;

function assert(cond, label) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures += 1;
}

/* Tiny cookie jar per role. */
const jars = {};
async function api(path, { method = "GET", body, role, headers = {} } = {}) {
  const h = { "Content-Type": "application/json", ...headers };
  if (role && jars[role]) h.Cookie = jars[role];
  const res = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get("set-cookie");
  if (role && setCookie && setCookie.includes("rhestra_session=")) {
    const token = setCookie.split(/rhestra_session=([^;]+)/)[1];
    jars[role] = `rhestra_session=${token}`;
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, res };
}

async function signIn(role, opts = {}) {
  const res = await api("/api/session", {
    method: "POST",
    body: { role, orgId: opts.orgId, email: opts.email, label: opts.label ?? `${role} tester` },
    role,
  });
  assert(res.status === 200 && res.data.ok, `session issued for ${role} (cookie captured=${Boolean(jars[role])})`);
  return res.data.session;
}

(async () => {
  // ---- Session lifecycle -------------------------------------------------
  const anon = await api("/api/session");
  assert(anon.data.session?.role === "visitor", "anonymous reads as visitor");

  await signIn("member", { orgId: "org_kilifi", email: "treasury@kilifi.example", label: "Kilifi tester" });
  await signIn("oracle", { label: "Oracle tester" });
  await signIn("arbitrator", { label: "Arbitrator tester" });
  await signIn("governance", { label: "Governance tester" });

  // ---- RBAC denial matrix -------------------------------------------------
  const rbacChecks = [
    ["fund as visitor", "/api/commitments/CM-SOLMAINT/actions", { action: "fund", amount: 1_000_000 }, null, 403],
    ["attest as member", "/api/commitments/CM-SOLINSTALL/actions", { action: "attest_repayment" }, "member", 403],
    ["dispute as oracle", "/api/commitments/CM-MWANGA1/actions", { action: "dispute", note: "x" }, "oracle", 403],
    ["governance as member", "/api/governance", { param: "settlementFeeBps", value: 25 }, "member", 403],
    ["checkout as visitor", "/api/billing", { action: "checkout", planId: "professional", email: "a@b.io" }, null, 403],
  ];
  for (const [label, path, body, role, expected] of rbacChecks) {
    const res = await api(path, { method: "POST", body, role });
    assert(res.status === expected, `${label} -> ${res.status}`);
  }

  // ---- Origin guard -------------------------------------------------------
  const evil = await fetch(BASE + "/api/pools", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ action: "deposit", poolId: "pool_alpha", amount: 1_000_000 }),
  });
  assert(evil.status === 403, `cross-origin mutation blocked (${evil.status})`);

  // ---- Journey B under RBAC: member funds ---------------------------------
  const fund = await api("/api/commitments/CM-SOLMAINT/actions", {
    method: "POST",
    body: { action: "fund", amount: 5_000_000, poolId: "pool_alpha" },
    role: "member",
  });
  assert(fund.status === 200 && fund.data.commitment.status === "partially_funded", "member funds commitment");

  // Idempotent retry returns the same recorded response
  const key = createHash("sha256").update("e2e-idem-1").digest("hex");
  const i1 = await api("/api/commitments/CM-SOLMAINT/actions", {
    method: "POST",
    body: { action: "fund", amount: 2_000_000 },
    role: "member",
    headers: { "x-idempotency-key": key },
  });
  const i2 = await api("/api/commitments/CM-SOLMAINT/actions", {
    method: "POST",
    body: { action: "fund", amount: 2_000_000 },
    role: "member",
    headers: { "x-idempotency-key": key },
  });
  assert(i1.status === 200 && i2.status === 200, "idempotent pair accepted");
  assert(i1.data.reservation?.id === i2.data.reservation?.id, "idempotent replay returns the same reservation");
  assert(i2.res.headers.get("idempotent-replay") === "true", "replay flagged");

  // ---- Journey C under RBAC: oracle settles CM-SOLINSTALL ------------------
  const attest = await api("/api/commitments/CM-SOLINSTALL/actions", {
    method: "POST",
    body: { action: "attest_repayment", note: "E2E authorization" },
    role: "oracle",
  });
  assert(attest.status === 200, "oracle attests repayment");
  const prep = await api("/api/commitments/CM-SOLINSTALL/actions", {
    method: "POST",
    body: { action: "settle_prepare" },
    role: "oracle",
  });
  assert(prep.status === 200 && prep.data.commitment.status === "settling", "oracle prepares settlement");
  const exec = await api("/api/commitments/CM-SOLINSTALL/actions", { method: "POST", body: { action: "settle_execute" }, role: "oracle" });
  assert(exec.status === 200 && exec.data.commitment.status === "settled", "oracle executes waterfall -> settled");
  assert(exec.data.waterfall?.conservation?.difference === 0, "waterfall conservation exact");

  // ---- Journey D under RBAC: arbitrator on CM-MWANGA1 ----------------------
  const disp = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", body: { action: "dispute", note: "E2E" }, role: "arbitrator" });
  assert(disp.status === 200 && disp.data.commitment.status === "disputed", "arbitrator raises dispute");
  const rec = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", body: { action: "recover" }, role: "arbitrator" });
  assert(rec.status === 200 && rec.data.commitment.status === "recovery", "arbitrator authorizes recovery");
  const refund = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", body: { action: "refund" }, role: "arbitrator" });
  assert(refund.status === 200 && refund.data.commitment.status === "refunded", "arbitrator executes refund");

  // ---- Org scope: member of Kilifi cannot publish Amani's draft -----------
  const wrong = await api("/api/commitments/CM-AMANI2/actions", { method: "POST", body: { action: "publish" }, role: "member" });
  assert(wrong.status === 403, `cross-org publish blocked (${wrong.data.error})`);

  // ---- Governance under RBAC ----------------------------------------------
  const gov = await api("/api/governance", {
    method: "POST",
    body: { param: "settlementFeeBps", value: 27, proposal: "E2E governance check" },
    role: "governance",
  });
  assert(gov.status === 200 && gov.data.params.settlementFeeBps === 27, "governance applies parameter change");

  // ---- Billing sandbox flow ------------------------------------------------
  const billingGet = await api("/api/billing", { role: "member" });
  assert(billingGet.status === 200 && billingGet.data.provider.mode === "sandbox", "billing provider disclosed as sandbox");
  const checkout = await api("/api/billing", {
    method: "POST",
    body: { action: "checkout", planId: "professional", email: "treasury@kilifi.example" },
    role: "member",
  });
  assert(checkout.status === 200 && checkout.data.invoice?.status === "pending", "checkout creates pending invoice");
  const reference = checkout.data.invoice?.reference;
  const pay = await api("/api/billing", { method: "POST", body: { action: "sandbox_pay", reference }, role: "member" });
  assert(pay.status === 200 && pay.data.invoice?.status === "paid", "sandbox payment settles invoice");
  const billingAfter = await api("/api/billing", { role: "member" });
  assert(billingAfter.data.subscription?.planId === "professional" && billingAfter.data.subscription?.status === "active", "subscription active after payment");

  // Paystack webhook without configured keys -> 503
  const wh = await fetch(BASE + "/api/webhooks/paystack", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": "deadbeef" },
    body: JSON.stringify({ event: "charge.success", data: { reference } }),
  });
  assert(wh.status === 503, `paystack webhook honest 503 without keys (${wh.status})`);

  // ---- Zod validation ------------------------------------------------------
  const badFund = await api("/api/commitments/CM-SOLMAINT/actions", {
    method: "POST",
    body: { action: "fund", amount: -5 },
    role: "member",
  });
  assert(badFund.status === 400 && badFund.data.error === "invalid_body", "negative amount rejected by validation");

  // ---- Health + OpenAPI ----------------------------------------------------
  const health = await api("/api/health");
  assert(health.status === 200 && health.data.ok && health.data.protocol.commitments > 10, "health probe operational");
  const spec = await api("/api/openapi");
  assert(spec.data.openapi === "3.1.0" && Object.keys(spec.data.paths).length >= 12, "openapi contract exposed");

  // ---- Rate limiting (run last; mutates the window) -------------------------
  const burst = [];
  for (let i = 0; i < 130; i += 1) {
    burst.push(
      fetch(BASE + "/api/waterfall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commitmentId: "CM-SOLMAINT", input: 1_000_000 }),
      })
    );
  }
  const results = await Promise.all(burst.map((p) => p.then((r) => r.status)));
  const limited = results.filter((s) => s === 429).length;
  assert(limited > 0, `rate limiter engaged under burst (${limited} x 429)`);

  console.log(failures === 0 ? "\nALL PRODUCTION CHECKS PASS" : `\n${failures} FAILURES`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("RUNNER ERROR", e);
  process.exitCode = 1;
});
