import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { config } from "@/server/config";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to the RHESTRA console with your workspace account.",
  robots: { index: false, follow: true },
};

export default function SignInPage() {
  return <AuthScreen mode="signin" demoLoginEnabled={config.demoLoginEnabled} />;
}
