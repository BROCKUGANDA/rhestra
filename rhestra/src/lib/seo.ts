import type { Metadata, MetadataRoute } from "next";

import type { FaqEntry } from "@/lib/faq-data";
import { SITE_URL, absoluteUrl } from "@/lib/site";

/**
 * SEO/GEO support: route inventories, indexing policy and JSON-LD builders.
 *
 * Indexing policy (deliberate):
 * - Public marketing/legal surface ("/", "/faq", "/legal/*"): indexable,
 *   listed in the sitemap, described by structured data.
 * - Authenticated console surface ("/console" and the module desks) and the
 *   auth screens: `noindex, follow`. These are signed-in workspace tools
 *   backed by session state; indexing their shells would surface empty or
 *   identity-shaped pages in search results. Staying crawlable (`follow`)
 *   lets links to public pages be discovered. They are excluded from the
 *   sitemap and disallowed in robots.txt as defence in depth.
 * - "/api/*": disallowed in robots.txt; never sitemapped.
 *
 * Honesty constraints: no SearchAction (there is no public search endpoint),
 * and no SoftwareApplication offer/price (paid plans exist alongside free
 * use, so a single price would misdescribe the product). Organization.sameAs
 * lists only the verified public repository.
 */

/** Fixed content date: 10 December 2025, the effective date stated in the
 * copy of every legal page (terms/privacy/cookies/disclosures, v1.0) and the
 * legal layout sidebar. Used as the sitemap lastmod for every public route
 * instead of build time, so crawlers are not told pages changed on every
 * deploy. Bump only when public copy actually changes. */
export const SITE_LASTMODIFIED = "2025-12-10";

/** Robots directive for authenticated/auth surfaces. */
export const NOINDEX_FOLLOW: Metadata["robots"] = { index: false, follow: true };

export interface RouteOpenGraphInput {
  path: string;
  title: string;
  description: string;
  /** 1200x630 card under public/, e.g. "/og-exchange.png". */
  image: string;
  imageAlt: string;
}

/**
 * Per-route Open Graph/Twitter block: canonical og:url plus the route's
 * branded 1200x630 card (scripts/gen_og_routes.py). Console routes keep
 * NOINDEX_FOLLOW - these tags only improve link previews when a signed-in
 * URL is shared; they do not make the route indexable.
 */
export function buildRouteOpenGraph({ path, title, description, image, imageAlt }: RouteOpenGraphInput) {
  const url = absoluteUrl(path);
  return {
    openGraph: {
      type: "website" as const,
      siteName: "RHESTRA",
      locale: "en_US",
      url,
      title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: imageAlt }],
    },
    twitter: {
      card: "summary_large_image" as const,
      title,
      description,
      images: [image],
    },
  };
}

export interface PublicRoute {
  path: string;
  priority: number;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
}

/** The complete public, indexable route set served at the site root. */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { path: "/", priority: 1.0, changeFrequency: "daily" },
  { path: "/faq", priority: 0.8, changeFrequency: "monthly" },
  { path: "/legal/disclosures", priority: 0.5, changeFrequency: "monthly" },
  { path: "/legal/terms", priority: 0.4, changeFrequency: "yearly" },
  { path: "/legal/privacy", priority: 0.4, changeFrequency: "yearly" },
  { path: "/legal/cookies", priority: 0.3, changeFrequency: "yearly" },
];

/** Authenticated/auth route prefixes kept out of indexes and the sitemap. */
export const PRIVATE_PATHS: readonly string[] = [
  "/console",
  "/exchange",
  "/graph",
  "/settlement",
  "/liquidity",
  "/capital",
  "/risk",
  "/evidence",
  "/studio",
  "/treasury",
  "/intelligence",
  "/developers",
  "/governance",
  "/billing",
  "/signin",
  "/signup",
];

/** AI/answer-engine crawlers welcomed on the public surface only. */
export const AI_CRAWLERS: readonly string[] = [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
];

/** Serialize a JSON-LD value for safe inline embedding: escape every
 * less-than sign as its unicode escape so embedded markup can never close
 * the host script element early. */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replaceAll(String.fromCharCode(60), "\\u003c");
}

export function buildFaqPageJsonLd(faqs: readonly FaqEntry[]): Record<string, unknown> {
  return {
    "@type": "FAQPage",
    "@id": absoluteUrl("/faq") + "#faq",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

export interface BreadcrumbItem { name: string; path: string; }

export function buildBreadcrumbJsonLd(items: readonly BreadcrumbItem[]): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

export function buildSiteGraphJsonLd(protocolVersion: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": SITE_URL + "/#organization",
        name: "RHESTRA",
        url: SITE_URL,
        sameAs: ["https://github.com/BROCKUGANDA/rhestra"],
        logo: {
          "@type": "ImageObject",
          url: absoluteUrl("/icon-512.png"),
          width: 512,
          height: 512,
        },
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
        "@id": SITE_URL + "/#website",
        url: SITE_URL,
        name: "RHESTRA",
        publisher: { "@id": SITE_URL + "/#organization" },
        inLanguage: "en",
      },
      {
        "@type": "SoftwareApplication",
        "@id": SITE_URL + "/#application",
        name: "RHESTRA",
        url: SITE_URL,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        softwareVersion: protocolVersion,
        publisher: { "@id": SITE_URL + "/#organization" },
      },
    ],
  };
}
