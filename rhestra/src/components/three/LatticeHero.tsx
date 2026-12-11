"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

/**
 * The Commitment Lattice - RHESTRA's landing signature.
 *
 * 150 nodes on a fibonacci sphere stand for outstanding commitments; edges
 * connect each node to its two nearest neighbours (dependency pathways);
 * glowing pulses travel the edges like settlements moving through the
 * waterfall. The lattice reacts to the pointer: nodes flare near the cursor
 * and the whole structure parallax-tilts. No template assets - geometry,
 * shader and choreography are built for this protocol.
 */

const VIOLET = new THREE.Color("#9B87FF");
const ION = new THREE.Color("#6DE3FF");
const GLACIER = new THREE.Color("#8FF0D0");
const PORCELAIN = new THREE.Color("#E8EAF2");

const NODE_COUNT = 150;
const SPHERE_R = 4.7;
const PULSE_COUNT = 12;

interface NodeData {
  pos: THREE.Vector3;
  phase: number;
}

function buildNodes(): NodeData[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const nodes: NodeData[] = [];
  for (let i = 0; i < NODE_COUNT; i += 1) {
    const y = 1 - (i / (NODE_COUNT - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * golden;
    const jitter = 0.84 + ((i * 2654435761) % 1000) / 1000 * 0.16;
    nodes.push({
      pos: new THREE.Vector3(
        Math.cos(theta) * r * SPHERE_R * jitter,
        y * SPHERE_R * jitter,
        Math.sin(theta) * r * SPHERE_R * jitter
      ),
      phase: ((i * 40503) % 997) / 997,
    });
  }
  return nodes;
}

function buildEdges(nodes: NodeData[]): [number, number][] {
  const edges: [number, number][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < nodes.length; i += 1) {
    const dists = nodes
      .map((n, j) => ({ j, d: n.pos.distanceToSquared(nodes[i].pos) }))
      .filter((x) => x.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    for (const { j } of dists) {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push([i, j]);
      }
    }
  }
  return edges;
}

const POINT_VERT = /* glsl */ `
  attribute float aPhase;
  uniform float uTime;
  uniform float uPr;
  uniform float uSize;
  uniform vec3 uFlare;
  varying float vAlpha;
  varying vec3 vColor;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uFlareColor;

  void main() {
    vec3 dir = normalize(position);
    float breathe = 1.0 + 0.035 * sin(uTime * 0.9 + aPhase * 6.2831);
    vec3 pos = position * breathe;

    float flareD = distance(pos, uFlare);
    float flare = smoothstep(2.4, 0.0, flareD);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float twinkle = 0.72 + 0.28 * sin(uTime * 1.35 + aPhase * 12.56);
    gl_PointSize = uSize * uPr * twinkle * (1.0 + flare * 2.1) * (10.0 / -mv.z);
    gl_Position = projectionMatrix * mv;

    vAlpha = 0.42 + 0.3 * twinkle + flare * 0.5;
    vec3 base = mix(uColorA, uColorB, aPhase);
    vColor = mix(base, uFlareColor, flare * 0.85);
  }
`;

const POINT_FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.08, d) * vAlpha;
    gl_FragColor = vec4(vColor, a);
  }
