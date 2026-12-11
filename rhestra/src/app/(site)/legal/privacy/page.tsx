import type { Metadata } from "next";
import { Panel, KV } from "@/components/primitives/ui";
import { JsonLdScript } from "@/components/seo/JsonLdScript";
import { buildBreadcrumbJsonLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Privacy Notice",
  description: "What RHESTRA collects, why, for how long, and the controls you have: signed sessions, on-chain data, evidence documents, billing records and analytics.",
  alternates: { canonical: "/legal/privacy" },
};

export default function PrivacyPage() {
  return (
    <Panel>
      {JsonLdScript({ value: buildBreadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Privacy Notice", path: "/legal/privacy" }]) })}
      <h1 className="font-display text-[24px] font-semibold text-porcelain">Privacy Notice</h1>
      <p className="mt-2 text-xs text-mist">Effective 10 December 2025 · Version 1.0</p>

      <div className="mt-6 space-y-6 text-[14px] leading-relaxed text-mist">
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">1. What we collect</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li><strong className="text-porcelain">Session data:</strong> a signed, HttpOnly cookie containing your selected demo identity (role, organization, label, optional billing email) and expiry. No passwords are stored.</li>
            <li><strong className="text-porcelain">Protocol data:</strong> commitments, reservations, evidence hashes, attestations and events you create. These are the product's public record.</li>
            <li><strong className="text-porcelain">Billing data:</strong> for paid plans, your billing email and invoice references. Card details never touch this application - the payment provider collects them on its hosted checkout.</li>
            <li><strong className="text-porcelain">Operational data:</strong> rate-limit counters and coarse request metadata (IP-derived) kept transiently for abuse prevention.</li>
          </ul>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">2. Evidence documents stay off-chain</h2>
          <p className="mt-2">
            Documents hashed in Commitment Studio are processed locally in your browser; only the
            SHA-256 digest is published. The platform never receives the underlying file unless a
            future integration explicitly says so. A hash proves publication, not the truth of the
            underlying claim.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">3. Retention</h2>
          <p className="mt-2">
            Protocol records persist for the life of the deployment (that is the point of an
            auditable record). Session cookies expire after 8 hours. Rate-limit and idempotency
            records are kept for minutes, not days. Invoices are retained as financial records of
            the deployment.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">4. Sharing</h2>
          <p className="mt-2">
            Protocol data is public by design (disclosure scopes per evidence record are enforced in
            the registry). Billing references may be processed by the payment provider under its own
            privacy terms. We do not sell personal data and we run no third-party advertising
            trackers.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">5. Your controls</h2>
          <p className="mt-2">
            Sign out at any time from the identity menu (clears the session cookie). Draft
            commitments that have not been published can be discarded. For corrections to
            organizational records, contact legal@rhestra.example.
          </p>
        </section>
        <section>
          <h2 className="font-display text-[15px] font-semibold text-porcelain">6. AI agents</h2>
          <p className="mt-2">
            Rhestra Intelligence runs deterministic, rule-based analyses over protocol state inside
            this application. No protocol data is sent to external model providers, and agents are
            read-only by construction.
          </p>
        </section>
      </div>

      <div className="mt-8 border-t border-hairline pt-4">
        <KV k="Session cookie" v="rhestra_session · HttpOnly · SameSite=Lax · 8h" />
        <KV k="Cookies for tracking" v="None. No advertising or analytics trackers." mono={false} />
      </div>
    </Panel>
  );
}
