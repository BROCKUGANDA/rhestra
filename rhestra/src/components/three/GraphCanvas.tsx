"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Commitment, Pool } from "@/lib/protocol/types";

/**
 * The living 3D Commitment Graph.
 *
 * A luminous commitment structure at the centre, liquidity pools in orbit,
 * commitments connected through dependency pathways, and settlement events
 * animated as flows through the graph. Drag to rotate, scroll to zoom,
 * click to inspect, hover to reveal terms. 3D is an enhancement to real
 * protocol data - every node maps to a live commitment record.
 */

const STATUS_COLOR: Record<string, string> = {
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

function nodeRadius(c: Commitment): number {
  const ada = c.targetAmount / 1_000_000_000; // thousands of ADA
  return 0.45 + Math.min(1.15, Math.sqrt(ada) * 0.05);
}

interface NodeSpec {
  commitment: Commitment;
  position: [number, number, number];
}

function layout(commitments: Commitment[]): { nodes: NodeSpec[]; center: [number, number, number] } {
  const live = commitments.filter((c) => !["settled", "refunded"].includes(c.status));
  const archived = commitments.filter((c) => ["settled", "refunded"].includes(c.status));
  const nodes: NodeSpec[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const R = 5;
  live.forEach((c, i) => {
    const y = -8.2 + (i / Math.max(1, live.length - 1)) * 16.4;
    const r = 3.9 + 1.7 * Math.abs(Math.sin(i * 1.7));
    const a = i * golden * 2.1;
    nodes.push({ commitment: c, position: [Math.cos(a) * r, y, Math.sin(a) * r] });
  });
  archived.forEach((c, i) => {
    const a = (i / Math.max(1, archived.length)) * Math.PI * 2 + 1.3;
    nodes.push({ commitment: c, position: [Math.cos(a) * (R + 1.6), -5.2 + (i % 3) * 5.2, Math.sin(a) * (R + 1.6)] });
  });
  return { nodes, center: [0, 0, 0] };
}

function CommitmentNode({
  spec,
  selected,
  dimmed,
  onSelect,
  onHover,
}: {
  spec: NodeSpec;
  selected: boolean;
  dimmed: boolean;
  onSelect: (id: string) => void;
  onHover: (c: Commitment | null, screen: { x: number; y: number } | null) => void;
}) {
  const ref = useRef<THREE.Group>(null);
  const color = STATUS_COLOR[spec.commitment.status] ?? "#99A3B5";
  const r = nodeRadius(spec.commitment);
  const floatPhase = useMemo(() => Math.random() * Math.PI * 2, []);

  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime;
    ref.current.position.y = spec.position[1] + Math.sin(t * 0.6 + floatPhase) * 0.14;
    if (selected) {
      ref.current.scale.setScalar(1 + Math.sin(t * 2.4) * 0.045);
    } else {
      ref.current.scale.setScalar(1);
    }
  });

  return (
    <group ref={ref} position={spec.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelect(spec.commitment.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(spec.commitment, { x: e.clientX ?? 0, y: e.clientY ?? 0 });
        }}
        onPointerOut={() => onHover(null, null)}
      >
        <sphereGeometry args={[r, 28, 28]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={selected ? 1.5 : dimmed ? 0.12 : 0.55}
          transparent
          opacity={dimmed ? 0.25 : 0.92}
          roughness={0.35}
          metalness={0.1}
        />
      </mesh>
      {/* commitment core glow */}
      <mesh scale={r * 1.35}>
        <sphereGeometry args={[1, 16, 16]} />
        <meshBasicMaterial color={color} transparent opacity={selected ? 0.16 : dimmed ? 0.03 : 0.07} />
      </mesh>
    </group>
  );
}

function Edge({
  a,
  b,
  color,
  dimmed,
}: {
  a: [number, number, number];
  b: [number, number, number];
  color: string;
  dimmed: boolean;
}) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...a),
      new THREE.Vector3(...b),
    ]);
    return g;
  }, [a, b]);
  return (
    <primitive
      object={new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: dimmed ? 0.06 : 0.34 }))}
    />
  );
}

function SettlementFlow({
  from,
  to,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  color: string;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const t = useRef(0);
  useFrame((_, delta) => {
    t.current = (t.current + delta * 0.5) % 1;
    if (!ref.current) return;
    const p = new THREE.Vector3(
      from[0] + (to[0] - from[0]) * t.current,
      from[1] + (to[1] - from[1]) * t.current,
      from[2] + (to[2] - from[2]) * t.current
    );
    ref.current.position.copy(p);
  });
  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.16, 10, 10]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

function PoolOrb({
  pool,
  angle,
  radius,
}: {
  pool: Pool;
  angle: number;
  radius: number;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime * 0.12 + angle;
    ref.current.position.set(Math.cos(t) * radius, 0.6 * Math.sin(t * 1.4), Math.sin(t) * radius);
  });
  const color = pool.asset === "ada" ? "#6DE3FF" : "#9B87FF";
  const size = 0.9 + (pool.deposited / 8_000_000_000_000) * 0.9;
  return (
    <group ref={ref}>
      <mesh
        onPointerOver={(e) => e.stopPropagation()}
        scale={1}
      >
        <icosahedronGeometry args={[size, 1]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.5}
          wireframe
          transparent
          opacity={0.6}
        />
      </mesh>
    </group>
  );
}

