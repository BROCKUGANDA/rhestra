"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

/**
 * The Vault lattice - RHESTRA's authentication backdrop.
 *
 * A wired commitment core inside three tilted orbit rings and a particle
 * halo. It is not decoration only: the scene is driven by the form it hosts.
 *  - focus: which field is active tints the structure (email -> ion,
 *    password -> violet singularity, workspace -> glacier).
 *  - strength (sign-up): the stronger the password, the denser the core.
 *  - phase: submitting accelerates the orbit; success blooms glacier;
 *    error flashes ember with a decaying shake.
 */

export type AuthPhase = "idle" | "submitting" | "success" | "error";
export type AuthFocus = "email" | "password" | "workspace" | null;

const VIOLET = new THREE.Color("#9B87FF");
const ION = new THREE.Color("#6DE3FF");
const GLACIER = new THREE.Color("#8FF0D0");
const EMBER = new THREE.Color("#FF6B76");

const FOCUS_COLOR: Record<NonNullable<AuthFocus>, THREE.Color> = {
  email: ION,
  password: VIOLET,
  workspace: GLACIER,
};

const HALO_COUNT = 240;
const HALO_R = 3.5;

function haloPositions(): Float32Array {
  const arr = new Float32Array(HALO_COUNT * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < HALO_COUNT; i += 1) {
    const y = 1 - (i / (HALO_COUNT - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * golden;
    const jitter = 0.9 + ((i * 2654435761) % 1000) / 1000 * 0.12;
    arr[i * 3] = Math.cos(theta) * r * HALO_R * jitter;
    arr[i * 3 + 1] = y * HALO_R * jitter;
    arr[i * 3 + 2] = Math.sin(theta) * r * HALO_R * jitter;
  }
  return arr;
}

function Scene({
  phase,
  focus,
  strength,
  reducedMotion,
  pointerRef,
}: {
  phase: AuthPhase;
  focus: AuthFocus;
  strength: number;
  reducedMotion: boolean;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
}) {
  const size = useThree((s) => s.size);
  const group = useRef<THREE.Group>(null);
  const coreWire = useRef<THREE.Mesh>(null);
  const coreGlow = useRef<THREE.Mesh>(null);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const halo = useRef<THREE.Points>(null);
  const shock = useRef<THREE.Mesh>(null);

  const anim = useRef({
    tint: VIOLET.clone(),
    speed: 1,
    successT: 0,
    errorT: 0,
  });

  const targetColor = useMemo(() => {
    if (phase === "success") return GLACIER;
    if (phase === "error") return EMBER;
    return focus ? FOCUS_COLOR[focus] : VIOLET;
  }, [phase, focus]);

  const haloGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(haloPositions(), 3));
    return g;
  }, []);

  const haloMat = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: VIOLET.clone(),
        size: 0.05,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    []
  );

  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: VIOLET.clone(),
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    []
  );

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const a = anim.current;
    const k = reducedMotion ? 1 : 1 - Math.exp(-2.8 * delta);

    // Tint
    a.tint.lerp(targetColor, k);
    haloMat.color.copy(a.tint);
    ringMat.color.copy(a.tint);
    if (coreGlow.current) {
      const mat = coreGlow.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(a.tint);
      mat.opacity = 0.16 + a.successT * 0.2 + (phase === "submitting" ? 0.08 : 0);
    }

    // Speed: submitting spins the vault up; success/error settle it down.
    const targetSpeed = phase === "submitting" ? 3.1 : phase === "idle" && focus ? 1.35 : 1;
    a.speed += (targetSpeed - a.speed) * k;

    // One-shot success bloom / error decay envelopes.
    if (phase === "success") a.successT = Math.min(1, a.successT + delta * 0.9);
    else a.successT = Math.max(0, a.successT - delta * 1.6);
    if (phase === "error") a.errorT = Math.min(1, a.errorT + delta * 5);
    else a.errorT = Math.max(0, a.errorT - delta * 2.2);

    if (group.current && !reducedMotion) {
      group.current.rotation.y += delta * 0.16 * a.speed;
      group.current.rotation.x = Math.sin(t * 0.22) * 0.05 + pointerRef.current.y * -0.06;
      // Ember shake on failure, decaying.
      if (a.errorT > 0) {
        group.current.rotation.z = (Math.random() - 0.5) * 0.05 * a.errorT;
      } else {
        group.current.rotation.z = 0;
      }
    }

    if (coreWire.current && !reducedMotion) {
      coreWire.current.rotation.y = t * 0.28 * a.speed;
      coreWire.current.rotation.x = -t * 0.19 * a.speed;
      const forge = 1 + strength * 0.32 + (phase === "submitting" ? Math.sin(t * 6) * 0.03 : 0);
      coreWire.current.scale.setScalar(forge);
      const mat = coreWire.current.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(a.tint);
      mat.emissiveIntensity = 0.5 + strength * 0.5 + a.errorT * 0.8;
      mat.opacity = 0.38 + strength * 0.34;
    }

    rings.current.forEach((ring, i) => {
      if (!ring || reducedMotion) return;
      const dirs = [0.42, -0.3, 0.55];
      ring.rotation.z += delta * dirs[i] * a.speed * 0.9;
    });

    if (halo.current && !reducedMotion) {
      halo.current.rotation.y = -t * 0.05 * a.speed;
      haloMat.opacity = 0.4 + strength * 0.18 + (phase === "submitting" ? 0.12 : 0);
    }

    // Glacier shockwave on success.
    if (shock.current) {
      const visible = a.successT > 0 && a.successT < 1;
      shock.current.visible = visible;
      if (visible) {
        const s = 0.6 + a.successT * 9;
        shock.current.scale.setScalar(s);
        const mat = shock.current.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - a.successT) * 0.35;
      }
    }
  });

  // Mass sits right of centre on wide screens (form occupies the left half).
  const offX = size.width >= 880 ? 2.6 : 0;
  const offY = size.width >= 880 ? 0 : 0.9;

  return (
    <group ref={group} position={[offX, offY, 0]}>
      {/* Core */}
      <mesh ref={coreWire}>
        <icosahedronGeometry args={[1.45, 1]} />
        <meshStandardMaterial
          color="#141A25"
          emissive="#9B87FF"
          emissiveIntensity={0.6}
          wireframe
          transparent
          opacity={0.5}
        />
      </mesh>
      <mesh ref={coreGlow}>
        <sphereGeometry args={[0.62, 24, 24]} />
        <meshBasicMaterial color="#9B87FF" transparent opacity={0.16} />
      </mesh>

      {/* Orbit rings */}
      {[2.35, 2.85, 3.4].map((r, i) => (
        <mesh
          key={r}
          ref={(el) => { rings.current[i] = el; }}
          material={ringMat}
          rotation={[Math.PI / 2 + (i - 1) * 0.42, (i - 1) * 0.35, 0]}
        >
          <torusGeometry args={[r, 0.006, 8, 128]} />
        </mesh>
      ))}

      {/* Particle halo */}
      <points ref={halo} geometry={haloGeo} material={haloMat} />

      {/* Success shockwave */}
      <mesh ref={shock} rotation={[Math.PI / 2, 0, 0]} visible={false}>
        <torusGeometry args={[1, 0.012, 8, 96]} />
        <meshBasicMaterial color="#8FF0D0" transparent opacity={0.3} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  );
}

export default function AuthLattice({
  phase,
  focus,
  strength = 0,
}: {
  phase: AuthPhase;
  focus: AuthFocus;
  strength?: number;
}) {
  const reducedMotion = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);
  const pointerRef = useRef({ x: 0, y: 0 });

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
      camera={{ position: [0, 0, 9.5], fov: 42 }}
      dpr={[1, 1.5]}
      frameloop={reducedMotion ? "demand" : "always"}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ pointerEvents: "none" }}
    >
      <ambientLight intensity={0.6} />
      <pointLight position={[6, 8, 8]} intensity={30} color="#9B87FF" />
      <Scene phase={phase} focus={focus} strength={strength} reducedMotion={reducedMotion} pointerRef={pointerRef} />
    </Canvas>
  );
}
