import type { MetadataRoute } from "next";

import { AI_CRAWLERS, PRIVATE_PATHS } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/**
 * Public surface is crawlable; API and authenticated console/auth areas are
 * disallowed (they also carry noindex metadata). AI/answer-engine crawlers
 * get the same public-only access.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", ...PRIVATE_PATHS],
      },
      {
        userAgent: [...AI_CRAWLERS],
        allow: "/",
        disallow: ["/api/", ...PRIVATE_PATHS],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
