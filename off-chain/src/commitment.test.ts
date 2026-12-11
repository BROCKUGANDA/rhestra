import { describe, expect, it } from "vitest";
import {
  core,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  UTxO,
} from "@meshsdk/core";
import {
  addressOfPkh,
  CommitmentContract,
  type CommitmentProvider,
  type PayerData,
} from "./commitment.js";
import {
  computeWaterfall,
  decodeDatumHex,
  encodeDatumHex,
  fullRepayment,
  refundLines,
  type CommitmentDatumData,
  type ReservationData,
} from "./commitment-data.js";
import { hasBundledBlueprint } from "./contract.js";

// Offline unit harness: a mock IFetcher/ISubmitter backed by in-memory
// UTxO maps + the SDK's embedded default protocol parameters/cost models.
// Builders construct (but never submit) transactions; outputs are parsed
// back out of the built CBOR with core-cst and checked against the exact
// datum/payout arithmetic the validator enforces.

const pkh = (n: string) => n.repeat(28);
const ORIG = pkh("01");
const ORACLE = pkh("03");
const ARB = pkh("04");
const TREASURY = pkh("05");
const PROV1 = pkh("11");
const PROV2 = pkh("22");
const PAYER = pkh("aa");
const COLLATERAL = 200_000_000n;
const TARGET = 1_000_000_000n;

const res1 = (): ReservationData => ({
  providerPkh: PROV1,
  amount: 300_000_000n,
  yieldBps: 500n,
  poolId: "",
});
const res2 = (): ReservationData => ({
  providerPkh: PROV2,
  amount: 700_000_000n,
  yieldBps: 500n,
  poolId: "",
});

function baseDatum(overrides: Partial<CommitmentDatumData> = {}): CommitmentDatumData {
  return {
    id: "c1c1",
    originatorPkh: ORIG,
    beneficiaryPkh: pkh("02"),
    oraclePkh: ORACLE,
    arbitratorPkh: ARB,
    treasuryPkh: TREASURY,
    assetPolicy: "",
    assetName: "",
    targetAmount: TARGET,
    fundedAmount: 0n,
    returnedAmount: 0n,
    status: "Draft",
    opensSlot: 100,
    closesSlot: 200,
    maturitySlot: 300,
    collateralAmount: COLLATERAL,
    collateralPolicy: "",
    collateralName: "",
    collateralRequiredBps: 2000n,
    collateralReleased: false,
    settlementFeeBps: 100n,
    originationFeeBps: 0n,
    providerYieldBps: 500n,
    minCommitment: 1_000_000n,
    disputeBond: 50_000_000n,
    bondPaid: false,
    evidenceHash:
      "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
    version: 0n,
    settlementNonce: 0n,
    settlementConsumed: false,
    plannedRepayment: 0n,
    penaltyBps: 0n,
    reservations: [],
    ...overrides,
  };
}

function utxoAt(
  txHashSeed: string,
  address: string,
  lovelace: bigint,
  datum?: CommitmentDatumData,
): UTxO {
  const txHash = txHashSeed.padEnd(64, "0").slice(0, 64);
  return {
    input: { txHash, outputIndex: 0 },
    output: {
      address,
      amount: [{ unit: "lovelace", quantity: lovelace.toString() }],
      ...(datum ? { plutusData: encodeDatumHex(datum) } : {}),
    },
  } as UTxO;
}

class MockProvider {
  byAddress = new Map<string, UTxO[]>();
  submitted: string[] = [];

  add(u: UTxO) {
    const arr = this.byAddress.get(u.output.address) ?? [];
    arr.push(u);
    this.byAddress.set(u.output.address, arr);
  }

  fetchAddressUTxOs = async (address: string): Promise<UTxO[]> =>
    this.byAddress.get(address) ?? [];

  fetchUTxOs = async (hash: string): Promise<UTxO[]> => {
    const out: UTxO[] = [];
    for (const arr of this.byAddress.values())
      for (const u of arr) if (u.input.txHash === hash) out.push(u);
    return out;
  };
  fetchProtocolParameters = async () => ({
    ...DEFAULT_PROTOCOL_PARAMETERS,
    epoch: 1,
  });
  fetchCostModels = async () => [
    DEFAULT_V1_COST_MODEL_LIST,
    DEFAULT_V2_COST_MODEL_LIST,
    DEFAULT_V3_COST_MODEL_LIST,
  ];
  submitTx = async (txHex: string): Promise<string> => {
    this.submitted.push(txHex);
    return "00".repeat(32);
  };
}

