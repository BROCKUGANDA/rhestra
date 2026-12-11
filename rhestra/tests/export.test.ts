import { describe, expect, it } from "vitest";

import type { CommitmentDetail } from "@/lib/protocol/api";
import type { Commitment, Reservation } from "@/lib/protocol/types";
import {
  TREASURY_CSV_COLUMNS,
  buildEvidenceBundle,
  buildTreasuryCsv,
  csvEscape,
  evidenceBundleFileName,
  hasTreasuryRows,
  treasuryExportFileName,
} from "@/lib/client/export";

const org = { id: "org_solara", name: "SolaraWorks" };

function commitment(over: Partial<Commitment> = {}): Commitment {
  return {
    id: "CM-TEST1",
    orgId: "org_solara",
    orgName: "SolaraWorks",
    title: 'Solar "Phase, 1" installs',
    description: "",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 40_000_000_000,
    fundedAmount: 10_000_000_000,
    returnedAmount: 0,
    status: "partially_funded",
    riskCategory: "low",
    createdAt: 1_700_000_000_000,
    maturityAt: 1_800_000_000_000,
    fundingWindow: { opensAt: 1_700_000_000_000, closesAt: 1_710_000_000_000 },
    beneficiary: { label: "Beneficiary", address: "addr_test1qzben00" },
    originator: { label: "SolaraWorks", address: "addr_test1qzorig0" },
    collateral: { requiredRatioBps: 11_000, postedAmount: 11_000_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 520 },
    evidence: [],
    attestations: [],
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 1,
    ...over,
  };
}

function reservation(over: Partial<Reservation> = {}): Reservation {
  return {
    id: "RSV-1",
    commitmentId: "CM-TEST1",
    providerId: "p_demo",
    providerLabel: "Keziah, Okafor",
    amount: 10_000_000_000,
    yieldBps: 520,
    status: "active",
    createdAt: 1_700_100_000_000,
    lockUntil: 1_800_000_000_000,
    ...over,
  };
}

describe("csvEscape", () => {
  it("quotes cells containing commas, quotes, or newlines and doubles quotes", () => {
    expect(csvEscape("a,b")).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape("line1\nline2")).toBe('"line1\nline2"');
    expect(csvEscape("plain")).toBe("plain");
  });

  it("neutralises spreadsheet formula injection in string cells only", () => {
    expect(csvEscape("=2+2")).toBe("'=2+2");
    expect(csvEscape("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(csvEscape("+cmd")).toBe("'+cmd");
    // Bare numbers (e.g. negative adjustments) are never apostrophe-escaped.
    expect(csvEscape(-5)).toBe("-5");
    expect(csvEscape(0)).toBe("0");
  });

  it("renders null/undefined as empty and booleans bare", () => {
    expect(csvEscape(null)).toBe("");
    expect(csvEscape(undefined)).toBe("");
    expect(csvEscape(true)).toBe("true");
  });
});

describe("buildTreasuryCsv", () => {
  it("emits a header, commitment rows, and linked reservation rows in base units", () => {
    const csv = buildTreasuryCsv({
      org,
      commitments: [commitment()],
      reservations: [reservation()],
    });
    const lines = csv.replace(/\r\n$/, "").split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0].split(",")).toEqual([...TREASURY_CSV_COLUMNS]);
    // Title carries both a comma and quotes: must survive as one quoted cell.
    expect(lines[1]).toContain('"Solar ""Phase, 1"" installs"');
    expect(lines[1]).toContain("40000000000");
    expect(lines[1]).toContain("partially_funded");
    expect(lines[2]).toContain("reservation");
    expect(lines[2]).toContain("RSV-1");
    expect(lines[2]).toContain('"Keziah, Okafor"');
    expect(lines[2]).toContain(new Date(1_800_000_000_000).toISOString());
  });

  it("skips reservations belonging to commitments outside the export", () => {
    const csv = buildTreasuryCsv({
      org,
      commitments: [commitment()],
      reservations: [reservation({ commitmentId: "CM-OTHER9" })],
    });
    const lines = csv.replace(/\r\n$/, "").split("\r\n");
    expect(lines).toHaveLength(2); // header + commitment only
  });

  it("returns a header-only CSV for an org with no commitments", () => {
    const csv = buildTreasuryCsv({ org, commitments: [], reservations: [] });
    expect(csv.replace(/\r\n$/, "").split("\r\n")).toHaveLength(1);
    expect(hasTreasuryRows([])).toBe(false);
    expect(hasTreasuryRows([commitment()])).toBe(true);
  });

  it("builds dated file names", () => {
    const now = new Date("2026-12-11T00:00:00.000Z");
    expect(treasuryExportFileName("org_solara", now)).toBe("rhestra-treasury-org_solara-2026-12-11.csv");
    expect(evidenceBundleFileName("CM-TEST1", now)).toBe("rhestra-evidence-CM-TEST1-2026-12-11.json");
  });
});


describe("buildEvidenceBundle", () => {
  const detail: CommitmentDetail = {
    commitment: commitment({
      evidence: [
        {
          id: "EV-1",
          label: "Invoice",
          sha256: "a".repeat(64),
          sizeBytes: 123,
          contentType: "application/pdf",
          disclosedTo: "public",
          publishedAt: 1_700_200_000_000,
          txHash: "txhash1",
        },
      ],
      attestations: [
        {
          id: "AT-1",
          subject: "CM-TEST1",
          claim: "Delivered",
          issuer: "settlement_oracle",
          status: "attested",
          issuedAt: 1_700_300_000_000,
          txHash: "txhash2",
        },
      ],
    }),
    reservations: [reservation()],
    pools: [],
    waterfallPreview: {
      atFullTarget: {
        inputAmount: 100,
        asset: "ada",
        lines: [],
        feesTotal: 0,
        providersTotal: 100,
        conservation: { input: 100, allocated: 100, difference: 0 },
        shortfall: false,
      },
      atPartial: {
        inputAmount: 70,
        asset: "ada",
        lines: [],
        feesTotal: 0,
        providersTotal: 70,
        conservation: { input: 70, allocated: 70, difference: 0 },
        shortfall: true,
      },
    },
    graphNeighbors: [],
  };

  it("bundles commitment, reservations, evidence, attestations, and waterfall projection", () => {
    const bundle = buildEvidenceBundle(detail, new Date("2026-12-11T00:00:00.000Z"));
    expect(bundle.schema).toBe("rhestra.evidence-bundle/v1");
    expect(bundle.exportedAt).toBe("2026-12-11T00:00:00.000Z");
    expect(bundle.commitment.id).toBe("CM-TEST1");
    expect(bundle.reservations).toHaveLength(1);
    expect(bundle.evidence[0].sha256).toBe("a".repeat(64));
    expect(bundle.attestations[0].claim).toBe("Delivered");
    expect(bundle.waterfallProjection.atFullTarget.inputAmount).toBe(100);
    expect(bundle.waterfallProjection.atPartial.shortfall).toBe(true);
    // Bundle must be JSON-serialisable as-is for the Blob download.
    expect(() => JSON.stringify(bundle)).not.toThrow();
  });

  it("handles a commitment with no evidence, attestations, or reservations", () => {
    const empty: CommitmentDetail = {
      ...detail,
      commitment: commitment(),
      reservations: [],
    };
    const bundle = buildEvidenceBundle(empty);
    expect(bundle.evidence).toEqual([]);
    expect(bundle.attestations).toEqual([]);
    expect(bundle.reservations).toEqual([]);
  });
});
