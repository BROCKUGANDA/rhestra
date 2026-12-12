import { afterEach, describe, expect, it, vi } from "vitest";
import { deserializeDatum, serializeData } from "@meshsdk/core";
import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import {
  decodeDatum,
  encodeDatum,
  encodeRedeemer,
  engineFullRepayment,
  fullRepaymentOf,
  OnchainMappingError,
  planExecuteSettle,
  planFund,
  planPrepareSettle,
  summarizeWaterfall,
  type CommitmentDatumData,
} from "@/server/chain/commitment-data";
import { computeWaterfall } from "@/server/waterfall";
import {
  fundCommitmentOnChain,
  settleCommitmentOnChain,
  type LifecycleStep,
  type ResolvedOnchain,
} from "@/server/chain/lifecycle";
import type { OperatorContext } from "@/server/chain/operator-wallet";

/**
 * On-chain fund/settle: datum/redeemer plans, waterfall parity with the
 * TS engine, and service orchestration over injected seams (no network).
 */

const OPERATOR_PKH = "aa".repeat(28);
const SYSTEM_START = 1655683200000;

afterEach(() => {
  vi.unstubAllEnvs();
});

function useDefaultGenesis() {
  vi.stubEnv("PREPROD_SYSTEM_START_MS", "");
  vi.stubEnv("PREPROD_SLOT_LENGTH_MS", "");
}

function fakeParams(overrides: Partial<ProtocolParams> = {}): ProtocolParams {
  return {
    settlementFeeBps: 25,
    originationFeeBps: 0,
    minCollateralRatioBps: 11_000,
    maxFundingWindowDays: 45,
    minCommitmentLovelace: 10_000_000,
    treasuryAddress: "addr_test1qrhestratreasury0x7ucm5e2g8v3k",
    disputeBondLovelace: 250_000_000,
    version: 3,
    updatedAt: SYSTEM_START,
    history: [],
    ...overrides,
  } as ProtocolParams;
}

function fakeCommitment(overrides: Partial<Commitment> = {}): Commitment {
  return {
    id: "CM-LIFE99",
    orgId: "org_kilifi",
    orgName: "Kilifi",
    title: "Lifecycle test commitment",
    description: "",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 10_000_000,
    fundedAmount: 0,
    returnedAmount: 0,
    status: "draft",
    riskCategory: "low",
    createdAt: SYSTEM_START,
    maturityAt: SYSTEM_START + 200_000_000,
    fundingWindow: { opensAt: SYSTEM_START + 100_000_000, closesAt: SYSTEM_START + 150_000_000 },
    beneficiary: { label: "Beneficiary", address: "addr_test1qzben00" },
    originator: { label: "Org", address: "addr_test1qzorigin00" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 11_000_000, postedAsset: "ada" },
    fees: { originationBps: 0, settlementBps: 0, providerYieldBps: 0 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 1,
    ...overrides,
  } as Commitment;
}

function fakeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "RS-1",
    commitmentId: "CM-LIFE99",
    providerId: "p_demo",
    providerLabel: "Demo Provider",
    amount: 10_000_000,
    yieldBps: 0,
    status: "active",
    createdAt: SYSTEM_START,
    lockUntil: SYSTEM_START + 150_000_000,
    ...overrides,
  } as Reservation;
}

function fakeDatum(overrides: Partial<CommitmentDatumData> = {}): CommitmentDatumData {
  return {
    id: Buffer.from("CM-LIFE99", "utf8").toString("hex"),
    originatorPkh: OPERATOR_PKH,
    beneficiaryPkh: OPERATOR_PKH,
    oraclePkh: OPERATOR_PKH,
    arbitratorPkh: OPERATOR_PKH,
    treasuryPkh: OPERATOR_PKH,
    assetPolicy: "",
    assetName: "",
    targetAmount: 10_000_000n,
    fundedAmount: 0n,
    returnedAmount: 0n,
    status: "Published",
    opensSlot: 100_000,
    closesSlot: 150_000,
    maturitySlot: 200_000,
    collateralAmount: 11_000_000n,
    collateralPolicy: "",
    collateralName: "",
    collateralRequiredBps: 11_000n,
    collateralReleased: false,
    settlementFeeBps: 0n,
    originationFeeBps: 0n,
    providerYieldBps: 0n,
    minCommitment: 10_000_000n,
    disputeBond: 250_000_000n,
    bondPaid: false,
    evidenceHash: "ab".repeat(32),
    version: 1n,
    settlementNonce: 0n,
    settlementConsumed: false,
    plannedRepayment: 0n,
    penaltyBps: 0n,
    reservations: [],
    ...overrides,
  };
}

