import type { Metadata } from "next";
import Link from "next/link";
import { Panel, PageHeader } from "@/components/primitives/ui";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Frequently asked questions",
  description:
    "What RHESTRA is, how commitments are funded and settled, what happens on default, whether repayment is guaranteed (it is not), wallet support, fees, and audit status - answered directly.",
  alternates: { canonical: "/faq" },
};

const FAQS: { q: string; a: string }[] = [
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

export default function FaqPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
  return (
    <div className="mx-auto max-w-[900px] px-4 pb-20 pt-[88px] md:px-6">
      <PageHeader
        glyph={
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
            <circle cx="12" cy="12" r="9.2" />
            <path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.7c0 1.6-2.5 2.1-2.5 3.5m0 2.6h.01" strokeLinecap="round" />
          </svg>
        }
        module="Support"
        title="Questions, answered directly"
        lede="Substantive answers about the protocol's mechanics, risks and limits - the same statements the interface makes, in plain text for search and answer engines."
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <div className="space-y-4">
        {FAQS.map((f, i) => (
          <Panel key={i} className="scroll-mt-24" padding>
            <h2 itemProp="mainEntity" className="font-display text-[15px] font-semibold text-porcelain">
              {f.q}
            </h2>
            <div
              itemProp="acceptedAnswer"
              className="mt-2.5 text-[14px] leading-relaxed text-mist"
            >
              {f.a}
            </div>
          </Panel>
        ))}
      </div>
      <p className="mt-8 text-xs leading-relaxed text-mist">
        More detail: the{" "}
        <Link href="/legal/disclosures" className="text-ion hover:text-porcelain">
          Risk &amp; Data Disclosures
        </Link>
        , the{" "}
        <Link href="/legal/terms" className="text-ion hover:text-porcelain">
          Terms of Service
        </Link>{" "}
        and the validator blueprint in the{" "}
        <Link href="/developers" className="text-ion hover:text-porcelain">
          Developer Gateway
        </Link>
        .
      </p>
      <link rel="canonical" href={`${SITE_URL}/faq`} />
    </div>
  );
}
