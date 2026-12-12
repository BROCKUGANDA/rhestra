import type { Metadata } from "next";
import { buildRouteOpenGraph } from "@/lib/seo";
import { OverviewView } from "./OverviewView";

export const metadata: Metadata = {
  title: "Protocol Overview - Console",
  description:
    "Live commitment flow, liquidity reserves, settlement activity and the 3D commitment graph for the RHESTRA protocol.",
  alternates: { canonical: "/console" },
  robots: { index: false, follow: true },
  ...buildRouteOpenGraph({
    path: "/console",
    title: "Protocol Overview - Console",
    description:
      "Live commitment flow, liquidity reserves, settlement activity and the 3D commitment graph for the RHESTRA protocol.",
    image: "/og-overview.png",
    imageAlt: "RHESTRA protocol overview - commitment flow, liquidity and settlement activity",
  }),
};

export default function ConsoleOverviewPage() {
  return <OverviewView />;
}
