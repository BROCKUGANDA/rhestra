"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  Button,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  SkeletonBlock,
  Tabs,
} from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, STATUS_META, formatDate } from "@/lib/protocol/format";
import { CATEGORY_LABEL, type Commitment } from "@/lib/protocol/types";

const GraphCanvas = dynamic(() => import("@/components/three/GraphCanvas"), {
  ssr: false,
  loading: () => <SkeletonBlock h={460} className="rounded-card" />,
});

const STATUS_HEX: Record<string, string> = {
  draft: "#99A3B5",
  published: "#6DE3FF",
  partially_funded: "#6DE3FF",
  funded: "#9B87FF",
  expired: "#FFB86B",
  settling: "#FFB86B",
  settled: "#8FF0D0",
  disputed: "#FF6B76",
  recovery: "#FF6B76",
  refunded: "#99A3B5",
};

export function GraphView() {
  const [tab, setTab] = useState("3d");
  const [sel3d, setSel3d] = useState<string | null>(null);
  const [sel2d, setSel2d] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<string | null>(null);

  return (
    <ModuleFrame>
      {(s) => {
        const graphCommitments = s.commitments.filter(
          (c) => c.graph.dependsOn.length > 0 || c.graph.blocks.length > 0
        );
        const sel = tab === "3d" ? sel3d : sel2d;
        const selCommitment = sel ? s.commitments.find((c) => c.id === sel) ?? null : null;

        /* 2D layered layout: roots on top, dependents below. */
        const roots = graphCommitments.filter((c) => c.graph.dependsOn.length === 0);
        const children = graphCommitments.filter((c) => c.graph.dependsOn.length > 0);
        const cols: Commitment[][] = [roots, children];
        const posById = new Map<string, { x: number; y: number }>();
        cols.forEach((col, ci) => {
          col.forEach((c, ri) => {
            posById.set(c.id, { x: 90 + ci * 250, y: 64 + ri * 104 });
          });
        });

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="graph" size={22} />}
              module="Commitment Graph"
              title="Financial relationships, visualized"
              lede="Linked obligations, funding allocations and dependencies. An installation commitment cannot settle until its required funding and authorized milestone conditions are satisfied - the graph makes that structure inspectable."
              actions={
                <Tabs
                  active={tab}
                  onChange={setTab}
                  tabs={[
                    { id: "3d", label: "3D structure" },
                    { id: "2d", label: "Dependencies" },
                  ]}
                />
              }
            />

            <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
              <Panel padding={false} className="overflow-hidden">
                {tab === "3d" ? (
                  <div className="h-[340px] sm:h-[440px] lg:h-[520px]">
                    <GraphCanvas
                      commitments={s.commitments}
                      pools={s.pools}
                      selectedId={sel3d}
                      onSelect={(id) => setSel3d(id)}
                      onHover={() => {}}
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto p-4">
                    <svg width={cols.length * 250 + 160} height={Math.max(1, Math.max(...cols.map((c) => c.length)) * 104 + 90)}>
                      {/* edges */}
                      {graphCommitments.flatMap((c) =>
                        c.graph.dependsOn.map((dep) => {
                          const a = posById.get(dep);
                          const b = posById.get(c.id);
                          if (!a || !b) return null;
                          const active = sel === dep || sel === c.id;
                          return (
                            <path
                              key={`${dep}-${c.id}`}
                              d={`M ${a.x + 66} ${a.y + 22} C ${a.x + 150} ${a.y + 22}, ${b.x - 60} ${b.y + 22}, ${b.x - 8} ${b.y + 22}`}
                              fill="none"
                              stroke={active ? "#E8EAF2" : "#6DE3FF"}
                              strokeOpacity={active ? 0.95 : 0.4}
                              strokeWidth={active ? 2 : 1.3}
                              className={active ? "flow-path" : ""}
                            />
                          );
                        })
                      )}
                      {/* nodes */}
                      {graphCommitments.map((c) => {
                        const p = posById.get(c.id)!;
                        const color = STATUS_HEX[c.status];
                        const active = sel === c.id;
                        return (
                          <g
                            key={c.id}
                            transform={`translate(${p.x},${p.y})`}
                            onClick={() => setSel2d(c.id)}
                            className="cursor-pointer"
                          >
                            <rect
                              width={132}
                              height={44}
                              rx={10}
                              fill={active ? "rgba(155,135,255,0.14)" : "rgba(32,43,58,0.55)"}
                              stroke={active ? color : "rgba(153,163,181,0.24)"}
                              strokeWidth={active ? 1.6 : 1}
                            />
                            <circle cx={14} cy={22} r={5} fill={color} />
                            <text x={26} y={18} fill="#99A3B5" fontSize={8.5} className="num">
                              {c.id}
                            </text>
                            <text x={26} y={31} fill="#E8EAF2" fontSize={9.5}>
                              {c.title.length > 21 ? `${c.title.slice(0, 21)}…` : c.title}
                            </text>
                          </g>
                        );
                      })}
                      <text x={16} y={20} fill="#99A3B5" fontSize={9} letterSpacing="1.5">
                        SETTLED FOUNDATIONS
                      </text>
                      <text x={16 + 250} y={20} fill="#99A3B5" fontSize={9} letterSpacing="1.5">
                        DEPENDENT OBLIGATIONS
                      </text>
                    </svg>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-hairline px-5 py-3">
                  {Object.entries(STATUS_META).map(([k, m]) => (
                    <span key={k} className="flex items-center gap-1.5 text-2xs text-mist">
                      <span className="h-2 w-2 rounded-full" style={{ background: STATUS_HEX[k] }} />
                      {m.label}
                    </span>
                  ))}
                </div>
              </Panel>

              {/* Inspector */}
              <div className="space-y-4">
                <Panel>
                  <SectionHeading
                    title={tab === "3d" ? "Graph controls" : "Dependency view"}
                    note={
                      tab === "3d"
                        ? "Drag to rotate, scroll to zoom, click a node to isolate its funding path. Settlements animate as flows through the graph."
                        : "Left: settled foundations. Right: obligations gated by their dependencies."
                    }
                  />
                  {tab === "3d" ? (
                    <ul className="space-y-2 text-xs leading-relaxed text-mist">
                      <li>· Node size scales with commitment target</li>
                      <li>· Colour follows protocol state, not decoration</li>
                      <li>· Wireframe icosahedra are liquidity pools in orbit</li>
                      <li>· Amber particles are settlement flows in transit</li>
                      <li>· Click empty space to release the isolation</li>
                    </ul>
                  ) : (
                    <ul className="space-y-2 text-xs leading-relaxed text-mist">
                      <li>· Edges inherit colour when isolated</li>
                      <li>· Animated dashes mark the selected funding path</li>
                      <li>· Click any node to inspect terms</li>
                    </ul>
                  )}
                </Panel>

                {selCommitment ? (
                  <Panel>
                    <SectionHeading title={selCommitment.id} note={selCommitment.title} />
                    <KV k="Organization" v={selCommitment.orgName} mono={false} />
                    <KV k="Type" v={CATEGORY_LABEL[selCommitment.category]} mono={false} />
                    <KV k="Status" v={<Badge tone={STATUS_META[selCommitment.status].tone}>{STATUS_META[selCommitment.status].label}</Badge>} mono={false} />
                    <KV k="Target" v={formatAsset(selCommitment.targetAmount, selCommitment.asset, { compact: true })} />
                    <KV k="Maturity" v={formatDate(selCommitment.maturityAt)} />
                    <KV k="Depends on" v={selCommitment.graph.dependsOn.join(", ") || "none"} />
                    <KV k="Blocks" v={selCommitment.graph.blocks.join(", ") || "none"} />
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setDrawer(selCommitment.id)}>
                        Open full detail
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => (tab === "3d" ? setSel3d(null) : setSel2d(null))}>
                        Release isolation
                      </Button>
                    </div>
                  </Panel>
                ) : (
                  <Panel>
                    <SectionHeading title="Inspector" note="Select a node to inspect its financial relationships." />
                    <p className="text-xs leading-relaxed text-mist">
                      The graph is the protocol's composition story: independent funding, maturity and
                      settlement per obligation, exposed together as one capital requirement.
                    </p>
                  </Panel>
                )}
              </div>
            </div>

            <CommitmentDetailDrawer commitmentId={drawer} onClose={() => setDrawer(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}
