import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { FAQS } from "@/lib/faq-data";
import {
  AI_CRAWLERS,
  PRIVATE_PATHS,
  PUBLIC_ROUTES,
  SITE_LASTMODIFIED,
  buildBreadcrumbJsonLd,
  buildFaqPageJsonLd,
  buildSiteGraphJsonLd,
  serializeJsonLd,
} from "@/lib/seo";
import { SITE_URL } from "@/lib/site";

const LT = String.fromCharCode(60); // avoid a literal less-than in this file

describe("site @graph JSON-LD", () => {
  const graph = JSON.parse(serializeJsonLd(buildSiteGraphJsonLd("0.0.0-test"))) as {
    "@context": string;
    "@graph": Record<string, unknown>[];
  };
  const types = graph["@graph"].map((n) => n["@type"]);

  it("parses as JSON with Organization, WebSite and SoftwareApplication", () => {
    expect(graph["@context"]).toBe("https://schema.org");
    expect(types).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
  });

  it("keeps honest fields only: no fabricated price offer; sameAs is the verified public repo", () => {
    const [org, site, app] = graph["@graph"];
    expect(org?.["sameAs"]).toContain("https://github.com/BROCKUGANDA/rhestra");
    expect(app).not.toHaveProperty("offers");
    expect(app["applicationCategory"]).toBe("FinanceApplication");
    expect(app["operatingSystem"]).toBe("Web");
    expect(site["publisher"]).toEqual({ "@id": `${SITE_URL}/#organization` });
  });

  it("has no SearchAction without a real search endpoint", () => {
    expect(JSON.stringify(graph)).not.toContain("SearchAction");
  });
});

describe("serializeJsonLd", () => {
  it("escapes embedded markup so a script block cannot be closed early", () => {
    const payload = { text: `${LT}/script>${LT}script>alert(1)` };
    const serialized = serializeJsonLd(payload);
    expect(serialized).not.toContain(LT);
    expect(JSON.parse(serialized)).toEqual(payload);
  });
});

describe("FAQPage + BreadcrumbList builders", () => {
  it("builds FAQPage from the same FAQS data the page renders", () => {
    const faq = buildFaqPageJsonLd(FAQS) as {
      "@type": string;
      mainEntity: { name: string; acceptedAnswer: { text: string } }[];
    };
    expect(faq["@type"]).toBe("FAQPage");
    expect(faq.mainEntity).toHaveLength(FAQS.length);
    expect(faq.mainEntity.map((q) => q.name)).toEqual(FAQS.map((f) => f.q));
    expect(faq.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(FAQS.map((f) => f.a));
  });

  it("builds an ordered BreadcrumbList with absolute items", () => {
    const crumbs = buildBreadcrumbJsonLd([
      { name: "Home", path: "/" },
      { name: "FAQ", path: "/faq" },
    ]) as { "@type": string; itemListElement: { position: number; item: string }[] };
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    expect(crumbs.itemListElement.map((i) => i.position)).toEqual([1, 2]);
    expect(crumbs.itemListElement[1]?.item).toBe(`${SITE_URL}/faq`);
  });
});

describe("sitemap", () => {
  const entries = sitemap();

  it("includes every core public route", () => {
    const urls = entries.map((e) => e.url);
    for (const r of PUBLIC_ROUTES) expect(urls).toContain(`${SITE_URL}${r.path}`);
    expect(urls).toContain(`${SITE_URL}/`);
    expect(urls).toContain(`${SITE_URL}/faq`);
    expect(urls).toContain(`${SITE_URL}/legal/terms`);
  });

  it("excludes /api and every private console/auth path", () => {
    const paths = entries.map((e) => new URL(e.url).pathname);
    expect(paths.some((p) => p.startsWith("/api"))).toBe(false);
    for (const p of PRIVATE_PATHS) expect(paths).not.toContain(p);
  });

  it("uses the fixed content date as lastmod, not build time", () => {
    for (const e of entries) expect(e.lastModified).toBe(SITE_LASTMODIFIED);
  });
});

describe("robots", () => {
  const out = robots();
  const rules = Array.isArray(out.rules) ? out.rules : [out.rules];
  const disallowed = rules.flatMap((r) =>
    r.disallow === undefined ? [] : Array.isArray(r.disallow) ? r.disallow : [r.disallow],
  );

  it("disallows /api/ and private surfaces while allowing the public web", () => {
    expect(disallowed).toContain("/api/");
    for (const p of PRIVATE_PATHS) expect(disallowed).toContain(p);
    expect(rules[0]?.allow).toContain("/");
  });

  it("points at the sitemap and grants AI crawlers public-only access", () => {
    expect(out.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    const aiRule = rules.find((r) =>
      (Array.isArray(r.userAgent) ? r.userAgent : [r.userAgent]).some((ua) =>
        AI_CRAWLERS.includes(String(ua)),
      ),
    );
    expect(aiRule).toBeDefined();
    expect(aiRule?.allow).toContain("/");
  });
});

describe("llms.txt", () => {
  const text = readFileSync(resolve(__dirname, "../public/llms.txt"), "utf8");

  it("follows llms.txt conventions with honest preprod status", () => {
    expect(text.startsWith("# RHESTRA")).toBe(true);
    expect(text).toContain("> RHESTRA is a programmable liquidity coordination protocol");
    expect(text).toContain("/faq");
    expect(text.toLowerCase()).toContain("unaudited");
    expect(text.toLowerCase()).toContain("preprod");
    expect(text).toContain("/api/openapi");
  });
});
