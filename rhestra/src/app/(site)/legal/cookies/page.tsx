import type { Metadata } from "next";
import { Panel, KV } from "@/components/primitives/ui";
import { JsonLdScript } from "@/components/seo/JsonLdScript";
import { buildBreadcrumbJsonLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Cookie Notice",
  description: "The only cookie RHESTRA sets is your signed session cookie. No advertising or analytics trackers are used.",
  alternates: { canonical: "/legal/cookies" },
};

export default function CookiesPage() {
  return (
    <Panel>
      {JsonLdScript({ value: buildBreadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Cookie Notice", path: "/legal/cookies" }]) })}
      <h1 className="font-display text-[24px] font-semibold text-porcelain">Cookie Notice</h1>
      <p className="mt-2 text-xs text-mist">Effective 10 December 2025 · Version 1.0</p>
      <div className="mt-6 space-y-4 text-[14px] leading-relaxed text-mist">
        <p>
          RHESTRA sets exactly one cookie, and no third-party tracking cookies of any kind.
        </p>
        <KV k="rhestra_session" v="Identity cookie: signed JSON (role, organization, label, optional billing email, expiry) + HMAC-SHA256 signature." mono={false} />
        <KV k="Purpose" v="Authentication and role-based access control. Without it you are a read-only visitor." mono={false} />
        <KV k="Duration" v="8 hours, or immediate removal on sign-out." mono={false} />
        <KV k="Flags" v="HttpOnly, SameSite=Lax, Secure in production." mono={false} />
        <p className="mt-4">
          Interface preferences (sound cues, haptics, wallet connection, failure-simulation mode)
          are stored in your browser's localStorage under "rhestra.prefs" and never leave your
          device. Clearing site data removes them.
        </p>
        <p>
          Because there are no tracking or advertising cookies, there is no consent banner: the
          single functional cookie is required for signed-in operation, and declining it simply
          means browsing as a visitor.
        </p>
      </div>
    </Panel>
  );
}