/**
 * Frames the graph to the *actual* canvas aspect on mount/resize.
 * The graph is laid out as a tall tower (live nodes span y ±8.2 over a
 * ~5.6 horizontal radius; pools orbit at radius <= 8.2) so its projected
 * extents are ~±9.0 wide / ±10.6 tall at the target plane — near-square,
 * which fills both dimensions of the tall overview panel instead of
 * leaving empty bands above/below a wide disc. Distance is the larger of
 * the width/height fits (92% fill; remainder is margin so nothing sits on
 * the edge). Direction is preserved so user orbiting / autoRotate azimuth
 * is not reset on resize — only the radius changes. Pool orbs orbit well
 * inside the computed distance, so a front-passing orb is not magnified
 * into a clipped dome at the frame edge.
 */
function ResponsiveCamera() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useEffect(() => {
    const perspective = camera as THREE.PerspectiveCamera;
    const fov = perspective.fov ?? 42;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const aspect = size.width / Math.max(1, size.height);
    const dForHeight = 10.6 / 0.92 / tanHalf;
    const dForWidth = 9 / 0.92 / (tanHalf * aspect);
    const distance = THREE.MathUtils.clamp(Math.max(dForHeight, dForWidth), 24, 120);
    const dir =
      camera.position.lengthSq() > 0.01
        ? camera.position.clone().normalize()
        : new THREE.Vector3(1, 0.82, 1).normalize();
    camera.position.copy(dir.multiplyScalar(distance));
    camera.lookAt(0, 0, 0);
    perspective.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  return null;
}

function Scene({
  commitments,
  pools,
  selectedId,
  onSelect,
  onHover,
}: {
  commitments: Commitment[];
  pools: Pool[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (c: Commitment | null, screen: { x: number; y: number } | null) => void;
}) {
  const { nodes } = useMemo(() => layout(commitments), [commitments]);
  const positionOf = useMemo(() => {
    const m = new Map<string, [number, number, number]>();
    nodes.forEach((n) => m.set(n.commitment.id, n.position));
    return m;
  }, [nodes]);
  const settling = commitments.filter((c) => c.status === "settling");

  return (
    <>
      <color attach="background" args={["#080B13"]} />
      <ambientLight intensity={0.5} />
      <pointLight position={[10, 12, 8]} intensity={60} color="#9B87FF" />
      <pointLight position={[-12, -6, -6]} intensity={30} color="#6DE3FF" />

      {/* central commitment structure */}
      <mesh>
        <octahedronGeometry args={[1.5, 0]} />
        <meshStandardMaterial
          color="#E8EAF2"
          emissive="#9B87FF"
          emissiveIntensity={0.8}
          wireframe
          transparent
          opacity={0.75}
        />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.55, 20, 20]} />
        <meshBasicMaterial color="#E8EAF2" />
      </mesh>

      {nodes.map((n) => {
        const isSel = selectedId === n.commitment.id;
        const dimmed = selectedId !== null && !isSel;
        return (
          <CommitmentNode
            key={n.commitment.id}
            spec={n}
            selected={isSel}
            dimmed={dimmed}
            onSelect={(id) => onSelect(selectedId === id ? null : id)}
            onHover={onHover}
          />
        );
      })}

      {/* dependency edges */}
      {commitments.map((c) =>
        c.graph.dependsOn
          .map((dep) => ({ dep, pos: positionOf.get(dep) }))
          .filter((x): x is { dep: string; pos: [number, number, number] } => Boolean(x.pos))
          .map(({ dep, pos }) => {
            const mine = positionOf.get(c.id)!;
            const involved = selectedId === c.id || selectedId === dep;
            return (
              <Edge
                key={`${dep}->${c.id}`}
                a={pos}
                b={mine}
                color={involved ? "#E8EAF2" : "#6DE3FF"}
                dimmed={selectedId !== null && !involved}
              />
            );
          })
      )}

      {pools.map((p, i) => (
        <PoolOrb key={p.id} pool={p} angle={(i / Math.max(1, pools.length)) * Math.PI * 2} radius={6.8 + i * 0.7} />
      ))}

      {settling.map((c) => {
        const target = positionOf.get(c.id);
        if (!target) return null;
        const from: [number, number, number] = [Math.cos(0.8) * 7.8, 0.6, Math.sin(0.8) * 7.8];
        return <SettlementFlow key={c.id} from={from} to={target} color="#FFB86B" />;
      })}

      <ResponsiveCamera />
      <OrbitControls
        enablePan={false}
        minDistance={7}
        maxDistance={125}
        autoRotate
        autoRotateSpeed={0.5}
        maxPolarAngle={Math.PI * 0.92}
        minPolarAngle={Math.PI * 0.08}
      />
    </>
  );
}

export default function GraphCanvas({
  commitments,
  pools,
  selectedId,
  onSelect,
  onHover,
}: {
  commitments: Commitment[];
  pools: Pool[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (c: Commitment | null, screen: { x: number; y: number } | null) => void;
}) {
  return (
    <div className="relative h-full w-full min-h-0">
      <Canvas
        camera={{ position: [16, 13, 16], fov: 42 }}
        dpr={[1, 1.75]}
        gl={{ antialias: true, alpha: false }}
        onPointerMissed={() => onSelect(null)}
      >
        <Scene
          commitments={commitments}
          pools={pools}
          selectedId={selectedId}
          onSelect={onSelect}
          onHover={onHover}
        />
      </Canvas>
    </div>
  );
}
