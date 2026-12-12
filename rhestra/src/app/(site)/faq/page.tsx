import type { Metadata } from "next";
import Link from "next/link";
import { Panel, PageHeader } from "@/components/primitives/ui";
import { FAQS } from "@/lib/faq-data";
import {
  buildBreadcrumbJsonLd,
  buildRouteOpenGraph,
  buildFaqPageJsonLd,
  serializeJsonLd,
} from "@/lib/seo";

export const metadata: Metadata = {
  title: "Frequently asked questions",
  description:
    "What RHESTRA is, how commitments are funded and settled, what happens on default, whether repayment is guaranteed (it is not), wallet support, fees, and audit status - answered directly.",
  alternates: { canonical: "/faq" },
  ...buildRouteOpenGraph({
    path: "/faq",
    title: "Frequently asked questions",
    description:
      "What RHESTRA is, how commitments are funded and settled, what happens on default, whether repayment is guaranteed (it is not), wallet support, fees, and audit status - answered directly.",
    image: "/og-protocol.png",
    imageAlt: "RHESTRA protocol explained - mechanics, risks and limits, stated directly",
  }),
};


export default function FaqPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      buildFaqPageJsonLd(FAQS),
      buildBreadcrumbJsonLd([
        { name: "Home", path: "/" },
        { name: "FAQ", path: "/faq" },
      ]),
    ],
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
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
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
    </div>
  );
}
