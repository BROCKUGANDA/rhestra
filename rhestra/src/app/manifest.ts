import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "RHESTRA - Commitment-Native Finance",
    short_name: "RHESTRA",
    description:
      "Programmable liquidity coordination for Cardano: commitments funded under explicit terms, settled through deterministic waterfalls.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#080B13",
    theme_color: "#080B13",
    categories: ["finance", "business", "productivity"],
    lang: "en",
    dir: "ltr",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "Exchange",
        short_name: "Exchange",
        description: "Fund open commitments",
        url: "/exchange",
      },
      {
        name: "Settlement Network",
        short_name: "Settlement",
        description: "Run settlement waterfalls",
        url: "/settlement",
      },
      {
        name: "Commitment Studio",
        short_name: "Studio",
        description: "Create a commitment",
        url: "/studio",
      },
    ],
  };
}
