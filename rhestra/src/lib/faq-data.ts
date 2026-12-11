/**
 * Single source of truth for FAQ Q&A: rendered by the FAQ page and reused
 * verbatim by the FAQPage JSON-LD builder in lib/seo.ts, so structured data
 * can never drift from the visible answers.
 */
export interface FaqEntry {
  q: string;
  a: string;
}

export const FAQS: FaqEntry[] = [
  {
    q: "What is RHESTRA in one sentence?",
    a: "RHESTRA is a programmable liquidity coordination protocol for Cardano that turns time-bound financial commitments - procurement payments, receivables, DAO payroll, milestone obligations - into fundable, composable on-chain liquidity with deterministic settlement.",
  },
  {
    q: "Is RHESTRA a lending protocol?",
    a: "No. Lending protocols are borrower-and-collateral centric. RHESTRA is commitment-and-settlement centric: liquidity is reserved against a specific, dated obligation with explicit funding windows, fees and settlement rules, not against a general-purpose credit line.",
  },
  {
    q: "What exactly is a commitment object?",
    a: "An on-chain representation of a financial obligation: target amount, asset, maturity, funding window, beneficiary, originator, collateral ratio, fee structure, evidence hashes and its position in the commitment graph. The validator enforces which state transitions are permitted and who may perform them.",
  },
  {
    q: "How does settlement actually work?",
    a: "When the settlement oracle attests an authorized repayment, the waterfall is prepared and locked with a nonce. Executing it distributes funds in a fixed order - protocol settlement fee, penalty fee (if any), provider principal, provider yield, collateral release, originator remainder - and the sum of all lines equals the inputs exactly. One execution per nonce; double settlement is blocked.",
  },
  {
    q: "What happens if a commitment fails?",
    a: "At maturity without an authorized repayment the validator freezes withdrawals and preserves provider claims. An arbitrator may then raise a dispute (bond posted), resolve to fulfillment, authorize a late settlement with a penalty, or authorize recovery - after which collateral and remaining funds return pro rata to claims and every outcome is exposed transparently.",
  },
  {
    q: "Is repayment guaranteed?",
    a: "No - and any product that tells you otherwise is misleading you. A blockchain cannot verify that an off-chain invoice, business or delivery is genuine. Collateral shapes recovery; oracle attestations carry counterparty risk; yield is paid only through the waterfall. Treat every commitment as risk-bearing.",
  },
  {
    q: "Which network and wallets does the product use?",
    a: "The live product surface targets Cardano preprod with CIP-30-compatible wallets (Nami, Eternl, Lace, Vespr shapes are supported). In this environment the chain is a preprod-shaped simulation behind the same adapter interfaces a Blockfrost, Koios or Yaci deployment would use.",
  },
  {
    q: "How are fees structured?",
    a: "Protocol revenue is usage-based: an origination fee on successfully funded commitments and a settlement fee on completed waterfalls (currently 25 bps), set by governance. Subscription plans (Professional, Business, Institutional) fund treasury workspaces and developer tooling; fiat checkout runs through the payment provider seam with Paystack, or the disclosed sandbox provider when no keys are configured.",
  },
  {
    q: "What do the AI analyst agents do - and not do?",
    a: "Six read-only agents interpret terms, identify funding gaps and concentrations, review evidence, forecast treasury obligations and explain settlement readiness. They cannot sign transactions, move funds, invent attestations or override validators, and their outputs are never presented as creditworthiness judgments.",
  },
  {
    q: "Is RHESTRA audited?",
    a: "No. ContractsLibrary releases are marked as previews until audited, and the RHESTRA validators are protocol-specific components specified in the Developer Gateway blueprint. Nothing in this deployment has been audited; do not rely on it as financial infrastructure without an independent audit.",
  },
];
