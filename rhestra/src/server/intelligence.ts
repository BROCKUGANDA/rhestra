import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import { formatAsset, formatPct } from "@/lib/protocol/format";
import type { AgentFinding, AgentReport } from "@/lib/protocol/api";
import { previewWaterfall } from "./engine";
import { getState } from "./store";

/**
 * RHESTRA Intelligence - six read-only analyst agents.
 *
 * These are deterministic, rule-based analyses over the live protocol state.
 * They read, explain, simulate and prepare; they never mutate. Outputs are
 * decision support, never creditworthiness judgments or guarantees.
 */

type Severity = AgentFinding["severity"];
type Finding = AgentFinding;

function activeReservations(): Reservation[] {
  return getState().reservations.filter((r) => r.status === "active");
}

function commitmentById(id: string): Commitment | undefined {
  return getState().commitments.find((c) => c.id === id);
}

/* ---------------- Commitment Analyst ---------------- */

export function commitmentAnalyst(commitmentId?: string): AgentReport {
  const s = getState();
  const c = commitmentId
    ? commitmentById(commitmentId)
    : s.commitments.find((x) => x.status === "partially_funded")!;
  if (!c) {
    return {
      agent: "Commitment Analyst",
      role: "Interprets commitment terms",
      headline: "No commitment selected.",
      metrics: [],
      findings: [{ severity: "attention", title: "Nothing to analyze", detail: "Provide a commitment id." }],
      recommendation: "Select a commitment on the Exchange or in Commitment Studio.",
      permissions: "read-only",
    };
  }
  const findings: Finding[] = [];
  const coverage = (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 10_000;
  if (coverage < c.collateral.requiredRatioBps) {
    findings.push({
      severity: "critical",
      title: "Collateral coverage below requirement",
      detail: `Coverage is ${formatPct(Math.round(coverage), 1)}; the terms require ${formatPct(c.collateral.requiredRatioBps, 0)}.`,
    });
  } else {
    findings.push({
      severity: "info",
      title: "Collateral requirement satisfied",
      detail: `Coverage ${formatPct(Math.round(coverage), 1)} against a ${formatPct(c.collateral.requiredRatioBps, 0)} requirement.`,
    });
  }
  if (c.evidence.length === 0) {
    findings.push({ severity: "critical", title: "No evidence published", detail: "The commitment carries no evidence hashes; providers cannot verify terms." });
  } else {
    findings.push({
      severity: c.evidence.some((e) => e.disclosedTo === "public") ? "info" : "attention",
      title: `${c.evidence.length} evidence record(s) published`,
      detail: "Hashes are on-chain; document bodies remain off-chain by design.",
    });
  }
  const repaymentAuth = c.attestations.find((a) => a.subject === "repayment_authorized");
  findings.push({
    severity: repaymentAuth?.status === "attested" ? "info" : "attention",
    title: repaymentAuth?.status === "attested" ? "Repayment authorization attested" : "Repayment authorization missing",
    detail: repaymentAuth?.status === "attested"
      ? `Attested by the settlement oracle.`
      : "Settlement cannot be prepared until an authorized repayment attestation exists.",
  });
  if (c.graph.dependsOn.length > 0) {
    const unmet = c.graph.dependsOn.map((d) => commitmentById(d)).filter((d) => d && d.status !== "settled");
    findings.push({
      severity: unmet.length ? "attention" : "info",
      title: `Graph dependency on ${c.graph.dependsOn.join(", ")}`,
      detail: unmet.length
        ? `${unmet.map((u) => `${u!.id} is ${u!.status.replace("_", " ")}`).join("; ")}. Settlement gating applies.`
        : "All dependencies settled.",
    });
  }
  const yieldNote = `Provider yield ${formatPct(c.fees.providerYieldBps, 2)}; protocol fees: origination ${formatPct(c.fees.originationBps, 2)}, settlement ${formatPct(c.fees.settlementBps, 2)}.`;
  return {
    agent: "Commitment Analyst",
    role: "Interprets commitment terms",
    headline: `${c.id} - ${c.title}`,
    metrics: [
      { label: "Status", value: c.status.replace("_", " ") },
      { label: "Collateral coverage", value: formatPct(Math.round(coverage), 1) },
      { label: "Maturity", value: new Date(c.maturityAt).toISOString().slice(0, 10) },
      { label: "Funded", value: formatAsset(c.fundedAmount, c.asset, { compact: true }) },
    ],
    findings,
    recommendation: yieldNote + " Terms are enforceable on-chain; the underlying invoice and delivery facts remain off-chain attestations.",
    permissions: "read-only",
  };
}

/* ---------------- Liquidity Analyst ---------------- */

export function liquidityAnalyst(): AgentReport {
  const s = getState();
  const findings: Finding[] = [];
  for (const pool of s.pools) {
    const utilization = pool.deposited > 0 ? (pool.reserved / pool.deposited) * 100 : 0;
    findings.push({
      severity: utilization > 80 ? "critical" : utilization > 60 ? "attention" : "info",
      title: `${pool.name}: ${utilization.toFixed(0)}% reserved`,
      detail: `${formatAsset(pool.reserved, pool.asset, { compact: true })} of ${formatAsset(pool.deposited, pool.asset, { compact: true })} committed to live funding.`,
    });
    const byCategory = new Map<string, number>();
    for (const r of s.reservations.filter((x) => x.poolId === pool.id && x.status === "active")) {
      const cat = commitmentById(r.commitmentId)?.category ?? "unknown";
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + r.amount);
    }
    for (const [cat, amt] of byCategory) {
      const share = (amt / Math.max(pool.deposited, 1)) * 10_000;
      if (share > pool.policy.maxCategoryConcentrationBps * 0.8) {
        findings.push({
          severity: "attention",
          title: `${pool.name} concentration in ${cat.replace("_", " ")}`,
          detail: `${formatPct(Math.round(share), 1)} of deposits; policy ceiling ${formatPct(pool.policy.maxCategoryConcentrationBps, 0)}.`,
        });
      }
    }
  }
  const openCommitments = s.commitments.filter(
    (c) => (c.status === "published" || c.status === "partially_funded") && c.fundingWindow.closesAt > Date.now()
  );
  const fundingGap = openCommitments.reduce((sum, c) => sum + (c.targetAmount - c.fundedAmount), 0);
  return {
    agent: "Liquidity Analyst",
    role: "Identifies funding gaps and concentrations",
    headline: openCommitments.length
      ? `${openCommitments.length} commitments open for funding, ${formatAsset(fundingGap, "ada", { compact: true })} aggregate gap`
      : "No commitments open for funding right now.",
    metrics: openCommitments.slice(0, 3).map((c) => ({
      label: c.id,
      value: `${((c.fundedAmount / c.targetAmount) * 100).toFixed(0)}% funded`,
    })),
    findings,
    recommendation:
      "Reservations are policy-bounded per pool; utilization above 80% throttles new allocations until settlements return capital.",
    permissions: "read-only",
  };
}

