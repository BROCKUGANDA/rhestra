import type { MetadataRoute } from "next";

import { PUBLIC_ROUTES, SITE_LASTMODIFIED } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/**
 * Public routes only (see PUBLIC_ROUTES in lib/seo.ts). Authenticated
 * console/auth surfaces and /api/* are deliberately excluded: they carry
 * noindex metadata and are disallowed in robots.txt. lastmod is the fixed
 * content date, not build time.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_ROUTES.map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified: SITE_LASTMODIFIED,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
