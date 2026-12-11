import type { Metadata } from "next";
import { BillingView } from "./BillingView";

export const metadata: Metadata = {
  title: "Billing - plans and invoices",
  description:
    "Professional and Business workspace subscriptions for RHESTRA, billed through the payment provider seam (Paystack or the disclosed sandbox provider).",
  alternates: { canonical: "/billing" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <BillingView />;
}
