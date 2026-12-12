import { afterEach, describe, expect, it, vi } from "vitest";
import { depositPlainUtxo, getHydraStatus, hydraCommand } from "@/server/chain/hydra";
import type { OperatorContext } from "@/server/chain/operator-wallet";

function jsonRes(body: unknown, ok = true, status = 200): Response {
  return new Response(JSON.stringify(body), { status: ok ? status : 500, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("hydra adapter", () => {
  it("reports unconfigured when HYDRA_API_URL is unset", async () => {
    vi.stubEnv("HYDRA_API_URL", "");
    const fetchImpl = vi.fn(async () => jsonRes({}));
    const s = await getHydraStatus({ fetchImpl: fetchImpl as unknown as typeof fetch, apiUrl: undefined });
    // apiUrl undefined falls back to env (empty) -> unconfigured
    expect(s.configured).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("parses snapshot/utxo count and snapshot number", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).endsWith("/snapshot/utxo")) return jsonRes({ "a#0": {}, "b#1": {} });
      return jsonRes({ snapshot: { number: 7 }, signatures: { multiSignature: ["s1", "s2"] } });
    });
    const s = await getHydraStatus({ fetchImpl: fetchImpl as unknown as typeof fetch, apiUrl: "http://hydra.local" });
    expect(s).toEqual({ configured: true, reachable: true, utxoCount: 2, snapshotNumber: 7, signatures: 2 });
  });

  it("posts lifecycle commands to the node", async () => {
    const fetchImpl = vi.fn(async () => jsonRes({}, true, 202));
    const r = await hydraCommand("init", { fetchImpl: fetchImpl as unknown as typeof fetch, apiUrl: "http://hydra.local" });
    expect(r.status).toBe(202);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("http://hydra.local/init");
  });

  it("deposit: drafts via /commit, partial-signs, submits via /cardano-transaction", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push(String(url));
      if (String(url).endsWith("/commit")) return jsonRes({ cborHex: "draftcbor" });
      const body = JSON.parse(String(init?.body ?? "{}")) as { cborHex?: string };
      expect(body.cborHex).toBe("signedcbor");
      return jsonRes({ tag: "TransactionSubmitted" });
    });
    const signTx = vi.fn(async (cbor: string, partial: boolean) => {
      expect(cbor).toBe("draftcbor");
      expect(partial).toBe(true);
      return "signedcbor";
    });
    const operator = { wallet: { signTx } } as unknown as OperatorContext;
    await depositPlainUtxo({ "x#0": { address: "addr_test1x", value: { lovelace: 2000000 } } }, operator, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      apiUrl: "http://hydra.local",
    });
    expect(seen).toEqual(["http://hydra.local/commit", "http://hydra.local/cardano-transaction"]);
  });
});