function fakeOperator(): OperatorContext {
  return {
    pkh: OPERATOR_PKH,
    provider: {},
    wallet: {},
    address: "addr_test1qqfakexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    providerKind: "koios",
  } as unknown as OperatorContext;
}

describe("redeemer + datum encoding", () => {
  it("encodes fund/complete/prepare/execute redeemers Mesh can serialise", () => {
    useDefaultGenesis();
    const fund = encodeRedeemer({ name: "FundCommitment", providerPkh: OPERATOR_PKH, amount: 4_000_000n, yieldBps: 520n, poolId: "" });
    const complete = encodeRedeemer({ name: "CompleteFunding", providerPkh: OPERATOR_PKH, amount: 6_000_000n, yieldBps: 0n, poolId: "abcd" });
    const prep = encodeRedeemer({ name: "PrepareSettle", repaymentInput: 10_520_000n });
    const exec = encodeRedeemer({ name: "ExecuteSettle", repaymentInput: 10_520_000n });
    for (const r of [fund, complete, prep, exec]) {
      expect(serializeData(r)).toMatch(/^[0-9a-f]+$/);
    }
    // Distinct constructor indices: fund (1) != complete (2) != prepare (3).
    expect(serializeData(fund)).not.toBe(serializeData(complete));
    expect(serializeData(prep)).not.toBe(serializeData(exec));
  });

  it("round-trips a datum with reservations through Mesh serialisation", () => {
    useDefaultGenesis();
    const d = fakeDatum({
      status: "Funded",
      fundedAmount: 10_000_000n,
      reservations: [{ providerPkh: OPERATOR_PKH, amount: 10_000_000n, yieldBps: 520n, poolId: "" }],
    });
    const decoded = decodeDatum(deserializeDatum(serializeData(encodeDatum(d))));
    expect(decoded.status).toBe("Funded");
    expect(decoded.fundedAmount).toBe(10_000_000n);
    expect(decoded.reservations).toEqual(d.reservations);
    expect(decoded.version).toBe(1n);
  });
});

describe("fund plan", () => {
  it("partial fund stays PartiallyFunded; exact remainder completes", () => {
    useDefaultGenesis();
    const d = fakeDatum();
    const partial = planFund(d, { providerPkh: OPERATOR_PKH, amount: 4_000_000n, yieldBps: 100n });
    expect(partial.completing).toBe(false);
    expect(partial.next.status).toBe("PartiallyFunded");
    expect(partial.next.fundedAmount).toBe(4_000_000n);
    expect(partial.redeemer.name).toBe("FundCommitment");
    const completing = planFund(partial.next, { providerPkh: OPERATOR_PKH, amount: 6_000_000n, yieldBps: 0n });
    expect(completing.completing).toBe(true);
    expect(completing.next.status).toBe("Funded");
    expect(completing.redeemer.name).toBe("CompleteFunding");
    expect(completing.next.reservations).toHaveLength(2);
    expect(completing.next.version).toBe(3n);
  });

  it("rejects over-target funding and non-positive amounts", () => {
    useDefaultGenesis();
    expect(() => planFund(fakeDatum(), { providerPkh: OPERATOR_PKH, amount: 10_000_001n, yieldBps: 0n })).toThrowError(OnchainMappingError);
    expect(() => planFund(fakeDatum(), { providerPkh: OPERATOR_PKH, amount: 0n, yieldBps: 0n })).toThrowError(/amount must be > 0/);
    expect(() => planFund(fakeDatum({ status: "Draft" }), { providerPkh: OPERATOR_PKH, amount: 1n, yieldBps: 0n })).toThrowError(/expected Published/);
  });
});

