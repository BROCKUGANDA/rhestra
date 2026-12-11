"use client";

import React, { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";

/* Drawer: right-side contextual panel with spring entrance. */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  width?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-[#04060B]/70 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: 60, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 60, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className={`fixed bottom-0 right-0 top-0 z-50 w-full ${width} overflow-y-auto border-l border-hairline bg-basalt/95 backdrop-blur-xl`}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-hairline bg-basalt/90 px-6 py-4 backdrop-blur-xl">
              <div>
                <div className="label-micro">{subtitle ?? "Detail"}</div>
                <h2 className="mt-1 font-display text-[17px] font-semibold text-porcelain">{title}</h2>
              </div>
              <button
                onClick={onClose}
                className="rounded-md p-1.5 text-mist transition-colors duration-micro hover:bg-alloy/50 hover:text-porcelain"
                aria-label="Close panel"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="px-6 py-5">{children}</div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}

/* Modal: centred spring scale. */
export function Modal({
  open,
  onClose,
  title,
  children,
  width = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: string;
}) {
  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="fixed inset-0 z-50 grid place-items-center bg-[#04060B]/75 p-6 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              transition={{ type: "spring", stiffness: 340, damping: 28 }}
              className={`w-full ${width} panel-elevated overflow-hidden`}
            >
              <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
                <h3 className="font-display text-[15px] font-semibold text-porcelain">{title}</h3>
                <button
                  onClick={onClose}
                  className="rounded-md p-1.5 text-mist hover:bg-alloy/50 hover:text-porcelain"
                  aria-label="Close"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="px-5 py-4">{children}</div>
            </motion.div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  );
}