/* ---------------- Scenario Analyst ---------------- */

export function scenarioAnalyst(commitmentId: string, repaymentFraction: number, maturityShiftDays: number): AgentReport {
  const c = commitmentById(commitmentId);
  if (!c) {
    return {
      agent: "Scenario Analyst",
      role: "Simulates alternative conditions",
      headline: "Unknown commitment.",
      metrics: [], findings: [], recommendation: "Pick a funded commitment.", permissions: "read-only",
    };
  }
  const rs = getState().reservations.filter((r) => r.commitmentId === commitmentId);
  const principal = rs.filter((r) => r.status === "active").reduce((x, r) => x + r.amount, 0);
  const input = Math.floor((principal * repaymentFraction) / 100);
  const wf = previewWaterfall(commitmentId, Math.max(input, 0));
  const recovery = principal > 0 ? (wf.providersTotal / principal) * 100 : 0;
  const shortfall = wf.shortfall;
  const findings: Finding[] = [
    {
      severity: shortfall ? "critical" : "info",
      title: shortfall ? "Repayment below principal + yield" : "Full repayment covered",
      detail: shortfall
        ? `Input covers ${recovery.toFixed(1)}% of provider principal; the waterfall degrades deterministically - principal first, then yield.`
        : `Waterfall distributes ${wf.lines.length} lines with exact conservation (difference ${wf.conservation.difference}).`,
    },
    {
      severity: maturityShiftDays > 7 ? "attention" : "info",
      title: `Maturity shifted ${maturityShiftDays > 0 ? "+" : ""}${maturityShiftDays} days`,
      detail:
        maturityShiftDays > 7
          ? "Providers' capital would be locked longer; reservations would need re-consent under the lock terms."
          : "Within ordinary tolerance for this maturity profile.",
    },
    {
      severity: "info",
      title: "Fee lines",
      detail: `Protocol fees in this scenario: ${formatAsset(wf.feesTotal, c.asset, { compact: true })} (settlement fee first in priority).`,
    },
  ];
  return {
    agent: "Scenario Analyst",
    role: "Simulates alternative maturity and funding conditions",
    headline: `${c.id} at ${repaymentFraction}% repayment: providers recover ${recovery.toFixed(1)}%`,
    metrics: [
      { label: "Input", value: formatAsset(wf.inputAmount, c.asset, { compact: true }) },
      { label: "To providers", value: formatAsset(wf.providersTotal, c.asset, { compact: true }) },
      { label: "Protocol fees", value: formatAsset(wf.feesTotal, c.asset, { compact: true }) },
      { label: "Shortfall", value: shortfall ? "Yes" : "No" },
    ],
    findings,
    recommendation: shortfall
      ? "If a shortfall is expected, an arbitrator-authorized recovery path returns collateral pro rata; simulate that outcome in Settlement Network."
      : "This scenario executes cleanly through the waterfall with exact conservation.",
    permissions: "read-only",
  };
}

