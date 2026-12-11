"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useAppState } from "@/lib/client/store";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";

/* Toast host: bottom-right stack, tone-coded, auto-dismissed upstream. */
export function ToastHost() {
  const { toasts, dismissToast } = useAppState();
  const tone = {
    info: "border-ion/30",
    success: "border-glacier/40",
    attention: "border-solar/40",
    error: "border-ember/40",
  } as const;
  const glyphTone = {
    info: "text-ion",
    success: "text-glacier",
    attention: "text-solar",
    error: "text-ember",
  } as const;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] max-w-[calc(100vw-40px)] flex-col gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 30, transition: { duration: 0.15 } }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className={`pointer-events-auto panel-elevated flex items-start gap-3 border px-4 py-3 ${tone[t.tone]}`}
          >
            <div className={`mt-0.5 ${glyphTone[t.tone]}`}>
              <ProtocolGlyph
                name={t.tone === "success" ? "settlement" : t.tone === "error" ? "risk" : t.tone === "attention" ? "collateral" : "evidence"}
                size={16}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium leading-snug text-porcelain">{t.title}</div>
              {t.detail ? <div className="num mt-1 text-xs leading-snug text-mist">{t.detail}</div> : null}
            </div>
            <button
              onClick={() => dismissToast(t.id)}
              className="-mr-2 -mt-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-md text-mist transition-colors hover:bg-alloy/50 hover:text-porcelain"
              aria-label="Dismiss notification"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* Live feed row for Overview / modules. */
export function FeedRow({
  event,
}: {
  event: { at: number; type: string; summary: string; severity: string; commitmentId?: string };
}) {
  const tone =
    event.severity === "critical"
      ? "text-ember"
      : event.severity === "attention"
        ? "text-solar"
        : "text-ion";
  const time = new Date(event.at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return (
    <div className="flex items-start gap-3 border-b border-hairline/60 py-2.5 last:border-0">
      <span className="num mt-0.5 w-11 shrink-0 text-2xs text-mist">{time}</span>
      <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-current ${tone}`} />
      <div className="min-w-0">
        <div className="text-[13px] leading-snug text-porcelain">{event.summary}</div>
        <div className="num mt-0.5 text-2xs text-mist">
          {event.type}
          {event.commitmentId ? ` · ${event.commitmentId}` : ""}
        </div>
      </div>
    </div>
  );
}
