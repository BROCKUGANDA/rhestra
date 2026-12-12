import { createHash } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolvePlutusScriptHash, serializeData, serializePlutusScript } from "@meshsdk/core";
import type { Commitment, ProtocolParams, Reservation } from "@/lib/protocol/types";
import {
  assertSettlementScale,
  encodeDatum,
  engineCommitmentToDatum,
  OnchainMappingError,
} from "@/server/chain/commitment-data";
import { parameterizedSpendCode, publishCommitmentOnChain } from "@/server/chain/publish";
import { slotToTimestamp, timestampToSlot } from "@/server/chain/genesis";
import type { OperatorContext } from "@/server/chain/operator-wallet";

/**
 * On-chain publish: datum mapping + service orchestration with injected
 * fakes (no network). The embedded spend code is checked against the
 * deployed preprod manifest in DEPLOYMENT.md (script hash/address for
 * commitment.commitment.spend with PREPROD_SYSTEM_START_MS=1655683200000,
 * PREPROD_SLOT_LENGTH_MS=1000), so a stale code copy fails loudly here.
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

function fakeParams(): ProtocolParams {
  return {
    settlementFeeBps: 25,
    originationFeeBps: 40,
    minCollateralRatioBps: 11_000,
    maxFundingWindowDays: 45,
    minCommitmentLovelace: 10_000_000,
    treasuryAddress: "addr_test1qrhestratreasury0x7ucm5e2g8v3k",
    disputeBondLovelace: 250_000_000,
    version: 3,
    updatedAt: SYSTEM_START,
    history: [],
  } as ProtocolParams;
}

function fakeCommitment(overrides: Partial<Commitment> = {}): Commitment {
  const opensAt = SYSTEM_START + 100_000_000; // slot 100_000
  return {
    id: "CM-TEST99",
    orgId: "org_kilifi",
    orgName: "Kilifi",
    title: "Test commitment for on-chain publish",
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
    fundingWindow: { opensAt, closesAt: SYSTEM_START + 150_000_000 },
    beneficiary: { label: "Beneficiary", address: "addr_test1qzben00" },
    originator: { label: "Org", address: "addr_test1qzorigin00" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 11_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 520 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 3,
    ...overrides,
  } as Commitment;
}

function fakeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "RS-1",
    commitmentId: "CM-TEST99",
    providerId: "p_demo",
    providerLabel: "Demo Provider",
    poolId: "pool_alpha",
    amount: 6_000_000,
    yieldBps: 520,
    status: "active",
    createdAt: SYSTEM_START,
    lockUntil: SYSTEM_START + 150_000_000,
    ...overrides,
  } as Reservation;
}

describe("genesis slot conversion", () => {
  it("converts timestamps to slots with the verified preprod params", () => {
    useDefaultGenesis();
    expect(timestampToSlot(SYSTEM_START)).toBe(0);
    expect(timestampToSlot(SYSTEM_START + 100_000 * 1000)).toBe(100_000);
    expect(slotToTimestamp(100_000)).toBe(SYSTEM_START + 100_000_000);
  });
});

describe("engineCommitmentToDatum", () => {
  it("maps amounts to bigint lovelace and timestamps to slots", () => {
    useDefaultGenesis();
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment(),
      reservations: [],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    expect(d.status).toBe("Draft");
    expect(d.targetAmount).toBe(10_000_000n);
    expect(d.collateralAmount).toBe(11_000_000n);
    expect(d.collateralRequiredBps).toBe(11_000n);
    expect(d.settlementFeeBps).toBe(25n);
    expect(d.originationFeeBps).toBe(40n);
    expect(d.providerYieldBps).toBe(520n);
    expect(d.minCommitment).toBe(10_000_000n);
    expect(d.disputeBond).toBe(250_000_000n);
    expect(d.opensSlot).toBe(100_000);
    expect(d.closesSlot).toBe(150_000);
    expect(d.maturitySlot).toBe(200_000);
    expect(d.assetPolicy).toBe("");
    expect(d.assetName).toBe("");
    expect(d.version).toBe(3n);
    // id is the UTF-8 hex of the engine id (deterministic, reversible).
    expect(Buffer.from(d.id, "hex").toString("utf8")).toBe("CM-TEST99");
    expect(d.originatorPkh).toBe(OPERATOR_PKH);
    // Unparseable demo beneficiary address falls back to the operator pkh.
    expect(d.beneficiaryPkh).toBe(OPERATOR_PKH);
    // Evidence fallback: sha256(id|title), 32-byte hex.
    const expected = createHash("sha256")
      .update("CM-TEST99|Test commitment for on-chain publish")
      .digest("hex");
    expect(d.evidenceHash).toBe(expected);
  });

  it("uses the first evidence sha256 when present", () => {
    useDefaultGenesis();
    const sha = "ab".repeat(32);
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment({
        evidence: [
          { id: "EV-1", label: "doc", sha256: sha, sizeBytes: 1, contentType: "application/pdf", disclosedTo: "public", publishedAt: SYSTEM_START, txHash: "cd".repeat(32) },
        ],
      }),
      reservations: [],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    expect(d.evidenceHash).toBe(sha);
  });

  it("maps reservations: amounts/yield exact, poolId hex-encoded", () => {
    useDefaultGenesis();
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment(),
      reservations: [fakeReservation()],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    expect(d.reservations).toHaveLength(1);
    expect(d.reservations[0]!.amount).toBe(6_000_000n);
    expect(d.reservations[0]!.yieldBps).toBe(520n);
    expect(d.reservations[0]!.poolId).toBe(Buffer.from("pool_alpha", "utf8").toString("hex"));
    expect(d.reservations[0]!.providerPkh).toBe(OPERATOR_PKH);
  });

  it("refuses non-ADA assets instead of fabricating a policy", () => {
    useDefaultGenesis();
    expect(() =>
      engineCommitmentToDatum({
        commitment: fakeCommitment({ asset: "tusdm" }),
        reservations: [],
        params: fakeParams(),
        operatorPkh: OPERATOR_PKH,
      })
    ).toThrowError(OnchainMappingError);
    try {
      engineCommitmentToDatum({
        commitment: fakeCommitment({ asset: "tusdm" }),
        reservations: [],
        params: fakeParams(),
        operatorPkh: OPERATOR_PKH,
      });
    } catch (e) {
      expect((e as OnchainMappingError).code).toBe("unsupported_onchain_asset");
    }
  });

  it("encodes a 33-field datum that Mesh can serialise", () => {
    useDefaultGenesis();
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment(),
      reservations: [fakeReservation()],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    const hex = serializeData(encodeDatum(d));
    expect(hex).toMatch(/^[0-9a-f]+$/);
    expect(hex.length).toBeGreaterThan(100);
  });
});

describe("settlement scale guard", () => {
  it("rejects a dust fee line at small scale (the run-1/2 lock failure mode)", () => {
    useDefaultGenesis();
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment(), // 10 ADA target, 25 bps fee -> 0.025 ADA fee line
      reservations: [],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    expect(() => assertSettlementScale(d)).toThrowError(/below the validator minimum/);
  });

  it("accepts when every positive line is >= 1 ADA", () => {
    useDefaultGenesis();
    const d = engineCommitmentToDatum({
      commitment: fakeCommitment({
        targetAmount: 10_000_000,
        collateral: { requiredRatioBps: 11_000, postedAmount: 11_000_000, postedAsset: "ada" },
        fees: { originationBps: 0, settlementBps: 0, providerYieldBps: 0 },
      }),
      reservations: [],
      params: fakeParams(),
      operatorPkh: OPERATOR_PKH,
    });
    expect(() => assertSettlementScale(d)).not.toThrow();
  });
});

describe("embedded spend code", () => {
  it("parameterises to the currently deployed preprod script address/hash (DEPLOYMENT.md seventh update)", () => {
    useDefaultGenesis();
    const { address } = serializePlutusScript(
      { code: parameterizedSpendCode(), version: "V3" },
      undefined,
      0
    );
    expect(address).toBe(
      "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava"
    );
    expect(resolvePlutusScriptHash(address)).toBe(
      "1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3"
    );
  });
});
describe("publishCommitmentOnChain (injected builder seam)", () => {
  it("builds, submits via the seam, and polls block info", async () => {
    useDefaultGenesis();
    const seen: { collateral?: bigint; status?: string } = {};
    const fakeOperator = {
      pkh: OPERATOR_PKH,
      provider: {},
      wallet: {},
      address: "addr_test1qqfakexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      providerKind: "koios",
    } as unknown as OperatorContext;
    const { result, block } = await publishCommitmentOnChain(
      {
        commitment: fakeCommitment({
          fees: { originationBps: 0, settlementBps: 0, providerYieldBps: 0 },
        }),
        reservations: [],
        params: fakeParams(),
      },
      {
        getOperator: async () => fakeOperator,
        buildAndSubmit: async ({ datum, collateralLovelace }) => {
          seen.collateral = collateralLovelace;
          seen.status = datum.status;
          return {
            txHash: "ab".repeat(32),
            scriptAddress:
              "addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava",
            feeLovelace: 200_000,
          };
        },
        fetchTxInfo: async () => ({ block_height: 5_516_429, block_slot: 141_000_000 }),
        blockPollAttempts: 1,
        blockPollDelayMs: 0,
      }
    );
    expect(result.txHash).toBe("ab".repeat(32));
    expect(seen.collateral).toBe(11_000_000n);
    expect(seen.status).toBe("Draft");
    expect(block.blockHeight).toBe(5_516_429);
    expect(block.slot).toBe(141_000_000);
  });

  it("fails before building when the scale guard trips", async () => {
    useDefaultGenesis();
    let built = false;
    await expect(
      publishCommitmentOnChain(
        { commitment: fakeCommitment(), reservations: [], params: fakeParams() },
        {
          getOperator: async () =>
            ({ pkh: OPERATOR_PKH }) as unknown as OperatorContext,
          buildAndSubmit: async () => {
            built = true;
            throw new Error("must not build");
          },
          blockPollAttempts: 0,
          blockPollDelayMs: 0,
        }
      )
    ).rejects.toThrowError(/below the validator minimum/);
    expect(built).toBe(false);
  });
});
