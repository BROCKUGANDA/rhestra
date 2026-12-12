import type { Metadata } from "next";
import { Panel, KV } from "@/components/primitives/ui";
import { JsonLdScript } from "@/components/seo/JsonLdScript";
import { buildBreadcrumbJsonLd, buildRouteOpenGraph } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Risk & Data Disclosures",
  description: "Honest disclosures: what a blockchain can and cannot verify, oracle and counterparty risk, simulation scope, audit status, and the exact limits of AI agents inside RHESTRA.",
  alternates: { canonical: "/legal/disclosures" },
  ...buildRouteOpenGraph({
    path: "/legal/disclosures",
    title: "Risk & Data Disclosures",
    description: "Honest disclosures: what a blockchain can and cannot verify, oracle and counterparty risk, simulation scope, audit status, and the exact limits of AI agents inside RHESTRA.",
    image: "/og-protocol.png",
    imageAlt: "RHESTRA protocol explained - mechanics, risks and limits, stated directly",
  }),
};

export default function DisclosuresPage() {
  return (
    <Panel>
      {JsonLdScript({ value: buildBreadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Risk and Data Disclosures", path: "/legal/disclosures" }]) })}
      <h1 className="font-display text-[24px] font-semibold text-porcelain">Risk &amp; Data Disclosures</h1>
      <p className="mt-2 text-xs text-mist">Effective 10 December 2025 · Version 1.0 · Read before funding anything</p>

      <div className="mt-6 space-y-6 text-[14px] leading-relaxed text-mist">
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">1. No guaranteed repayment</h2>
          <p className="mt-2">
            Nothing in RHESTRA is a guarantee. A commitment's collateral shapes the recovery path; it
            does not ensure repayment. Yield is earned only through the settlement waterfall. If a
            commitment expires, is disputed or enters recovery, you may recover less than your
            principal - the seeded examples in this deployment include exactly such outcomes.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">2. Off-chain facts cannot be verified on-chain</h2>
          <p className="mt-2">
            The protocol can enforce that a payment happened according to agreed rules. It cannot
            verify that an underlying invoice, business, delivery or service is genuine. Evidence
            hashes prove that a document existed at publication time - nothing more. Oracle
            attestations are statements by an authorized actor about off-chain facts and carry full
            counterparty risk.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">3. Simulation scope</h2>
          <p className="mt-2">
            This deployment runs against a preprod-shaped chain simulator behind adapter interfaces
            (SettlementProvider, wallet CIP-30 shapes, Blockfrost/Koios/Yaci shapes) so the entire
            product can be exercised without mainnet risk. Asset conservation, transition guards and
            the waterfall are enforced by the same logic that the Aiken validator blueprint
            specifies; the deployment itself is a simulation.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">4. Audit status</h2>
          <p className="mt-2">
            Not audited. ContractsLibrary releases are marked as previews until audited; the RHESTRA
            validators are protocol-specific components specified in the Developer Gateway. Do not
            represent this application, or anything built with it, as audited.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">5. AI agents: exact limits</h2>
          <p className="mt-2">
            Rhestra Intelligence agents are deterministic, rule-based and read-only. They read state,
            explain, simulate and prepare. They cannot sign transactions, move funds, invent
            attestations or override validators. Their outputs are structural analysis with stated
            assumptions - never creditworthiness judgments or proof of repayment.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">6. Payments</h2>
          <p className="mt-2">
            Subscription checkout runs through the configured payment provider. Where Paystack keys
            are configured, checkout happens on Paystack's hosted page and webhooks are verified with
            HMAC-SHA512. Where they are not, a sandbox ledger completes payments locally and every
            surface discloses that fact. Card data is never handled by this application.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">7. Data handling</h2>
          <p className="mt-2">
            Evidence files are hashed locally in your browser and never uploaded by this build.
            Protocol records are public by design. See the Privacy Notice for retention and the
            Cookie Notice for the single functional cookie this platform sets.
          </p>
        </section>
      </div>

      <div className="mt-8 rounded-card border border-solar/35 bg-solar/5 px-4 py-3 text-xs leading-relaxed text-solar">
        Summary: verify everything, fund only what you understand, and never treat a structural
        analysis as a promise. That is the product's contract with you.
      </div>

      <div className="mt-6 border-t border-hairline pt-4">
        <KV k="Contact" v="legal@rhestra.example" mono={false} />
        <KV k="Related" v="Terms of Service · Privacy Notice · Cookie Notice" mono={false} />
      </div>
    </Panel>
  );
}
