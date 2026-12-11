import type { Metadata } from "next";
import { OverviewView } from "./OverviewView";

export const metadata: Metadata = {
  title: "Protocol Overview - Console",
  description:
    "Live commitment flow, liquidity reserves, settlement activity and the 3D commitment graph for the RHESTRA protocol.",
  alternates: { canonical: "/console" },
  robots: { index: false, follow: true },
};

export default function ConsoleOverviewPage() {
  return <OverviewView />;
}