/* ---------------- Evidence Analyst ---------------- */

export function evidenceAnalyst(): AgentReport {
  const s = getState();
  const findings: Finding[] = [];
  const live = s.commitments.filter((c) => !["draft", "settled", "refunded"].includes(c.status));
  for (const c of live) {
    if (c.evidence.length === 0) {
      findings.push({ severity: "critical", title: `${c.id}: no evidence`, detail: "No document hashes published." });
      continue;
    }
    const recent = c.evidence.filter((e) => Date.now() - e.publishedAt < 30 * 86_400_000);
    if (recent.length === 0) {
      findings.push({ severity: "attention", title: `${c.id}: stale evidence`, detail: "All evidence older than 30 days; request a refresh before funding." });
    }
    const disputed = c.attestations.filter((a) => a.status === "disputed");
    if (disputed.length > 0) {
      findings.push({ severity: "critical", title: `${c.id}: disputed attestation`, detail: `${disputed.map((d) => d.subject).join(", ")} contested - treat funding capacity as impaired.` });
    }
  }
  const fundable = live.filter((c) => ["published", "partially_funded"].includes(c.status));
  return {
    agent: "Evidence Analyst",
    role: "Identifies missing or inconsistent documentation",
    headline: `${fundable.length} fundable commitments reviewed, ${findings.filter((f) => f.severity === "critical").length} critical findings`,
    metrics: [
      { label: "Reviewed", value: `${live.length}` },
      { label: "Critical", value: `${findings.filter((f) => f.severity === "critical").length}` },
      { label: "Attention", value: `${findings.filter((f) => f.severity === "attention").length}` },
    ],
    findings: findings.length ? findings : [{ severity: "info", title: "Registry consistent", detail: "No gaps detected across live commitments." }],
    recommendation: "Hashes prove publication, not truth. Verify documents with counterparties before allocating; oracle attestations carry counterparty risk.",
    permissions: "read-only",
  };
}

/* ---------------- Treasury Analyst ---------------- */