`;

export interface PointerState {
  x: number;
  y: number;
}

function Lattice({
  reducedMotion,
  pointerRef,
}: {
  reducedMotion: boolean;
  pointerRef: React.MutableRefObject<PointerState>;
}) {
  const group = useRef<THREE.Group>(null);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const pointerVec = useMemo(() => new THREE.Vector2(0, 0), []);
  const hitSphere = useMemo(() => new THREE.Sphere(new THREE.Vector3(0, 0, 0), SPHERE_R * 1.02), []);
  const hitPoint = useMemo(() => new THREE.Vector3(0, 0, SPHERE_R), []);
  const dpr = useThree((s) => s.viewport.dpr);

  const { nodes, edges } = useMemo(() => {
    const n = buildNodes();
    return { nodes: n, edges: buildEdges(n) };
  }, []);

  const pointsGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const positions = new Float32Array(NODE_COUNT * 3);
    const phases = new Float32Array(NODE_COUNT);
    nodes.forEach((n, i) => {
      positions[i * 3] = n.pos.x;
      positions[i * 3 + 1] = n.pos.y;
      positions[i * 3 + 2] = n.pos.z;
      phases[i] = n.phase;
    });
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
    return g;
  }, [nodes]);

  const pointsMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: POINT_VERT,
        fragmentShader: POINT_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPr: { value: 1 },
          uSize: { value: 3.6 },
          uFlare: { value: new THREE.Vector3(0, 0, SPHERE_R) },
          uColorA: { value: VIOLET.clone() },
          uColorB: { value: ION.clone() },
          uFlareColor: { value: PORCELAIN.clone() },
        },
      }),
    []
  );

  const edgesGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const positions = new Float32Array(edges.length * 6);
    const colors = new Float32Array(edges.length * 6);
    edges.forEach(([a, b], i) => {
      nodes[a].pos.toArray(positions, i * 6);
      nodes[b].pos.toArray(positions, i * 6 + 3);
      const cA = VIOLET.clone().lerp(ION, nodes[a].phase);
      const cB = VIOLET.clone().lerp(ION, nodes[b].phase);
      cA.toArray(colors, i * 6);
      cB.toArray(colors, i * 6 + 3);
    });
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return g;
  }, [edges, nodes]);

  const edgesMat = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.13,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    []
  );

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    pointsMat.uniforms.uTime.value = t;
    pointsMat.uniforms.uPr.value = dpr;

    // Window-level pointer -> sphere intersection -> flare centre in local space.
    pointerVec.set(pointerRef.current.x, pointerRef.current.y);
    raycaster.setFromCamera(pointerVec, state.camera);
    if (raycaster.ray.intersectSphere(hitSphere, hitPoint)) {
      if (group.current) group.current.worldToLocal(hitPoint);
      (pointsMat.uniforms.uFlare.value as THREE.Vector3).copy(hitPoint);
    }

    if (group.current && !reducedMotion) {
      // Slow autonomous spin + pointer parallax, both critically damped.
      const spin = t * 0.045;
      const k = 1 - Math.exp(-3.2 * delta);
      group.current.rotation.y += (spin + pointerRef.current.x * 0.16 - group.current.rotation.y) * k;
      group.current.rotation.x += (pointerRef.current.y * -0.1 + 0.06 - group.current.rotation.x) * k;
    } else if (group.current) {
      group.current.rotation.y = 0.6;
      group.current.rotation.x = 0.06;
    }
  });

  return (
    <group ref={group}>
      <points geometry={pointsGeo} material={pointsMat} />
      <lineSegments geometry={edgesGeo} material={edgesMat} />
      <Pulses edges={edges} nodes={nodes} reducedMotion={reducedMotion} />
      <Core />
    </group>
  );
}

/** Settlement pulses travelling along dependency edges. */
function Pulses({
  edges,
  nodes,
  reducedMotion,
}: {
  edges: [number, number][];
  nodes: NodeData[];
  reducedMotion: boolean;
}) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const state = useMemo(
    () =>
      Array.from({ length: PULSE_COUNT }, (_, i) => ({
        edge: (i * 23) % Math.max(1, edges.length),
        t: (i * 0.37) % 1,
        speed: 0.22 + ((i * 7919) % 100) / 100 * 0.3,
        color: [GLACIER, ION, VIOLET][i % 3],
      })),
    [edges.length]
  );

  useFrame((_, delta) => {
    if (reducedMotion) return;
    state.forEach((p, i) => {
      p.t += delta * p.speed;
      if (p.t >= 1) {
        p.t = 0;
        p.edge = Math.floor(Math.random() * Math.max(1, edges.length));
      }
      const mesh = refs.current[i];
      if (!mesh) return;
      const [a, b] = edges[p.edge] ?? [0, 0];
      const pa = nodes[a]?.pos;
      const pb = nodes[b]?.pos;
      if (!pa || !pb) return;
      mesh.position.set(
        pa.x + (pb.x - pa.x) * p.t,
        pa.y + (pb.y - pa.y) * p.t,
        pa.z + (pb.z - pa.z) * p.t
      );
    });
  });

  return (
    <>
      {state.map((p, i) => (
        <mesh key={i} ref={(el) => { refs.current[i] = el; }}>
          <sphereGeometry args={[0.06, 10, 10]} />
          <meshBasicMaterial color={p.color} transparent opacity={0.95} />
        </mesh>
      ))}
    </>
  );
}

/** The protocol core: a wired icosahedron around a dense kernel. */
function Core() {
  const outer = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!outer.current) return;
    const t = clock.elapsedTime;
    outer.current.rotation.x = t * 0.12;
    outer.current.rotation.y = -t * 0.09;
  });
  return (
    <>
      <mesh ref={outer}>
        <icosahedronGeometry args={[1.05, 1]} />
        <meshStandardMaterial
          color="#E8EAF2"
          emissive="#9B87FF"
          emissiveIntensity={0.85}
          wireframe
          transparent
          opacity={0.6}
        />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.34, 18, 18]} />
        <meshBasicMaterial color="#E8EAF2" />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.55, 18, 18]} />
        <meshBasicMaterial color="#9B87FF" transparent opacity={0.12} />
      </mesh>
    </>
  );
}

export default function LatticeHero() {
  const reducedMotion = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);
  const pointerRef = useRef<PointerState>({ x: 0, y: 0 });

  // The canvas is pointer-transparent (scroll/click pass through to the
  // page), so the pointer is tracked at window level for parallax + flare.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointerRef.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointerRef.current.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <Canvas
      camera={{ position: [0, 0, 13.2], fov: 40 }}
      dpr={[1, 1.5]}
      frameloop={reducedMotion ? "demand" : "always"}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ pointerEvents: "none" }}
    >
      <ambientLight intensity={0.5} />
      <pointLight position={[8, 10, 8]} intensity={40} color="#9B87FF" />
      <pointLight position={[-10, -6, -6]} intensity={22} color="#6DE3FF" />
      <Lattice reducedMotion={reducedMotion} pointerRef={pointerRef} />
    </Canvas>
  );
}