describe("settle plans + waterfall summary", () => {
  const fundedDatum = () =>
    fakeDatum({
      status: "Funded",
      targetAmount: 100_000_000n,
      fundedAmount: 100_000_000n,
      collateralAmount: 110_000_000n,
      reservations: [{ providerPkh: OPERATOR_PKH, amount: 100_000_000n, yieldBps: 500n, poolId: "" }],
    });

  it("prepare locks the next-version nonce and planned repayment", () => {
    useDefaultGenesis();
    const plan = planPrepareSettle(fundedDatum(), 105_000_000n);
    expect(plan.next.status).toBe("Settling");
    expect(plan.next.settlementNonce).toBe(2n);
    expect(plan.next.plannedRepayment).toBe(105_000_000n);
    expect(plan.redeemer).toEqual({ name: "PrepareSettle", repaymentInput: 105_000_000n });
  });

  it("execute derives full repayment and emits principal/yield/collateral payouts in order", () => {
    useDefaultGenesis();
    const settling = { ...planPrepareSettle(fundedDatum(), 105_000_000n).next };
    const exec = planExecuteSettle(settling);
    expect(exec.repayment).toBe(105_000_000n); // 100 ADA principal + 5% yield
    expect(exec.redeemer).toEqual({ name: "ExecuteSettle", repaymentInput: 105_000_000n });
    expect(exec.payouts.map((p) => p.kind)).toEqual(["principal", "yield", "collateral"]);
    expect(exec.payouts[0]!.amount).toBe(100_000_000n);
    expect(exec.payouts[1]!.amount).toBe(5_000_000n);
    expect(exec.payouts[2]!.amount).toBe(110_000_000n);
    const summary = summarizeWaterfall(settling, exec.repayment);
    expect(summary).toEqual({
      repaymentLovelace: 105_000_000,
      feeLovelace: 0,
      penaltyLovelace: 0,
      principalLovelace: 100_000_000,
      yieldLovelace: 5_000_000,
      residualLovelace: 0,
      collateralLovelace: 110_000_000,
    });
  });
});

describe("engine waterfall parity (mirror vs src/server/waterfall)", () => {
  function parity(
    commitment: Commitment,
    reservations: Reservation[],
    params: ProtocolParams,
    repayment: number,
  ) {
    const engine = computeWaterfall({ commitment, reservations, params, repaymentInput: repayment });
    const rs = reservations
      .filter((r) => r.status === "active")
      .map((r) => ({ providerPkh: OPERATOR_PKH, amount: BigInt(r.amount), yieldBps: BigInt(r.yieldBps), poolId: "" }));
    const d = fakeDatum({
      reservations: rs,
      settlementFeeBps: BigInt(params.settlementFeeBps),
      collateralAmount: BigInt(commitment.collateral.postedAmount),
    });
    const summary = summarizeWaterfall(d, BigInt(repayment));
    const sumRole = (role: string) => engine.lines.filter((l) => l.role === role).reduce((s, l) => s + l.amount, 0);
    expect(summary.feeLovelace).toBe(sumRole("protocol_fee"));
    expect(summary.principalLovelace).toBe(sumRole("provider_principal"));
    expect(summary.yieldLovelace).toBe(sumRole("provider_yield"));
    expect(summary.residualLovelace).toBe(sumRole("originator_remainder"));
    expect(engine.conservation.difference).toBe(0);
    return summary;
  }

  it("fixture 1: two providers, fee-bearing full repayment", () => {
    useDefaultGenesis();
    const reservations = [
      fakeReservation({ id: "RS-1", amount: 6_000_000, yieldBps: 520 }),
      fakeReservation({ id: "RS-2", amount: 4_000_000, yieldBps: 300 }),
    ];
    const params = fakeParams({ settlementFeeBps: 25 });
    const repayment = Number(engineFullRepayment(reservations));
    expect(repayment).toBe(10_432_000); // 10,000,000 + 312,000 + 120,000
    const summary = parity(fakeCommitment(), reservations, params, repayment);
    expect(summary.feeLovelace).toBe(26_080);
    expect(summary.principalLovelace).toBe(10_000_000);
  });

  it("fixture 2: shortfall repayment caps principal pro-rata", () => {
    useDefaultGenesis();
    const reservations = [fakeReservation({ amount: 10_000_000, yieldBps: 1000 })];
    const params = fakeParams({ settlementFeeBps: 0 });
    const summary = parity(fakeCommitment(), reservations, params, 5_000_000);
    expect(summary.principalLovelace).toBe(5_000_000);
    expect(summary.yieldLovelace).toBe(0);
    expect(summary.residualLovelace).toBe(0);
    expect(fullRepaymentOf([{ providerPkh: OPERATOR_PKH, amount: 10_000_000n, yieldBps: 1000n, poolId: "" }])).toBe(11_000_000n);
  });
});

