import type { ReactNode } from "react";
import { SiteNav, SiteFooter } from "@/components/site/SiteChrome";

/**
 * Public marketing chrome: navigation + footer around the landing and
 * informational pages. Deliberately distinct from the console shell so the
 * product surface and the narrative surface each get the right frame.
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <SiteNav />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