// core-cst's typed TxOutput surface used here; the SDK typings for
// deserializeTx outputs don't line up cleanly, hence the boundary cast.
interface CstOutput {
  address(): { toBech32(): string };
  amount(): { coin(): bigint | string };
  datum(): { asInlineData(): { toCbor(): Uint8Array } } | undefined;
}

interface ParsedOutput {
  address: string;
  lovelace: bigint;
  datum: CommitmentDatumData | undefined;
}

// core-cst quirk (probed): TxOutput.datum().asInlineData().toCbor()
// returns the ASCII hex text of the datum CBOR wrapped as bytes, not the
// CBOR itself. The built tx datum is correct — the SDK's offline
// evaluator runs the real validator over it during build() — so unwrap
// up to two layers of ASCII-hex here in the harness only.
function inlineDatumHex(datum: { asInlineData(): { toCbor(): Uint8Array } }): string {
  let hex = Buffer.from(datum.asInlineData().toCbor()).toString("hex");
  for (let i = 0; i < 2; i++) {
    const text = Buffer.from(hex, "hex").toString("utf8");
    if (/^[0-9a-f]+$/.test(text) && text.length % 2 === 0) hex = text;
    else break;
  }
  return hex;
}

function parsedOutputs(txHex: string) {
  const tx = core.deserializeTx(txHex);
  const body = tx.body();
  const outs = body.outputs() as unknown as CstOutput[];
  return outs.map((o) => {
    const datum = o.datum();
    return {
      address: o.address().toBech32(),
      lovelace: BigInt(o.amount().coin()),
      datum: datum ? decodeDatumHex(inlineDatumHex(datum)) : undefined,
    };
  });
}
function payerData(): PayerData {
  return {
    changeAddress: addressOfPkh(PAYER),
    utxos: [utxoAt("aa11", addressOfPkh(PAYER), 5_000_000_000n)],
  };
}

function setup() {
  const provider = new MockProvider();
  const contract = new CommitmentContract({
    provider: provider as unknown as CommitmentProvider,
    network: "preview",
    systemStartMs: 1666656000000n, // preview genesis zeroTime (SDK SLOT_CONFIG_NETWORK.preview)
    slotLengthMs: 1000n,
  });
  return { provider, contract, payer: payerData() };
}


function lovelaceTo(outputs: ParsedOutput[], pkhHex: string) {
  const addr = addressOfPkh(pkhHex);
  return outputs
    .filter((o) => o.address === addr)
    .reduce((s, o) => s + o.lovelace, 0n);
}

const bundled = hasBundledBlueprint();

