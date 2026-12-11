import type { Metadata } from "next";
import { TreasuryView } from "./TreasuryView";

export const metadata: Metadata = {
  title: "Treasury Console - obligations and runway",
  description: "Organizational capital, collateral locked, settlement calendar and an 8-week repayment forecast per organization.",
  alternates: { canonical: "/treasury" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <TreasuryView />;
}
