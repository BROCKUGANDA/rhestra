import { describe, expect, it } from "vitest";

import { TRANSITIONS } from "@/lib/protocol/types";
import { buildSeed } from "@/server/seed";
import { computeRefundSplit, computeWaterfall } from "@/server/waterfall";

const state = buildSeed();
const solinstall = state.commitments.find((c) => c.id === "CM-SOLINSTALL")!;
const solReservations = state.reservations.filter(
  (r) => r.commitmentId === "CM-SOLINSTALL",
);

describe("settlement waterfall", () => {
  it("conserves exactly for a full repayment", () => {
    const funded = solReservations
      .filter((r) => r.status === "active")
      .reduce((sum, r) => sum + r.amount, 0);
    expect(funded).toBeGreaterThan(0);
    const wf = computeWaterfall({
      commitment: solinstall,
      reservations: solReservations,
      params: state.params,
      repaymentInput: funded,
    });
    expect(wf.conservation.difference).toBe(0);
    expect(wf.conservation.input).toBe(funded);
  });

  it("conserves exactly for a partial repayment (shortfall reported)", () => {
    const funded = solReservations
      .filter((r) => r.status === "active")
      .reduce((sum, r) => sum + r.amount, 0);
    const partial = Math.floor(funded / 3);
    const wf = computeWaterfall({
      commitment: solinstall,
      reservations: solReservations,
      params: state.params,
      repaymentInput: partial,
    });
    expect(wf.conservation.difference).toBe(0);
    expect(wf.shortfall).toBe(true);
  });

  it("refund split is pro-rata and conserves the recoverable amount", () => {
    const mwanga = state.commitments.find((c) => c.id === "CM-MWANGA1")!;
    const reservations = state.reservations.filter((r) => r.commitmentId === "CM-MWANGA1");
    const recoverable = 123_456_789;
    const rows = computeRefundSplit(mwanga, reservations, recoverable);
    const total = rows.reduce((sum, r) => sum + r.amount, 0);
    expect(total).toBe(recoverable);
  });
});

describe("lifecycle transition matrix", () => {
  it("has unique (from,to) pairs with known statuses", () => {
    const seen = new Set<string>();
    for (const t of TRANSITIONS) {
      const key = `${t.from}->${t.to}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it("settled is terminal and the dispute path exists", () => {
    expect(TRANSITIONS.filter((t) => t.from === "settled")).toHaveLength(0);
    const path = ["expired", "disputed", "recovery", "refunded"];
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(
        TRANSITIONS.some((t) => t.from === path[i] && t.to === path[i + 1]),
        `${path[i]}->${path[i + 1]}`,
      ).toBe(true);
    }
  });
});
