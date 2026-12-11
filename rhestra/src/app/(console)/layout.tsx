import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

/**
 * Console chrome: every authenticated/readable workspace surface renders
 * inside the RHESTRA operational shell (sidebar, ticker, wallet, identity).
 */
export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
