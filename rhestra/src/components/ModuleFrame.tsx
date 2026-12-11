"use client";

import React from "react";
import { useAppState } from "@/lib/client/store";
import { SkeletonBlock, ErrorState } from "@/components/primitives/ui";

/**
 * Module page frame: handles the three load states every module must
 * implement - loading skeletons, index failure with retry, and stale-index
 * notice - so pages can focus on protocol content.
 */
export function ModuleFrame({
  children,
  minHeight = 420,
}: {
  children: (data: NonNullable<ReturnType<typeof useAppState>["snapshot"]>) => React.ReactNode;
  minHeight?: number;
}) {
  const { snapshot, loading, loadError, refresh } = useAppState();

  if (loading && !snapshot) {
    return (
      <div className="space-y-5" style={{ minHeight }}>
        <SkeletonBlock h={120} />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <SkeletonBlock h={88} />
          <SkeletonBlock h={88} />
          <SkeletonBlock h={88} />
          <SkeletonBlock h={88} />
        </div>
        <SkeletonBlock h={260} />
        <SkeletonBlock h={200} />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <ErrorState
        title="Protocol index unavailable"
        detail={
          loadError ??
          "The protocol index could not be loaded. The API may be restarting - retry in a moment."
        }
        onRetry={() => void refresh()}
      />
    );
  }

  return <>{children(snapshot)}</>;
}

/** Protocol-wide action helper: POST to a commitment action and surface errors. */
export async function callCommitmentAction(
  commitmentId: string,
  action: string,
  payload: Record<string, unknown> = {}
): Promise<{ ok: boolean; message: string; txHash?: string }> {
  try {
    const res = await fetch(`/api/commitments/${encodeURIComponent(commitmentId)}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string; txHash?: string };
    if (!res.ok) {
      return { ok: false, message: data.message ?? "The validator rejected this action." };
    }
    return { ok: true, message: data.message ?? "Action completed.", txHash: data.txHash };
  } catch {
    return { ok: false, message: "Network error while submitting the action. Check your connection and retry." };
  }
}
