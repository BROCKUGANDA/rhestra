import type { Metadata } from "next";
import { Panel, KV } from "@/components/primitives/ui";
import { JsonLdScript } from "@/components/seo/JsonLdScript";
import { buildBreadcrumbJsonLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "RHESTRA Terms of Service: scope of the protocol, your responsibilities, intellectual property, liability limits and governing terms for using the platform.",
  alternates: { canonical: "/legal/terms" },
};

export default function TermsPage() {
  return (
    <Panel>
      {JsonLdScript({ value: buildBreadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Terms of Service", path: "/legal/terms" }]) })}
      <h1 className="font-display text-[24px] font-semibold text-porcelain">Terms of Service</h1>
      <p className="mt-2 text-xs text-mist">Effective 10 December 2025 · Version 1.0</p>

      <div className="mt-6 space-y-6 text-[14px] leading-relaxed text-mist">
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">1. Scope</h2>
          <p className="mt-2">
            These terms govern your use of the RHESTRA application: the Exchange, Commitment Studio,
            Liquidity Engine, Capital Desk, Settlement Network, Risk Observatory, Evidence Registry,
            Commitment Graph, Treasury Console, Rhestra Intelligence, Developer Gateway, Governance
            Centre and Billing. By using the application you accept these terms. If you do not accept
            them, do not use the platform.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">2. The protocol is not a counterparty</h2>
          <p className="mt-2">
            RHESTRA coordinates commitments between independent participants. The protocol - and the
            operator of this deployment - is never a lender, borrower, guarantor or counterparty to any
            commitment. Funding, repayment and recovery outcomes are produced by protocol rules and the
            actions of participants, not by promises from us.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">3. Simulation disclosure</h2>
          <p className="mt-2">
            This deployment targets a preprod-shaped simulation of the Cardano network behind the same
            adapter interfaces used for preprod (Blockfrost/Koios/Yaci shapes). Fiat subscription
            checkout runs through the configured payment provider (Paystack where keys are present, a
            disclosed sandbox ledger otherwise). No real mainnet assets are custodied by this build.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">4. Your responsibilities</h2>
          <p className="mt-2">
            You are responsible for: the accuracy of commitment terms and evidence you publish; the
            legality of obligations you originate or fund in your jurisdiction; the security of your
            wallet and session; and compliance with any sanctions, eligibility or licensing rules that
            apply to you. Do not publish evidence you are not authorized to disclose, and do not
            represent commitments as guaranteed repayment.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">5. Intellectual property</h2>
          <p className="mt-2">
            You retain ownership of commitments, evidence documents and organizational data you
            create. You grant the operator a non-exclusive licence to store, hash, display and process
            that content strictly to operate the protocol. The RHESTRA name, symbol, design system,
            validator blueprint and application code remain the property of the RHESTRA Protocol team.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">6. Acceptable use</h2>
          <p className="mt-2">
            Do not attempt to break session signing, rate limits, or the authorization model; do not
            submit false evidence or attestations; do not use the platform for sanctions evasion,
            money laundering, or market manipulation; do not scrape the API in ways that degrade
            service for other participants.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">7. Availability and changes</h2>
          <p className="mt-2">
            The protocol is provided as-is, without warranties of availability, fitness or
            non-infringement. We may change, suspend or discontinue any part of the service. Material
            changes to these terms will be dated above.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">8. Limitation of liability</h2>
          <p className="mt-2">
            To the maximum extent permitted by law, the operator is not liable for indirect,
            incidental or consequential damages, lost profits, or loss of data or capital arising from
            your use of the protocol, including funding losses on expired, disputed or recovered
            commitments. Nothing limits liability that cannot be limited by law.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">9. Contact</h2>
          <p className="mt-2">Questions about these terms: legal@rhestra.example</p>
        </section>
      </div>

      <div className="mt-8 border-t border-hairline pt-4">
        <KV k="Applies to" v="All RHESTRA modules and the gateway API" mono={false} />
        <KV k="Related documents" v="Privacy Notice · Risk & Data Disclosures · Cookie Notice" mono={false} />
      </div>
    </Panel>
  );
}
