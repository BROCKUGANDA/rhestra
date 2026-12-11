/* End-to-end protocol verification against the running RHESTRA server. */
/**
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

const jars = {};
async function api(path, opts = {}) {
  const h = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (opts.role && jars[opts.role]) h.Cookie = jars[opts.role];
  if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
  const res = await fetch(BASE + path, { ...opts, headers: h });
  const setCookie = res.headers.get("set-cookie");
  if (opts.role && setCookie && setCookie.includes("rhestra_session=")) {
    const token = setCookie.split(/rhestra_session=([^;]+)/)[1];
    jars[opts.role] = `rhestra_session=${token}`;
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function signIn(role, opts = {}) {
  const r = await api("/api/session", {
    method: "POST",
    body: { role, orgId: opts.orgId, email: opts.email, label: `${role} tester` },
    role,
  });
  assert(r.status === 200 && Boolean(jars[role]), `sign-in ${role} (cookie captured)`);
}

function assert(cond, label) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) process.exitCode = 1;
}

(async () => {
  await signIn("member", { orgId: "org_amani", email: "t@a.io" });
  await signIn("oracle");
  await signIn("arbitrator");
  await signIn("governance");

  // 1. Snapshot
  const snap = await api("/api/protocol");
  assert(snap.status === 200, "protocol snapshot loads");
  const s = snap.data;
  assert(s.commitments.length >= 13, `seed commitments present (${s.commitments.length})`);
  assert(s.pools.length === 3, "three pools seeded");
  const states = new Set(s.commitments.map((c) => c.status));
  console.log("  states represented:", [...states].join(", "));

  // 2. Journey A: create draft -> evidence -> publish
  const created = await api("/api/commitments", {
    method: "POST",
    role: "member",
    body: JSON.stringify({
      orgId: "org_amani",
      title: "E2E verification commitment",
      description: "Created by the automated protocol verification run.",
      category: "smb_payments",
      asset: "ada",
      targetAmount: 40_000_000_000,
      collateralAmount: 44_000_000_000,
      requiredRatioBps: 11000,
      maturityAt: Date.now() + 20 * 86400000,
      fundingWindow: { opensAt: Date.now() + 1500, closesAt: Date.now() + 10 * 86400000 },
    }),
  });
  assert(created.status === 201, `draft commitment created (got ${created.status}: ${JSON.stringify(created.data).slice(0, 160)})`);
  const id = created.data.commitment.id;

  // publish without collateral/evidence should fail guard
  const badPub = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "publish" }),
  });
  assert(badPub.status === 422, `publish blocked before collateral+evidence (${badPub.data.error})`);

  const ev = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({
      action: "publish_evidence",
      label: "E2E document",
      content: "e2e-doc-content",
      sha256: createHash("sha256").update("e2e-doc-content").digest("hex"),
      sizeBytes: 1000,
      contentType: "text/plain",
      disclosedTo: "public",
    }),
  });
  assert(ev.status === 200, "evidence hash published");
  const pub = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "publish" }),
  });
  assert(pub.status === 200 && pub.data.commitment.status === "published", `commitment published (status=${pub.data?.commitment?.status})`);
  await new Promise((r) => setTimeout(r, 2600)); // let the funding window open

  // 3. Journey B: fund below target then to target
  const f1 = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "fund", amount: 25_000_000_000, poolId: "pool_alpha" }),
  });
  assert(f1.status === 200 && f1.data.commitment.status === "partially_funded", "partial funding -> partially_funded");

  // overfund attempt must fail
  const over = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "fund", amount: 999_000_000_000 }),
  });
  assert(over.status === 422, `over-allocation rejected (${over.data.error})`);

  // category concentration: pool_alpha at 25e9 of 4.2e12 is ~0.6%; smb category fine. Fund to target:
  const f2 = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "fund", amount: 15_000_000_000 }),
  });
  assert(f2.status === 200 && f2.data.commitment.status === "funded", "funding completed -> funded");

  // 4. Journey C: settle requires attestation first
  const noAuth = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "oracle",
    body: JSON.stringify({ action: "settle_prepare", repaymentInput: 42_000_000_000 }),
  });
  assert(noAuth.status === 422, `settlement blocked without attestation (${noAuth.data.error})`);

  const att = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "oracle",
    body: JSON.stringify({ action: "attest_repayment", note: "E2E authorization" }),
  });
  assert(att.status === 200, "repayment attestation recorded");

  const prep = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "oracle",
    body: JSON.stringify({ action: "settle_prepare", repaymentInput: 42_000_000_000 }),
  });
  assert(prep.status === 200 && prep.data.commitment.status === "settling", "settlement prepared -> settling");
  assert(prep.data.waterfall.lines.length >= 3, `waterfall has ${prep.data.waterfall.lines.length} lines`);
  const cons = prep.data.waterfall.conservation;
  assert(cons.difference === 0, `waterfall conservation exact (diff=${cons.difference})`);
  assert(prep.data.waterfall.feesTotal > 0, "protocol fee line present");

  const exec = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "oracle",
    body: JSON.stringify({ action: "settle_execute" }),
  });
  assert(exec.status === 200 && exec.data.commitment.status === "settled", "waterfall executed -> settled");

  // Double settlement must be blocked
  const dbl = await api(`/api/commitments/${id}/actions`, {
    method: "POST",
    role: "oracle",
    body: JSON.stringify({ action: "settle_execute" }),
  });
  assert(dbl.status === 422 && dbl.data.error === "invalid_transition", `double settlement blocked (${dbl.data.error})`);

  // 5. Journey D: failure path on a fresh commitment
  const created2 = await api("/api/commitments", {
    method: "POST",
    role: "member",
    body: JSON.stringify({
      orgId: "org_horizon",
      title: "E2E failure-path commitment",
      category: "digital_services",
      asset: "ada",
      targetAmount: 20_000_000_000,
      collateralAmount: 22_000_000_000,
      maturityAt: Date.now() + 15 * 86400000,
      fundingWindow: { opensAt: Date.now() + 1500, closesAt: Date.now() + 8 * 86400000 },
    }),
  });
  const id2 = created2.data.commitment.id;
  await api(`/api/commitments/${id2}/actions`, {
    method: "POST",
    role: "member",
    body: JSON.stringify({ action: "publish_evidence", label: "d", content: "d", sha256: createHash("sha256").update("d").digest("hex") }),
  });
  await api(`/api/commitments/${id2}/actions`, { method: "POST", role: "member", body: JSON.stringify({ action: "publish" }) });
  await api(`/api/commitments/${id2}/actions`, { method: "POST", role: "member", body: JSON.stringify({ action: "fund", amount: 20_000_000_000 }) });

  // expire before maturity should fail guard
  const earlyExp = await api(`/api/commitments/${id2}/actions`, { method: "POST", role: "member", body: JSON.stringify({ action: "expire" }) });
  assert(earlyExp.status === 422, `early expiry blocked (${earlyExp.data.error})`);

  // Simulate the passage of maturity via a direct server-side transition: use dispute path after forced expiry
  // The engine blocks pre-maturity expiry by design; to exercise the dispute chain we use the seeded
  // expired commitment instead.
  const mwanga = s.commitments.find((c) => c.id === "CM-MWANGA1");
  const disp = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", role: "arbitrator", body: JSON.stringify({ action: "dispute", note: "E2E dispute" }) });
  assert(disp.status === 200 && disp.data.commitment.status === "disputed", `dispute raised on ${mwanga.id} -> disputed`);
  const rec = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", role: "arbitrator", body: JSON.stringify({ action: "recover" }) });
  assert(rec.status === 200 && rec.data.commitment.status === "recovery", "recovery authorized");
  const refund = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", role: "arbitrator", body: JSON.stringify({ action: "refund" }) });
  assert(refund.status === 200 && refund.data.commitment.status === "refunded", "pro-rata refund executed");
  const refund2 = await api("/api/commitments/CM-MWANGA1/actions", { method: "POST", role: "arbitrator", body: JSON.stringify({ action: "refund" }) });
  assert(refund2.status === 422, "repeated refund blocked (replay protection)");

  // resolve-to-fulfillment on the seeded disputed commitment
  const resolve = await api("/api/commitments/CM-MWANGA2/actions", { method: "POST", role: "arbitrator", body: JSON.stringify({ action: "resolve_fulfillment" }) });
  assert(resolve.status === 200 && resolve.data.commitment.status === "settling", "dispute resolved to fulfillment -> settling");
  const exec2 = await api("/api/commitments/CM-MWANGA2/actions", { method: "POST", role: "oracle", body: JSON.stringify({ action: "settle_execute" }) });
  assert(exec2.status === 200 && exec2.data.commitment.status === "settled", "resolved dispute executed -> settled");

  // Execute the seeded settling commitment (CM-KILIFI3)
  const kilifi = await api("/api/commitments/CM-KILIFI3/actions", { method: "POST", role: "oracle", body: JSON.stringify({ action: "settle_execute" }) });
  assert(kilifi.status === 200 && kilifi.data.commitment.status === "settled", "seeded settling commitment executed -> settled");

  // 6. Pools
  const dep = await api("/api/pools", { method: "POST", role: "member", body: JSON.stringify({ action: "deposit", poolId: "pool_alpha", amount: 1_000_000_000 }) });
  assert(dep.status === 200, "pool deposit accepted");
  // withdrawal above unreserved must fail: request absurd amount
  const wd = await api("/api/pools", { method: "POST", role: "member", body: JSON.stringify({ action: "withdraw", poolId: "pool_alpha", amount: 999_000_000_000_000 }) });
  assert(wd.status === 422 || wd.status === 400, `over-withdrawal blocked (${wd.data.error})`);

  // 7. Wallet modes
  for (const mode of ["normal", "no_wallets", "rejected", "wrong_network", "timeout"]) {
    const res = await api("/api/wallet", { method: "POST", body: JSON.stringify({ action: "connect", walletId: "nami", simulate: mode }) });
    if (mode === "normal") assert(res.status === 200 && res.data.ok, "wallet connect normal ok");
    else assert(res.status !== 200 || res.data.ok === false, `wallet failure mode '${mode}' returns controlled error (${res.data.code})`);
  }
  const sign = await api("/api/wallet", { method: "POST", body: JSON.stringify({ action: "sign", simulate: "insufficient_ada", amountLovelace: 5_000_000 }) });
  assert(sign.status === 422 && sign.data.code === "insufficient_ada", "insufficient ADA signing error surfaced");

  // 8. Intelligence
  const intel = await api("/api/intelligence");
  assert(intel.status === 200 && intel.data.reports.length === 5, `analyst reports generated (${intel.data.reports.length})`);
  const scen = await api("/api/intelligence", { method: "POST", body: JSON.stringify({ action: "scenario", commitmentId: "CM-SOLINSTALL", repaymentFraction: 60, maturityShiftDays: 5 }) });
  assert(scen.status === 200 && scen.data.report && scen.data.waterfall, "scenario analysis returns report + waterfall");
  assert(scen.data.waterfall.conservation.difference === 0, "scenario waterfall conserves exactly");

  // 9. Governance
  const gov = await api("/api/governance", { method: "POST", role: "governance", body: JSON.stringify({ param: "settlementFeeBps", value: 26, proposal: "E2E verification change" }) });
  assert(gov.status === 200 && gov.data.params.settlementFeeBps === 26, "governance param change applied");
  assert(gov.data.params.history.length >= 3, "change history recorded");
  const govBad = await api("/api/governance", { method: "POST", role: "governance", body: JSON.stringify({ param: "nonexistent", value: 5 }) });
  assert(govBad.status === 400, "unknown governance param rejected");

  // 10. Evidence verify
  const good = await api("/api/evidence", { method: "POST", body: JSON.stringify({ sha256: createHash("sha256").update("e2e-doc-content").digest("hex") }) });
  assert(good.data.verified === true, "evidence hash verification (positive)");
  const bad = await api("/api/evidence", { method: "POST", body: JSON.stringify({ sha256: createHash("sha256").update("never-published").digest("hex") }) });
  assert(bad.data.verified === false, "evidence hash verification (negative)");

  // 11. Webhook
  const wh = await api("/api/webhooks", { method: "POST", body: JSON.stringify({}) });
  assert(wh.status === 200 && wh.data.ok && wh.data.headers["X-Rhestra-Signature"].startsWith("t="), "webhook test delivery signed");

  // 12. SSE stream emits ticks
  const ctrl = new AbortController();
  const sse = await fetch(BASE + "/api/stream", { signal: ctrl.signal });
  const reader = sse.body.getReader();
  const { value } = await reader.read();
  const text = new TextDecoder().decode(value);
  assert(text.includes("data:"), "SSE stream delivers frames");
  ctrl.abort();

  console.log("\nVerification complete.");
})().catch((e) => {
  console.error("RUNNER ERROR", e);
  process.exitCode = 1;
});
