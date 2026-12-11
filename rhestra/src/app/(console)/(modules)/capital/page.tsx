import type { Metadata } from "next";
import { CapitalDeskView } from "./CapitalView";

export const metadata: Metadata = {
  title: "Capital Desk - provider portfolios and returns",
  description: "Reservation lifecycle, exposure by obligation type, realized yield and recovery history for every provider.",
  alternates: { canonical: "/capital" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <CapitalDeskView />;
}
