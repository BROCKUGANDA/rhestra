import type { Metadata } from "next";
import { DevelopersView } from "./DevelopersView";

export const metadata: Metadata = {
  title: "Developer Gateway - APIs, SDKs, webhooks, blueprint",
  description: "Typed adapter seam (SettlementProvider, PaymentProvider), OpenAPI spec, signed webhooks and the validator blueprint.",
  alternates: { canonical: "/developers" },
};

export default function Page() {
  return <DevelopersView />;
}
