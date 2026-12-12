import { describe, expect, it } from "vitest";

import {
  EXCHANGE_VIEWS_STORAGE_KEY,
  createSavedView,
  decodeSavedViews,
  encodeSavedViews,
  filterSetsEqual,
  loadSavedViews,
  persistSavedViews,
  sanitizeFilterSet,
  type ExchangeFilterSet,
} from "@/lib/client/exchange-views";

const FILTERS: ExchangeFilterSet = {
  category: "renewable_energy",
  risk: "low",
  asset: "ada",
  maturity: "30",
  minCollateral: "110",
  sort: "yield",
};

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("saved exchange views encode/decode", () => {
  it("round-trips a saved view losslessly", () => {
    const view = createSavedView("  Low   risk solar ", FILTERS, { now: 1234, id: "v1" })!;
    const decoded = decodeSavedViews(encodeSavedViews([view]));
    expect(decoded).toHaveLength(1);
    expect(decoded[0].name).toBe("Low risk solar");
    expect(decoded[0].id).toBe("v1");
    expect(decoded[0].createdAt).toBe(1234);
    expect(filterSetsEqual(decoded[0].filters, FILTERS)).toBe(true);
  });

  it("ignores malformed JSON and non-array storage", () => {
    expect(decodeSavedViews("{not json")).toEqual([]);
    expect(decodeSavedViews('{"nope":true}')).toEqual([]);
    expect(decodeSavedViews(null)).toEqual([]);
    expect(decodeSavedViews("")).toEqual([]);
  });

  it("drops malformed entries and keeps valid siblings", () => {
    const raw = JSON.stringify([
      null,
      "junk",
      { id: "bad-risk", name: "Bad", filters: { ...FILTERS, risk: "extreme" }, createdAt: 1 },
      { id: "bad-name", name: "   ", filters: FILTERS, createdAt: 1 },
      { name: "No id", filters: FILTERS, createdAt: 1 },
      { id: "ok", name: "Kept", filters: FILTERS, createdAt: 7 },
      { id: "ok", name: "Duplicate id", filters: FILTERS, createdAt: 8 },
    ]);
    const decoded = decodeSavedViews(raw);
    expect(decoded.map((v) => v.id)).toEqual(["ok"]);
    expect(decoded[0].name).toBe("Kept");
  });

  it("sanitizeFilterSet rejects unknown enum/min-collateral values", () => {
    expect(sanitizeFilterSet(FILTERS)).toEqual(FILTERS);
    expect(sanitizeFilterSet({ ...FILTERS, sort: "newest" })).toBeNull();
    expect(sanitizeFilterSet({ ...FILTERS, minCollateral: "11a" })).toBeNull();
    expect(sanitizeFilterSet({ ...FILTERS, asset: "ADA!" })).toBeNull();
    expect(sanitizeFilterSet(null)).toBeNull();
    expect(sanitizeFilterSet("nope")).toBeNull();
  });

  it("createSavedView falls back to a default name and rejects invalid filters", () => {
    const view = createSavedView("", FILTERS, { now: 5, id: "x" })!;
    expect(view.name).toBe("Untitled view");
    expect(createSavedView("x", { ...FILTERS, category: "crypto" })).toBeNull();
  });

  it("persists under the versioned key and a throwing storage degrades to []/false", () => {
    const store = fakeStorage();
    const view = createSavedView("Mine", FILTERS, { now: 9, id: "v9" })!;
    expect(persistSavedViews([view], store)).toBe(true);
    expect(store.data[EXCHANGE_VIEWS_STORAGE_KEY]).toContain("Mine");
    expect(loadSavedViews(store).map((v) => v.id)).toEqual(["v9"]);

    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadSavedViews(throwing)).toEqual([]);
    expect(persistSavedViews([view], throwing)).toBe(false);
  });
});
