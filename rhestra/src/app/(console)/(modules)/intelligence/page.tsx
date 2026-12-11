import type { Metadata } from "next";
import { IntelligenceView } from "./IntelligenceView";

export const metadata: Metadata = {
  title: "Rhestra Intelligence - read-only analyst agents",
  description: "Six deterministic agents read, explain and simulate; they cannot sign, move funds, invent attestations or override validators.",
  alternates: { canonical: "/intelligence" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <IntelligenceView />;
}