export function treasuryAnalyst(orgId: string): AgentReport {
  const s = getState();
  const org = s.organizations.find((o) => o.id === orgId) ?? s.organizations[0];
  if (!org) {
    return {
      agent: "Treasury Analyst",
      role: "Forecasts scheduled capital requirements",
      headline: "No organizations yet - nothing to forecast.",
      metrics: [],
      findings: [
        {
          severity: "info",
          title: "Empty protocol state",
          detail: "Create a workspace account to start tracking treasury obligations.",
        },
      ],
      recommendation: "Sign up or join a workspace; scheduled obligations appear here once commitments exist.",
      permissions: "read-only",
    };
  }
  const mine = s.commitments.filter((c) => c.orgId === org.id);
  const scheduled = mine
    .filter((c) => ["published", "partially_funded", "funded"].includes(c.status))
    .sort((a, b) => a.maturityAt - b.maturityAt);
  const next30 = scheduled.filter((c) => c.maturityAt < Date.now() + 30 * 86_400_000);
  const due30 = next30.reduce((sum, c) => sum + c.targetAmount + c.collateral.postedAmount, 0);
  const runway = due30 > 0 ? org.treasuryLovelace / due30 : 99;
  const findings: Finding[] = scheduled.slice(0, 4).map((c) => ({
    severity: c.maturityAt < Date.now() + 10 * 86_400_000 ? "attention" as const : "info" as const,
    title: `${c.id} matures ${new Date(c.maturityAt).toISOString().slice(0, 10)}`,
    detail: `${formatAsset(c.targetAmount, c.asset, { compact: true })} obligation plus ${formatAsset(c.collateral.postedAmount, c.collateral.postedAsset, { compact: true })} collateral at risk of lock.`,
  }));
  findings.push({
    severity: runway < 1.5 ? "critical" : "info",
    title: `Treasury runway: ${runway.toFixed(1)}x 30-day obligations`,
    detail: `${formatAsset(org.treasuryLovelace, "ada", { compact: true })} unencumbered against ${formatAsset(due30, "ada", { compact: true })} of 30-day exposure.`,
  });
  return {
    agent: "Treasury Analyst",
    role: "Forecasts scheduled capital requirements",
    headline: `${org.name}: ${scheduled.length} scheduled obligations, ${next30.length} inside 30 days`,
    metrics: [
      { label: "Treasury", value: formatAsset(org.treasuryLovelace, "ada", { compact: true }) },
      { label: "30-day due", value: formatAsset(due30, "ada", { compact: true }) },
      { label: "Collateral locked", value: formatAsset(mine.reduce((x, c) => x + (c.collateral.releasedAt ? 0 : c.collateral.postedAmount), 0), "ada", { compact: true }) },
      { label: "Runway", value: `${runway.toFixed(1)}x` },
    ],
    findings,
    recommendation: runway < 1.5
      ? "Schedule additional funding windows or reduce collateral ratios (governance approval required) before the next maturity cluster."
      : "Obligations are comfortably covered; keep the funding windows staggered.",
    permissions: "read-only",
  };
}

/* ---------------- Settlement Analyst ---------------- */

export function settlementAnalyst(): AgentReport {
  const s = getState();
  const funded = s.commitments.filter((c) => ["funded", "settling"].includes(c.status));
  const findings: Finding[] = [];
  for (const c of funded) {
    const auth = c.attestations.find((a) => a.subject === "repayment_authorized" && a.status === "attested");
    const days = Math.round((c.maturityAt - Date.now()) / 86_400_000);
    findings.push({
      severity: auth ? "info" : days <= 3 ? "critical" : "attention",
      title: `${c.id}: ${auth ? "ready to prepare" : "awaiting repayment attestation"}${days >= 0 ? ` (matures in ${days}d)` : " (past maturity)"}`,
      detail: auth
        ? "Prepare settlement to lock the waterfall, then execute."
        : "The validator will not accept PrepareSettlement without an authorized attestation.",
    });
  }
  const ready = funded.filter((c) => c.attestations.some((a) => a.subject === "repayment_authorized" && a.status === "attested"));
  return {
    agent: "Settlement Analyst",
    role: "Explains settlement readiness",
    headline: `${ready.length} of ${funded.length} funded commitments are settlement-ready`,
    metrics: [
      { label: "Funded", value: `${funded.length}` },
      { label: "Ready", value: `${ready.length}` },
      { label: "Settling", value: `${s.commitments.filter((c) => c.status === "settling").length}` },
      { label: "Settled (all time)", value: `${s.commitments.filter((c) => c.status === "settled").length}` },
    ],
    findings,
    recommendation: "No AI agent can authorize a withdrawal; attestations come from the settlement oracle and execution is a signed, wallet-authorized transaction.",
    permissions: "read-only",
  };
}

export function allReports(orgId?: string): AgentReport[] {
  return [
    commitmentAnalyst(),
    liquidityAnalyst(),
    evidenceAnalyst(),
    treasuryAnalyst(orgId ?? "org_solara"),
    settlementAnalyst(),
  ];
}