describe("Commitment builders (offline mock provider)", () => {
  it.runIf(bundled)("datum encode/decode round-trips all fields", () => {
    const d = baseDatum({
      status: "PartiallyFunded",
      fundedAmount: 300_000_000n,
      version: 2n,
      reservations: [res1()],
    });
    const back = decodeDatumHex(encodeDatumHex(d));
    expect(back).toEqual(d);
  });

  it.runIf(bundled)("script address derives from (system_start_ms, slot_length_ms) params", () => {
    const { contract } = setup();
    expect(contract.scriptAddress.startsWith("addr_test")).toBe(true);
    const other = new CommitmentContract({
      provider: contract["provider"] as never,
      network: "preview",
      systemStartMs: 1_700_000_000_000n,
      slotLengthMs: 1000n,
    });
    expect(other.scriptAddress).not.toBe(contract.scriptAddress);
  });

  it.runIf(bundled)("resolves commitment UTxO by datum id", async () => {
    const { provider, contract } = setup();
    const d = baseDatum({ status: "Published", version: 1n });
    provider.add(utxoAt("bb22", contract.scriptAddress, COLLATERAL, d));
    provider.add(
      utxoAt("cc33", contract.scriptAddress, COLLATERAL, baseDatum({ id: "d9d9" })),
    );
    const resolved = await contract.resolveCommitment(d.id);
    expect(resolved.datum).toEqual(d);
    await expect(contract.resolveCommitment("beef")).rejects.toThrow(/exactly 1/);
  });

  it.runIf(bundled)("publish: continuing datum Published/version+1, validity before opens", async () => {
    const { contract } = setup();
    const d = baseDatum();
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL, d), datum: d };
    const built = await contract.publishCommitment(resolved, { payer: payerData() });
    expect(built.txHash).toMatch(/^[0-9a-f]{64}$/);
    const outs = parsedOutputs(built.tx);
    const cont = outs.filter((o) => o.datum);
    expect(cont).toHaveLength(1);
    expect(cont[0]!.datum).toMatchObject({ status: "Published", version: 1n });
    expect(cont[0]!.lovelace).toBe(COLLATERAL);
  });

  it.runIf(bundled)("publish rejects collateral coverage short by 1", async () => {
    const { contract } = setup();
    const d = baseDatum({ collateralAmount: COLLATERAL - 1n });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL - 1n, d), datum: d };
    await expect(contract.publishCommitment(resolved, { payer: payerData() })).rejects.toThrow(/coverage/);
  });

  it.runIf(bundled)("fund partial: funded_amount and conservation in continuing output", async () => {
    const { contract } = setup();
    const d = baseDatum({ status: "Published", version: 1n });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL, d), datum: d };
    const built = await contract.fundCommitment(
      resolved,
      { providerPkh: PROV1, amount: 300_000_000n, yieldBps: 500n },
      { payer: payerData() },
    );
    const outs = parsedOutputs(built.tx);
    const cont = outs.find((o) => o.datum)!;
    expect(cont.datum).toMatchObject({
      status: "PartiallyFunded",
      fundedAmount: 300_000_000n,
      version: 2n,
    });
    expect(cont.datum!.reservations).toEqual([res1()]);
    // ADA asset: continuing lovelace = prior locked + funded amount
    expect(cont.lovelace).toBe(COLLATERAL + 300_000_000n);
  });

  it.runIf(bundled)("fund rejects beyond-target and exact-target (must use complete)", async () => {
    const { contract } = setup();
    const d = baseDatum({ status: "PartiallyFunded", fundedAmount: 300_000_000n, version: 2n, reservations: [res1()] });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, 500_000_000n, d), datum: d };
    await expect(
      contract.fundCommitment(resolved, { providerPkh: PROV2, amount: 800_000_000n, yieldBps: 500n }, { payer: payerData() }),
    ).rejects.toThrow(/below target/);
    await expect(
      contract.fundCommitment(resolved, { providerPkh: PROV2, amount: 700_000_000n, yieldBps: 500n }, { payer: payerData() }),
    ).rejects.toThrow(/below target/);
  });

  it.runIf(bundled)("completeFunding lands exactly on target with Funded status", async () => {
    const { contract } = setup();
    const d = baseDatum({ status: "PartiallyFunded", fundedAmount: 300_000_000n, version: 2n, reservations: [res1()] });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, 500_000_000n, d), datum: d };
    const built = await contract.completeFunding(
      resolved,
      { providerPkh: PROV2, amount: 700_000_000n, yieldBps: 500n },
      { payer: payerData() },
    );
    const outs = parsedOutputs(built.tx);
    const cont = outs.find((o) => o.datum)!;
    expect(cont.datum).toMatchObject({ status: "Funded", fundedAmount: TARGET });
    expect(cont.datum!.reservations).toEqual([res1(), res2()]);
    expect(cont.lovelace).toBe(COLLATERAL + TARGET);
  });

  it.runIf(bundled)("executeSettle mirrors waterfall lines exactly (distinct outputs)", async () => {
    const { contract } = setup();
    const d = baseDatum({
      status: "Settling",
      fundedAmount: TARGET,
      version: 4n,
      settlementNonce: 4n,
      reservations: [res1(), res2()],
    });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL + TARGET, d), datum: d };
    const built = await contract.executeSettle(resolved, { payer: payerData() });
    const outs = parsedOutputs(built.tx);
    // no continuing output at the script address
    expect(outs.filter((o) => o.address === contract.scriptAddress)).toHaveLength(0);

    const repayment = fullRepayment(d.reservations);
    const wf = computeWaterfall(d.reservations, repayment, d.settlementFeeBps, d.penaltyBps);
    expect(lovelaceTo(outs, TREASURY)).toBe(wf.fee + wf.penalty);
    for (const line of [...wf.principalLines, ...wf.yieldLines]) {
      expect(lovelaceTo(outs, line.toPkh)).toBeGreaterThanOrEqual(line.amount);
    }
    expect(lovelaceTo(outs, PROV1)).toBe(300_000_000n + 11_850_000n);
    expect(lovelaceTo(outs, PROV2)).toBe(700_000_000n + 27_650_000n);
    expect(lovelaceTo(outs, ORIG)).toBe(COLLATERAL + wf.remainder);
    // every payout output clears the validator's min-lovelace floor
    for (const o of outs) {
      if (o.address !== addressOfPkh(PAYER)) expect(o.lovelace).toBeGreaterThanOrEqual(1_000_000n);
    }
  });

  it.runIf(bundled)("executeSettle rejects wrong state (before prepare)", async () => {
    const { contract } = setup();
    const d = baseDatum({ status: "Funded", fundedAmount: TARGET, reservations: [res1(), res2()] });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL + TARGET, d), datum: d };
    await expect(contract.executeSettle(resolved, { payer: payerData() })).rejects.toThrow(/expected Settling/);
  });

  it.runIf(bundled)("expireUnfunded refunds each reservation in full", async () => {
    const { contract } = setup();
    const d = baseDatum({ status: "PartiallyFunded", fundedAmount: 300_000_000n, version: 2n, reservations: [res1()] });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, 500_000_000n, d), datum: d };
    const built = await contract.expireUnfunded(resolved, { payer: payerData() });
    const outs = parsedOutputs(built.tx);
    expect(lovelaceTo(outs, PROV1)).toBe(300_000_000n);
    expect(lovelaceTo(outs, ORIG)).toBe(COLLATERAL);
    expect(outs.filter((o) => o.address === contract.scriptAddress)).toHaveLength(0);
  });

  it.runIf(bundled)("executeRefund pays pro-rata lines + bond back", async () => {
    const { contract } = setup();
    const d = baseDatum({
      status: "Recovery",
      fundedAmount: TARGET,
      version: 6n,
      bondPaid: true,
      reservations: [res1(), res2()],
    });
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL + TARGET + 50_000_000n, d), datum: d };
    const built = await contract.executeRefund(resolved, { payer: payerData() });
    const outs = parsedOutputs(built.tx);
    const lines = refundLines(d.reservations, COLLATERAL + TARGET);
    expect(lovelaceTo(outs, PROV1)).toBe(lines[0]!.amount);
    expect(lovelaceTo(outs, PROV2)).toBe(lines[1]!.amount);
    expect(lovelaceTo(outs, ARB)).toBe(50_000_000n);
  });

  it.runIf(bundled)("remaining transitions build (prepare/maturity/dispute/resolve/late/recovery)", async () => {
    const { contract } = setup();
    const payer = payerData();
    const funded = baseDatum({ status: "Funded", fundedAmount: TARGET, version: 3n, reservations: [res1(), res2()] });
    const rFunded = { utxo: utxoAt("bb22", contract.scriptAddress, COLLATERAL + TARGET, funded), datum: funded };

    const prep = await contract.prepareSettle(rFunded, 1_050_000_000n, { payer });
    expect(parsedOutputs(prep.tx).find((o) => o.datum)?.datum).toMatchObject({
      status: "Settling",
      settlementNonce: 4n,
      plannedRepayment: 1_050_000_000n,
    });

    const mat = await contract.maturityDefault(rFunded, { payer });
    expect(parsedOutputs(mat.tx).find((o) => o.datum)?.datum).toMatchObject({ status: "Expired", version: 4n });

    const expired = baseDatum({ status: "Expired", fundedAmount: TARGET, version: 4n, reservations: [res1(), res2()] });
    const rExp = { utxo: utxoAt("cc33", contract.scriptAddress, COLLATERAL + TARGET, expired), datum: expired };

    const disp = await contract.raiseDispute(rExp, { payer });
    const dOut = parsedOutputs(disp.tx).find((o) => o.datum)!;
    expect(dOut.datum).toMatchObject({ status: "Disputed", bondPaid: true });
    expect(dOut.lovelace).toBe(COLLATERAL + TARGET + 50_000_000n);

    const late = await contract.authorizeLateSettlement(rExp, 200n, { payer });
    expect(parsedOutputs(late.tx).find((o) => o.datum)?.datum).toMatchObject({
      status: "Settling",
      penaltyBps: 200n,
    });

    const disputed = baseDatum({ status: "Disputed", fundedAmount: TARGET, version: 5n, bondPaid: true, reservations: [res1(), res2()] });
    const rDisp = { utxo: utxoAt("dd44", contract.scriptAddress, COLLATERAL + TARGET + 50_000_000n, disputed), datum: disputed };
    const res = await contract.resolveToFulfillment(rDisp, { payer });
    expect(parsedOutputs(res.tx).find((o) => o.datum)?.datum).toMatchObject({ status: "Settling", penaltyBps: 0n });
    const rec = await contract.authorizeRecovery(rDisp, { payer });
    expect(parsedOutputs(rec.tx).find((o) => o.datum)?.datum).toMatchObject({ status: "Recovery" });
  });

  // Minimum-scale guard (preprod runs 1-2 lock prevention): 10 ADA target,
  // 4+6 ADA reservations. Run-1 params (fee 100bps, yield 500bps) project
  // fee=105000, yield 158000/237000; run-2 (fee 0, yield 1250bps) projects
  // yield 500000/750000 — all below the validator minimum 1,000,000.
  const dustDatum = (settlementFeeBps: bigint, yieldBps: bigint) =>
    baseDatum({
      targetAmount: 10_000_000n,
      collateralAmount: 5_000_000n,
      settlementFeeBps,
      reservations: [
        { providerPkh: PROV1, amount: 4_000_000n, yieldBps, poolId: "" },
        { providerPkh: PROV2, amount: 6_000_000n, yieldBps, poolId: "" },
      ],
    });

  it.runIf(bundled)("createCommitment refuses run-1 dust scale (fee 100bps/yield 500bps @10 ADA)", async () => {
    const { contract } = setup();
    const d = dustDatum(100n, 500n);
    await expect(contract.createCommitment(d, { lovelace: 5_000_000n }, { payer: payerData() }))
      .rejects.toThrow(/fee=105000/);
  });

  it.runIf(bundled)("createCommitment refuses run-2 dust scale (fee 0/yield 1250bps @10 ADA)", async () => {
    const { contract } = setup();
    const d = dustDatum(0n, 1250n);
    await expect(contract.createCommitment(d, { lovelace: 5_000_000n }, { payer: payerData() }))
      .rejects.toThrow(/yield\[0\]=500000, yield\[1\]=750000/);
  });

  it.runIf(bundled)("publishCommitment refuses run-1 dust scale", async () => {
    const { contract } = setup();
    const d = dustDatum(100n, 500n);
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, 5_000_000n, d), datum: d };
    await expect(contract.publishCommitment(resolved, { payer: payerData() }))
      .rejects.toThrow(/publishCommitment: projected settlement line\(s\) below validator minimum 1000000 lovelace: fee=105000/);
  });

  it.runIf(bundled)("prepareSettle refuses run-2 dust scale with actual reservations", async () => {
    const { contract } = setup();
    const d = dustDatum(0n, 1250n);
    const funded = { ...d, status: "Funded" as const, fundedAmount: 10_000_000n, version: 3n };
    const resolved = { utxo: utxoAt("bb22", contract.scriptAddress, 15_000_000n, funded), datum: funded };
    await expect(contract.prepareSettle(resolved, 11_250_000n, { payer: payerData() }))
      .rejects.toThrow(/prepareSettle: projected settlement line\(s\) below validator minimum 1000000 lovelace: yield\[0\]=500000, yield\[1\]=750000/);
  });

  it.runIf(bundled)("run-3 scale passes scale guard (fee 0/yield 2500bps @10 ADA; yields exactly 1000000/1500000)", async () => {
    const { contract } = setup();
    const d = dustDatum(0n, 2500n);
    const wf = computeWaterfall(d.reservations, fullRepayment(d.reservations), d.settlementFeeBps, d.penaltyBps);
    expect(wf.yieldLines.map((l) => l.amount)).toEqual([1_000_000n, 1_500_000n]);
    const built = await contract.createCommitment(d, { lovelace: 5_000_000n }, { payer: payerData() });
    expect(built.txHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
