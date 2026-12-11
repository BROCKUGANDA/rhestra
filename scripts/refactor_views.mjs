/**
 * One-time refactor: convert every client page into
 *   page.tsx    (server component: per-route metadata + canonical)
 *   <Name>View.tsx (client component: the original page content)
 * so the app gets real SSR output (indexable HTML, no loading flash) while
 * keeping the interactive client behavior.
 */
import { readFileSync, writeFileSync } from "fs";
import path from "path";

const APP = "/home/z/my-project/rhestra/src/app";

const routes = [
  { dir: ".", page: "page.tsx", view: "OverviewView.tsx", comp: "OverviewPage", title: "Commitment-Native Finance on Cardano", desc: "RHESTRA turns time-bound financial commitments into composable on-chain liquidity: explicit terms, deterministic settlement waterfalls, validator-enforced transitions.", weight: 1.0 },
  { dir: "(modules)/exchange", view: "ExchangeView.tsx", comp: "ExchangePage", title: "Exchange - fund verified commitments", desc: "Discover, compare and fund commitments under explicit terms. Inspect collateral, evidence and the deterministic settlement waterfall before allocating.", weight: 0.9 },
  { dir: "(modules)/studio", view: "StudioView.tsx", comp: "StudioPage", title: "Commitment Studio - create enforceable obligations", desc: "Define terms, lock collateral, publish evidence hashes, simulate the settlement waterfall and sign the publishing transaction.", weight: 0.8 },
  { dir: "(modules)/liquidity", view: "LiquidityView.tsx", comp: "LiquidityPage", title: "Liquidity Engine - pools, reservations and policies", desc: "Providers deposit into policy-bounded pools; only unreserved capital can leave. Utilization, concentration and lock periods are explicit.", weight: 0.8 },
  { dir: "(modules)/capital", view: "CapitalView.tsx", comp: "CapitalPage", title: "Capital Desk - provider portfolios and returns", desc: "Reservation lifecycle, exposure by obligation type, realized yield and recovery history for every provider.", weight: 0.7 },
  { dir: "(modules)/settlement", view: "SettlementView.tsx", comp: "SettlementPage", title: "Settlement Network - deterministic repayment and recovery", desc: "Prepare and execute settlement waterfalls; expiry, dispute, recovery and refund paths preserve claims and block unauthorized withdrawals.", weight: 0.8 },
  { dir: "(modules)/risk", view: "RiskView.tsx", comp: "RiskPage", title: "Risk Observatory - concentration, maturity and collateral", desc: "Structural risk instrumentation: category concentration, maturity ladder, collateral headroom and waterfall-based loss scenarios.", weight: 0.7 },
  { dir: "(modules)/evidence", view: "EvidenceView.tsx", comp: "EvidencePage", title: "Evidence Registry - document hashes and attestations", desc: "SHA-256 digests published on-chain, oracle attestations, disputed claims and a verification tool. Hashes prove publication, not truth.", weight: 0.7 },
  { dir: "(modules)/graph", view: "GraphView.tsx", comp: "GraphPage", title: "Commitment Graph - financial relationships in 3D", desc: "Linked obligations and dependencies as a living structure: drag, zoom, isolate funding paths, watch settlement flows.", weight: 0.6 },
  { dir: "(modules)/treasury", view: "TreasuryView.tsx", comp: "TreasuryPage", title: "Treasury Console - obligations and runway", desc: "Organizational capital, collateral locked, settlement calendar and an 8-week repayment forecast per organization.", weight: 0.6 },
  { dir: "(modules)/intelligence", view: "IntelligenceView.tsx", comp: "IntelligencePage", title: "Rhestra Intelligence - read-only analyst agents", desc: "Six deterministic agents read, explain and simulate; they cannot sign, move funds, invent attestations or override validators.", weight: 0.6 },
  { dir: "(modules)/developers", view: "DevelopersView.tsx", comp: "DevelopersPage", title: "Developer Gateway - APIs, SDKs, webhooks, blueprint", desc: "Typed adapter seam (SettlementProvider, PaymentProvider), OpenAPI spec, signed webhooks and the validator blueprint.", weight: 0.5 },
  { dir: "(modules)/governance", view: "GovernanceView.tsx", comp: "GovernancePage", title: "Governance Centre - parameters, permissions, history", desc: "Protocol configuration behind the configuration validator: change history, permissions matrix and the enforced state machine.", weight: 0.5 },
];

for (const r of routes) {
  const dirPath = path.join(APP, r.dir);
  const pagePath = path.join(dirPath, "page.tsx");
  const original = readFileSync(pagePath, "utf8");
  if (!original.includes(`export default function ${r.comp}`)) {
    console.error(`SKIP (unexpected export): ${pagePath}`);
    continue;
  }
  const viewSource = original.replace(
    `export default function ${r.comp}`,
    `export function ${r.comp.replace(/Page$/, "View")}`
  );
  writeFileSync(path.join(dirPath, r.view), viewSource);

  const routePath = r.dir === "." ? "/" : `/${path.basename(r.dir)}`;
  const compName = r.comp.replace(/Page$/, "View");
  const pageSource = `import type { Metadata } from "next";
import { ${compName} } from "./${r.view.replace(/\.tsx$/, "")}";

export const metadata: Metadata = {
  title: ${JSON.stringify(r.title)},
  description: ${JSON.stringify(r.desc)},
  alternates: { canonical: ${JSON.stringify(routePath)} },
};

export default function Page() {
  return <${compName} />;
}
`;
  writeFileSync(pagePath, pageSource);
  console.log(`refactored ${routePath}`);
}
console.log("done");
