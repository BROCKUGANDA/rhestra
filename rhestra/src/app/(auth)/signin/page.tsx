import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/AuthScreen";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to the RHESTRA console with your workspace account.",
  robots: { index: false, follow: false },
};

export default function SignInPage() {
  return <AuthScreen mode="signin" />;
}
