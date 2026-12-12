import { describe, expect, it, vi } from "vitest";
import { withProviderFailover, type OperatorProvider } from "@/server/chain/operator-wallet";

function fakeProvider(overrides: Record<string, unknown> = {}): OperatorProvider {
  return {
    fetchAddressUTxOs: vi.fn(async () => [{ input: { txHash: "primary", outputIndex: 0 } }]),
    fetchProtocolParameters: vi.fn(async () => ({ epoch: 331 })),
    submitTx: vi.fn(async () => "primary-tx-hash"),
    ...overrides,
  } as unknown as OperatorProvider;
}

describe("withProviderFailover", () => {
  it("reads fall through to the fallback when the primary throws", async () => {
    const primary = fakeProvider({
      fetchAddressUTxOs: vi.fn(async () => { throw new Error("demeter 500"); }),
    });
    const fallback = fakeProvider({
      fetchAddressUTxOs: vi.fn(async () => [{ input: { txHash: "koios", outputIndex: 1 } }]),
    });
    const wrapped = withProviderFailover(primary, fallback);
    const out = await wrapped.fetchAddressUTxOs("addr_test1example");
    expect(out).toEqual([{ input: { txHash: "koios", outputIndex: 1 } }]);
  });

  it("submitTx never falls back (primary only)", async () => {
    const primary = fakeProvider({
      submitTx: vi.fn(async () => { throw new Error("ledger refused"); }),
    });
    const fbSubmit = vi.fn(async () => "fallback-hash");
    const fallback = fakeProvider({ submitTx: fbSubmit });
    const wrapped = withProviderFailover(primary, fallback);
    await expect(wrapped.submitTx("abcd")).rejects.toThrow("ledger refused");
    expect(fbSubmit).not.toHaveBeenCalled();
  });

  it("caches latest protocol parameters for 30s", async () => {
    const pp = vi.fn(async () => ({ epoch: 331 }));
    const wrapped = withProviderFailover(
      fakeProvider({ fetchProtocolParameters: pp }),
      fakeProvider(),
    );
    const a = await wrapped.fetchProtocolParameters();
    const b = await wrapped.fetchProtocolParameters();
    expect(pp).toHaveBeenCalledTimes(1);
    expect(b).toEqual(a);
    expect(b).not.toBe(a); // cloned cache entry, not the same reference
  });
});
