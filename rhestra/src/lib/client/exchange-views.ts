/**
 * Saved Exchange filter views, persisted per-origin in localStorage.
 *
 * Pure encode/decode helpers (no React, no DOM beyond an injected
 * storage) so the round-trip and malformed-storage behaviour are
 * unit-testable in the node test environment. Anything malformed in
 * storage is ignored rather than throwing - a corrupted preset must
 * never break the Exchange surface.
 */

export const EXCHANGE_VIEWS_STORAGE_KEY = "rhestra.exchange.views.v1";

export const EXCHANGE_SORTS = ["maturity", "yield", "size"] as const;
export type ExchangeSort = (typeof EXCHANGE_SORTS)[number];

export const EXCHANGE_MATURITIES = ["all", "7", "14", "30"] as const;
export type ExchangeMaturity = (typeof EXCHANGE_MATURITIES)[number];

export interface ExchangeFilterSet {
  category: string;
  risk: string;
  asset: string;
  maturity: string;
  /** Collateral coverage floor, digits only ("" means no floor handled by 0 in the view). */
  minCollateral: string;
  sort: string;
}

export interface SavedExchangeView {
  id: string;
  name: string;
  filters: ExchangeFilterSet;
  createdAt: number;
}

export const MAX_SAVED_VIEW_NAME_LENGTH = 40;
export const MAX_SAVED_VIEWS = 24;

const CATEGORIES: Record<string, true> = {
  all: true,
  renewable_energy: true,
  smb_payments: true,
  dao_treasury: true,
  procurement: true,
  infrastructure_milestones: true,
  digital_services: true,
  recurring_obligation: true,
};
const RISKS: Record<string, true> = { all: true, minimal: true, low: true, moderate: true, elevated: true };
const SORTS: Record<string, true> = { maturity: true, yield: true, size: true };
const MATURITIES: Record<string, true> = { all: true, "7": true, "14": true, "30": true };

/** Narrow `unknown` storage/UI input to a valid filter set, or null. */
export function sanitizeFilterSet(input: unknown): ExchangeFilterSet | null {
  if (!input || typeof input !== "object") return null;
  const f = input as Record<string, unknown>;
  const category = f.category;
  const risk = f.risk;
  const asset = f.asset;
  const maturity = f.maturity;
  const minCollateral = f.minCollateral;
  const sort = f.sort;
  if (typeof category !== "string" || !CATEGORIES[category]) return null;
  if (typeof risk !== "string" || !RISKS[risk]) return null;
  if (typeof asset !== "string" || !/^[a-z0-9_]{1,16}$/.test(asset)) return null;
  if (typeof maturity !== "string" || !MATURITIES[maturity]) return null;
  if (typeof minCollateral !== "string" || !/^\d{0,4}$/.test(minCollateral)) return null;
  if (typeof sort !== "string" || !SORTS[sort]) return null;
  return { category, risk, asset, maturity, minCollateral, sort };
}

export function sanitizeViewName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_SAVED_VIEW_NAME_LENGTH);
}

/** Serialize saved views for storage. Caller passes sanitize-able data. */
export function encodeSavedViews(views: readonly SavedExchangeView[]): string {
  const clean = views
    .map((v) => {
      const filters = sanitizeFilterSet(v?.filters);
      const name = sanitizeViewName(v?.name);
      if (!filters || !name || typeof v?.id !== "string" || !v.id) return null;
      return {
        id: v.id.slice(0, 64),
        name,
        filters,
        createdAt: Number.isFinite(v.createdAt) ? Math.floor(v.createdAt) : 0,
      } satisfies SavedExchangeView;
    })
    .filter((v): v is SavedExchangeView => v !== null)
    .slice(0, MAX_SAVED_VIEWS);
  return JSON.stringify(clean);
}

/** Parse stored JSON. Malformed JSON/entry shapes yield [] / dropped entries, never a throw. */
export function decodeSavedViews(raw: string | null | undefined): SavedExchangeView[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: SavedExchangeView[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const filters = sanitizeFilterSet(e.filters);
    const name = sanitizeViewName(e.name);
    const id = typeof e.id === "string" && e.id ? e.id.slice(0, 64) : "";
    if (!filters || !name || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      filters,
      createdAt: typeof e.createdAt === "number" && Number.isFinite(e.createdAt) ? Math.floor(e.createdAt) : 0,
    });
    if (out.length >= MAX_SAVED_VIEWS) break;
  }
  return out;
}

export function createSavedView(
  name: string,
  filters: ExchangeFilterSet,
  opts: { now?: number; id?: string } = {},
): SavedExchangeView | null {
  const cleanName = sanitizeViewName(name) || "Untitled view";
  const cleanFilters = sanitizeFilterSet(filters);
  if (!cleanFilters) return null;
  const now = opts.now ?? Date.now();
  return {
    id: opts.id ?? `view-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name: cleanName,
    filters: cleanFilters,
    createdAt: now,
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSavedViews(storage: StorageLike | null = defaultStorage()): SavedExchangeView[] {
  if (!storage) return [];
  try {
    return decodeSavedViews(storage.getItem(EXCHANGE_VIEWS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function persistSavedViews(
  views: readonly SavedExchangeView[],
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(EXCHANGE_VIEWS_STORAGE_KEY, encodeSavedViews(views));
    return true;
  } catch {
    return false;
  }
}

export function filterSetsEqual(a: ExchangeFilterSet, b: ExchangeFilterSet): boolean {
  return (
    a.category === b.category &&
    a.risk === b.risk &&
    a.asset === b.asset &&
    a.maturity === b.maturity &&
    a.minCollateral === b.minCollateral &&
    a.sort === b.sort
  );
}
