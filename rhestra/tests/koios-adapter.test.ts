import { describe, expect, it } from "vitest";

import { ChainSim } from "@/server/chain";
import {
  KoiosPreprodReader,
  fetchKoiosTip,
  shouldUseKoiosMainnet,
  shouldUseKoiosPreprod,
  type FetchFn,
} from "@/server/koios";
import { slotToTimestamp, timestampToSlot } from "@/server/chain/genesis";

const TIP_BODY = [
  {
    hash: "abc123",
    epoch_no: 210,
    abs_slot: 99_000_000,
    epoch_slot: 12345,
    block_height: 3_100_000,
    block_no: 3_100_000,
    block_time: 1790000000,
  },
];

function jsonFetch(body: unknown, ok = true, status = 200): { fetchFn: FetchFn; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({ url, init });
    return { ok, status, json: async () => body } as Response;
  };
  return { fetchFn, calls };
}

const instantSleep = async () => {};

describe("shouldUseKoiosPreprod selection", () => {
  it("stays simulated with no key and no mode", () => {
    expect(shouldUseKoiosPreprod({})).toBe(false);
    expect(shouldUseKoiosPreprod({ apiKey: "", chainMode: undefined })).toBe(false);
  });

  it("uses Koios when a key is set", () => {
    expect(shouldUseKoiosPreprod({ apiKey: "k" })).toBe(true);
  });

  it("uses Koios when mode=preprod without a key", () => {
    expect(shouldUseKoiosPreprod({ chainMode: "preprod" })).toBe(true);
    expect(shouldUseKoiosPreprod({ chainMode: "PREPROD" })).toBe(true);
  });

  it("explicit simulated wins over a key", () => {
    expect(shouldUseKoiosPreprod({ apiKey: "k", chainMode: "simulated" })).toBe(false);
  });
});

describe("fetchKoiosTip", () => {
  it("maps a real tip shape to slot/blockHeight/epoch and sends x-api-key", async () => {
    const { fetchFn, calls } = jsonFetch(TIP_BODY);
    const tip = await fetchKoiosTip({
      baseUrl: "https://preprod-api.koios.rest/api/v1",
      apiKey: "secret-key",
      fetchFn,
      sleep: instantSleep,
    });
    expect(tip).toEqual({ slot: 99_000_000, blockHeight: 3_100_000, epoch: 210 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://preprod-api.koios.rest/api/v1/tip");
    expect((calls[0]!.init.headers as Record<string, string>)["x-api-key"]).toBe("secret-key");
  });

  it("omits x-api-key when no key is configured", async () => {
    const { fetchFn, calls } = jsonFetch(TIP_BODY);
    await fetchKoiosTip({ baseUrl: "https://x/api/v1/", fetchFn, sleep: instantSleep });
    expect((calls[0]!.init.headers as Record<string, string>)["x-api-key"]).toBeUndefined();
    expect(calls[0]!.url).toBe("https://x/api/v1/tip");
  });

  it("accepts absolute_slot as well as abs_slot", async () => {
    const { fetchFn } = jsonFetch([{ epoch_no: 1, absolute_slot: 42, block_no: 7 }]);
    const tip = await fetchKoiosTip({ baseUrl: "https://x", fetchFn, sleep: instantSleep });
    expect(tip).toEqual({ slot: 42, blockHeight: 7, epoch: 1 });
  });

  it("retries exactly twice (2 attempts) then throws on HTTP failure", async () => {
    const { fetchFn, calls } = jsonFetch({}, false, 503);
    await expect(
      fetchKoiosTip({ baseUrl: "https://x", fetchFn, sleep: instantSleep })
    ).rejects.toThrow(/HTTP 503/);
    expect(calls).toHaveLength(2);
  });

  it("rejects malformed payloads instead of returning partial tip data", async () => {
    const { fetchFn } = jsonFetch([{ epoch_no: 1 }]);
    await expect(
      fetchKoiosTip({ baseUrl: "https://x", fetchFn, sleep: instantSleep })
    ).rejects.toThrow();
  });
});

describe("timeout + fallback to simulated", () => {
  it("aborts a hung fetch and the reader returns null (simulated fallback)", async () => {
    const hangingFetch: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
        );
      });
    let attempts = 0;
    const counting: FetchFn = (u, i) => {
      attempts += 1;
      return hangingFetch(u, i);
    };
    const reader = new KoiosPreprodReader({
      baseUrl: "https://x",
      fetchFn: counting,
      timeoutMs: 20,
      sleep: instantSleep,
    });
    const sim = new ChainSim({ startedAt: 1_700_000_000_000 });
    const tip = await reader.refresh();
    expect(tip).toBeNull();
    expect(attempts).toBe(2);
    // Caller fallback path: no live tip applied => snapshot stays simulated.
    expect(sim.snapshot().mode).toBe("simulated");
  });

  it("reader returns null on network failure without throwing", async () => {
    const failing: FetchFn = async () => {
      throw new Error("ECONNREFUSED");
    };
    const reader = new KoiosPreprodReader({
      baseUrl: "https://x",
      fetchFn: failing,
      sleep: instantSleep,
    });
    await expect(reader.refresh()).resolves.toBeNull();
  });
});

