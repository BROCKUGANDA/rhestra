import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppStateProvider } from "@/lib/client/store";
import { ToastHost } from "@/components/primitives/ToastHost";
import { getChain, getState } from "@/server/store";
import { readSessionFromCookies } from "@/server/session";
import { SITE_URL } from "@/lib/site";
import { PROTOCOL_VERSION } from "@/lib/protocol/types";

// Server-fetched initial state: every route renders real protocol content
// in its SSR HTML (indexable, no loading flash), while client components
// hydrate against the same snapshot.
async function getServerInitials() {
  const s = getState();
  const snapshot = {
    chain: getChain().snapshot(),
    params: s.params,
    commitments: s.commitments,
    pools: s.pools,
    reservations: s.reservations,
    organizations: s.organizations,
    events: s.events.slice(0, 80),
    serverTime: Date.now(),
  };
  const session = await readSessionFromCookies();
  return { snapshot, session };
}

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "RHESTRA - Commitment-Native Finance on Cardano",
    template: "%s · RHESTRA",
  },
  description:
    "RHESTRA is a programmable liquidity coordination protocol that transforms time-bound financial commitments into reusable, composable on-chain liquidity: explicit terms, deterministic settlement waterfalls, validator-enforced transitions.",
  keywords: [
    "Cardano",
    "DeFi",
    "commitment-native finance",
    "liquidity protocol",
    "settlement waterfall",
    "Aiken",
    "preprod",
    "invoice financing",
    "treasury",
    "RHESTRA",
  ],
  authors: [{ name: "RHESTRA Protocol" }],
  creator: "RHESTRA Protocol",
  publisher: "RHESTRA Protocol",
  applicationName: "RHESTRA",
  category: "finance",
  formatDetection: { telephone: false, email: false, address: false },
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "RHESTRA",
    locale: "en_US",
    url: SITE_URL,
    title: "RHESTRA - Commitment-Native Finance on Cardano",
    description:
      "Capital has a destination. Liquidity has a purpose. Deterministic settlement waterfalls for time-bound financial commitments, enforced by validators - never by an interface.",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "RHESTRA - commitment-native finance on Cardano",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "RHESTRA - Commitment-Native Finance on Cardano",
    description:
      "Programmable liquidity coordination: commitments funded under explicit terms, settled through deterministic waterfalls.",
    images: ["/og.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  // Geo metadata: the protocol's operating base (Africa-to-global).
  other: {
    "geo.region": "KE-01",
    "geo.placename": "Nairobi",
    "geo.position": "-1.286389;36.817223",
    ICBM: "-1.286389, 36.817223",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "RHESTRA",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#080B13",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Organization + WebSite structured data (SEO/AEO grounding). */
function OrganizationJsonLd() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "RHESTRA",
        url: SITE_URL,
        logo: `${SITE_URL}/icon-512.png`,
        description:
          "RHESTRA is a programmable liquidity coordination protocol for Cardano: commitment objects, liquidity reservations, deterministic settlement waterfalls and an evidence and attestation registry.",
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "customer support",
          email: "legal@rhestra.example",
          areaServed: "Worldwide",
        },
        areaServed: ["Africa", "Global"],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: "RHESTRA",
        publisher: { "@id": `${SITE_URL}/#organization` },
        inLanguage: "en",
      },
      {
        "@type": "SoftwareApplication",
        name: "RHESTRA",
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        softwareVersion: PROTOCOL_VERSION,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
    />
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const initials = await getServerInitials();
  return (
    <html lang="en">
      <body>
        <AppStateProvider initialSnapshot={initials.snapshot} initialSession={initials.session}>
          {children}
          <ToastHost />
        </AppStateProvider>
        <OrganizationJsonLd />
      </body>
    </html>
  );
}
