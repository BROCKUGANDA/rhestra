import type { Config } from "tailwindcss";

/**
 * RHESTRA chromatic architecture.
 * These tokens are named after the protocol's material language, not after
 * generic palette scales. Every color below has one semantic job in the
 * product; no component may repurpose a token for a different meaning.
 */
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        obsidian: "#080B13", // Obsidian Current - main application background
        basalt: "#141A25", // Basalt Chamber - cards and panels
        alloy: "#202B3A", // Midnight Alloy - elevated surfaces
        violet: {
          singularity: "#9B87FF", // Violet Singularity - primary actions, protocol identity
        },
        glacier: "#8FF0D0", // Glacier Pulse - successful settlement, healthy liquidity
        ion: "#6DE3FF", // Ion Blue - informational states, live data
        solar: "#FFB86B", // Solar Amber - attention, maturity warnings
        ember: "#FF6B76", // Ember Signal - failures, high-risk states
        mist: "#99A3B5", // Silver Mist - secondary text, labels
        porcelain: "#E8EAF2", // Porcelain Light - primary text
        hairline: "rgba(153,163,181,0.14)", // derived hairline separators
      },
      fontFamily: {
        display: ["var(--font-sora)", "sans-serif"],
        body: ["var(--font-inter)", "sans-serif"],
        mono: ["var(--font-plex)", "monospace"],
        editorial: ["var(--font-instrument)", "serif"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.02em" }],
      },
      borderRadius: {
        panel: "10px",
        card: "14px",
      },
      transitionTimingFunction: {
        // Motion language: three controlled speeds only.
        "micro": "cubic-bezier(0.3, 0.0, 0.2, 1)",
        "standard": "cubic-bezier(0.22, 0.61, 0.36, 1)",
        "expressive": "cubic-bezier(0.16, 1, 0.3, 1)",
      },
      transitionDuration: {
        micro: "150ms",
        standard: "260ms",
        expressive: "600ms",
      },
      boxShadow: {
        lift: "0 10px 30px rgba(3,5,10,0.55), 0 1px 0 rgba(153,163,181,0.06) inset",
        glowviolet: "0 0 24px rgba(155,135,255,0.22)",
        glowglacier: "0 0 20px rgba(143,240,208,0.18)",
        glowion: "0 0 20px rgba(109,227,255,0.16)",
        glowsolar: "0 0 20px rgba(255,184,107,0.16)",
        glowember: "0 0 22px rgba(255,107,118,0.22)",
      },
      backgroundImage: {
        // Signature gradients - controlled, layered, restrained.
        "deep-current": "linear-gradient(135deg, #080B13 0%, #131226 46%, #9B87FF 140%)",
        "aurora-reserve": "linear-gradient(120deg, #9B87FF 0%, #6DE3FF 100%)",
        "glacial-flow": "linear-gradient(120deg, #8FF0D0 0%, #6DE3FF 100%)",
        "solar-accrual": "linear-gradient(120deg, #FFB86B 0%, #9B87FF 100%)",
        "midnight-depth": "linear-gradient(160deg, #141A25 0%, #080B13 100%)",
        "ember-breach": "linear-gradient(120deg, #FFB86B 0%, #FF6B76 100%)",
      },
    },
  },
  plugins: [],
};
export default config;
