import type { Metadata } from "next";
import { GraphView } from "./GraphView";

export const metadata: Metadata = {
  title: "Commitment Graph - financial relationships in 3D",
  description: "Linked obligations and dependencies as a living structure: drag, zoom, isolate funding paths, watch settlement flows.",
  alternates: { canonical: "/graph" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <GraphView />;
}
