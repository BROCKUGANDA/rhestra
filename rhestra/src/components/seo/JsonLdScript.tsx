import React from "react";

import { serializeJsonLd } from "@/lib/seo";

/** Renders one application/ld+json block from a lib/seo.ts builder value. */
export function JsonLdScript({ value }: { value: unknown }) {
  return React.createElement("script", {
    type: "application/ld+json",
    dangerouslySetInnerHTML: { __html: serializeJsonLd(value) },
  });
}
