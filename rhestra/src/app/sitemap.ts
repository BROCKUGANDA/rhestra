import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

const lastModified = new Date();

export default function sitemap(): MetadataRoute.Sitemap {
  const app = [
    { path: "/", priority: 1.0, freq: "daily" as const },
    { path: "/exchange", priority: 0.9, freq: "hourly" as const },
    { path: "/graph", priority: 0.7, freq: "daily" as const },
    { path: "/settlement", priority: 0.8, freq: "hourly" as const },
    { path: "/liquidity", priority: 0.8, freq: "daily" as const },
    { path: "/capital", priority: 0.7, freq: "daily" as const },
    { path: "/risk", priority: 0.7, freq: "daily" as const },
    { path: "/evidence", priority: 0.7, freq: "hourly" as const },
    { path: "/studio", priority: 0.6, freq: "weekly" as const },
    { path: "/treasury", priority: 0.6, freq: "daily" as const },
    { path: "/intelligence", priority: 0.6, freq: "daily" as const },
    { path: "/developers", priority: 0.5, freq: "weekly" as const },
    { path: "/governance", priority: 0.5, freq: "weekly" as const },
    { path: "/billing", priority: 0.5, freq: "weekly" as const },
  ];
  const support = [
    { path: "/faq", priority: 0.8, freq: "monthly" as const },
    { path: "/legal/terms", priority: 0.4, freq: "yearly" as const },
    { path: "/legal/privacy", priority: 0.4, freq: "yearly" as const },
    { path: "/legal/cookies", priority: 0.3, freq: "yearly" as const },
    { path: "/legal/disclosures", priority: 0.5, freq: "monthly" as const },
  ];
  return [...app, ...support].map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified,
    changeFrequency: r.freq,
    priority: r.priority,
  }));
}