describe("fundCommitmentOnChain (injected seams)", () => {
  it("activates a Draft lock then completes funding as sole provider", async () => {
    useDefaultGenesis();
    const draft = fakeDatum({ status: "Draft", opensSlot: 100, closesSlot: 150, maturitySlot: 200 });
    const published = { ...draft, status: "Published" as const, version: 2n };
    let fakeSlot = 50;
    const sequence: CommitmentDatumData[] = [draft, published];
    let resolveCalls = 0;
    const seen: LifecycleStep[] = [];
    const outcome = await fundCommitmentOnChain(
      { commitment: fakeCommitment(), reservations: [] },
      {
        getOperator: async () => fakeOperator(),
        resolveCommitment: async () => ({
          datum: sequence[Math.min(resolveCalls++, sequence.length - 1)]!,
          utxo: {} as ResolvedOnchain["utxo"],
          lovelace: 11_000_000n,
        }),
        submitStep: async ({ step }) => {
          seen.push(step);
          if (step.action === "activate") fakeSlot = 100; // window opens right after activation lands
          return { txHash: step.action === "activate" ? "11".repeat(32) : "22".repeat(32), scriptAddress: "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava", feeLovelace: 200_000 };
        },
        nowSlot: () => fakeSlot,
        windowPollMs: 0,
        fetchTxInfo: async () => ({ block_height: 5_517_000, block_slot: 141_000_000 }),
        blockPollAttempts: 1,
        blockPollDelayMs: 0,
      },
    );
    expect(seen.map((s) => s.action)).toEqual(["activate", "completeFunding"]);
    expect(seen[0]!.redeemer.name).toBe("PublishCommitment");
    expect(seen[1]!.redeemer).toEqual({ name: "CompleteFunding", providerPkh: OPERATOR_PKH, amount: 10_000_000n, yieldBps: 0n, poolId: "" });
    expect(seen[1]!.continuingLovelace).toBe(21_000_000n); // 11 collateral + 10 funded
    expect(outcome.completing).toBe(true);
    expect(outcome.fundStep.txHash).toBe("22".repeat(32));
    expect(outcome.activateStep?.txHash).toBe("11".repeat(32));
  });
});

describe("settleCommitmentOnChain (injected seams)", () => {
  function sequenceDeps(funded: CommitmentDatumData, settling: CommitmentDatumData, seen: LifecycleStep[]) {
    const sequence = [funded, settling];
    let calls = 0;
    return {
      getOperator: async () => fakeOperator(),
      resolveCommitment: async (): Promise<ResolvedOnchain> => ({
        datum: sequence[Math.min(calls++, sequence.length - 1)]!,
        utxo: {} as ResolvedOnchain["utxo"],
        lovelace: 21_000_000n,
      }),
      submitStep: async ({ step }: { step: LifecycleStep }) => {
        seen.push(step);
        return {
          txHash: step.action === "prepareSettle" ? "33".repeat(32) : "44".repeat(32),
          scriptAddress: "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava",
          feeLovelace: 200_000,
        };
      },
      fetchTxInfo: async () => ({ block_height: 5_517_100, block_slot: 141_100_000 }),
      blockPollAttempts: 1,
      blockPollDelayMs: 0,
    };
  }

  it("prepares then executes with the deterministic summary", async () => {
    useDefaultGenesis();
    const funded = fakeDatum({
      status: "Funded",
      targetAmount: 100_000_000n,
      fundedAmount: 100_000_000n,
      collateralAmount: 110_000_000n,
      reservations: [{ providerPkh: OPERATOR_PKH, amount: 100_000_000n, yieldBps: 500n, poolId: "" }],
    });
    const settling = { ...funded, status: "Settling" as const, version: 2n, settlementNonce: 2n, plannedRepayment: 105_000_000n };
    const seen: LifecycleStep[] = [];
    const outcome = await settleCommitmentOnChain(
      { commitment: fakeCommitment({ targetAmount: 100_000_000 }), reservations: [], repaymentLovelace: 105_000_000 },
      sequenceDeps(funded, settling, seen),
    );
    expect(seen.map((s) => s.action)).toEqual(["prepareSettle", "executeSettle"]);
    expect(outcome.repaymentLovelace).toBe(105_000_000);
    expect(outcome.summary.principalLovelace).toBe(100_000_000);
    expect(outcome.summary.yieldLovelace).toBe(5_000_000);
    expect(outcome.summary.collateralLovelace).toBe(110_000_000);
    expect(outcome.prepareStep?.txHash).toBe("33".repeat(32));
    expect(outcome.executeStep.txHash).toBe("44".repeat(32));
  });

  it("rejects below-minimum repayment before any step is submitted", async () => {
    useDefaultGenesis();
    const funded = fakeDatum({
      status: "Funded",
      fundedAmount: 10_000_000n,
      reservations: [{ providerPkh: OPERATOR_PKH, amount: 10_000_000n, yieldBps: 500n, poolId: "" }],
    });
    const seen: LifecycleStep[] = [];
    await expect(
      settleCommitmentOnChain(
        { commitment: fakeCommitment(), reservations: [], repaymentLovelace: 10_000_000 },
        sequenceDeps(funded, funded, seen),
      ),
    ).rejects.toThrowError(/below the required minimum/);
    expect(seen).toHaveLength(0);
  });
});