describe("ChainSim live tip", () => {
  it("snapshot flips to preprod with real tip values after applyLiveTip", () => {
    const sim = new ChainSim({ startedAt: 1_700_000_000_000 });
    sim.applyLiveTip({ slot: 99_000_000, blockHeight: 3_100_000, epoch: 210 });
    const snap = sim.snapshot();
    expect(snap.mode).toBe("preprod");
    expect(snap.network).toBe("preprod");
    expect(snap.blockHeight).toBe(3_100_000);
    expect(snap.epoch).toBe(210);
    // Slot may tick +1/s between fetch and assert; allow a small drift window.
    expect(snap.slot).toBeGreaterThanOrEqual(99_000_000);
    expect(snap.slot).toBeLessThan(99_000_010);
    expect(snap.note).toMatch(/Live preprod tip via Koios/);
  });

  it("clearLiveTip restores simulated mode (honest fallback)", () => {
    const sim = new ChainSim({ startedAt: 1_700_000_000_000 });
    sim.applyLiveTip({ slot: 99_000_000, blockHeight: 3_100_000, epoch: 210 });
    sim.clearLiveTip();
    const snap = sim.snapshot();
    expect(snap.mode).toBe("simulated");
    expect(snap.slot).not.toBe(99_000_000);
  });
  it("reader success feeds ChainSim end-to-end (mocked fetch)", async () => {
    const { fetchFn } = jsonFetch(TIP_BODY);
    const reader = new KoiosPreprodReader({ baseUrl: "https://x", fetchFn, sleep: instantSleep });
    const sim = new ChainSim();
    const tip = await reader.refresh();
    expect(tip).not.toBeNull();
    sim.applyLiveTip(tip!);
    expect(sim.snapshot().mode).toBe("preprod");
    expect(sim.snapshot().blockHeight).toBe(3_100_000);
  });

  it("dedupes concurrent refreshes into one fetch", async () => {
    const { fetchFn, calls } = jsonFetch(TIP_BODY);
    const reader = new KoiosPreprodReader({ baseUrl: "https://x", fetchFn, sleep: instantSleep });
    const [a, b] = await Promise.all([reader.refresh(), reader.refresh()]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it("labels a mainnet live tip as mainnet, never preprod", async () => {
    const { fetchFn } = jsonFetch(TIP_BODY);
    const reader = new KoiosPreprodReader({ baseUrl: "https://api.koios.rest/api/v1", fetchFn, sleep: instantSleep });
    const tip = await reader.refresh();
    const sim = new ChainSim({ network: "mainnet" });
    sim.applyLiveTip({ ...tip!, network: "mainnet" });
    const snap = sim.snapshot();
    expect(snap.mode).toBe("mainnet");
    expect(snap.network).toBe("mainnet");
    expect(snap.note).toMatch(/Live mainnet tip via Koios/);
  });
});

describe("shouldUseKoiosMainnet selection", () => {
  it("requires explicit mainnet mode plus a key", () => {
    expect(shouldUseKoiosMainnet({ apiKey: "k", chainMode: "mainnet" })).toBe(true);
    expect(shouldUseKoiosMainnet({ apiKey: "k", chainMode: "preprod" })).toBe(false);
    expect(shouldUseKoiosMainnet({ apiKey: "k" })).toBe(false);
    expect(shouldUseKoiosMainnet({ chainMode: "mainnet" })).toBe(false);
    expect(shouldUseKoiosMainnet({ apiKey: "k", chainMode: "simulated" })).toBe(false);
  });

  it("preprod selection never fires in mainnet mode", () => {
    expect(shouldUseKoiosPreprod({ apiKey: "k", chainMode: "mainnet" })).toBe(false);
  });
});

describe("genesis slot conversion by network", () => {
  it("mainnet: Mesh zeroTime/zeroSlot round-trip", () => {
    const prev = process.env.RHESTRA_CHAIN_MODE;
    process.env.RHESTRA_CHAIN_MODE = "mainnet";
    try {
      expect(slotToTimestamp(4492800)).toBe(1596059091000);
      expect(timestampToSlot(1596059091000)).toBe(4492800);
    } finally {
      if (prev === undefined) delete process.env.RHESTRA_CHAIN_MODE;
      else process.env.RHESTRA_CHAIN_MODE = prev;
    }
  });
});
