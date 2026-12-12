import type { Metadata } from "next";
import { buildRouteOpenGraph } from "@/lib/seo";
import { ExchangeView } from "./ExchangeView";

export const metadata: Metadata = {
  title: "Exchange - fund verified commitments",
  description: "Discover, compare and fund commitments under explicit terms. Inspect collateral, evidence and the deterministic settlement waterfall before allocating.",
  alternates: { canonical: "/exchange" },
  robots: { index: false, follow: true },
  ...buildRouteOpenGraph({
    path: "/exchange",
    title: "Exchange - fund verified commitments",
    description: "Discover, compare and fund commitments under explicit terms. Inspect collateral, evidence and the deterministic settlement waterfall before allocating.",
    image: "/og-exchange.png",
    imageAlt: "RHESTRA Exchange - discover, compare and fund commitments under explicit terms",
  }),
};

export default function Page() {
  return <ExchangeView />;
}
