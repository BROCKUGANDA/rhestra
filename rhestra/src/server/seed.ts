import { createHash } from "crypto";
import type {
  Attestation,
  ChainTxRef,
  Commitment,
  EvidenceRecord,
  Invoice,
  Organization,
  Pool,
  ProtocolParams,
  ProtocolEvent,
  Reservation,
  Subscription,
} from "@/lib/protocol/types";

/**
 * Deterministic seed dataset.
 *
 * Constructed once at first boot, then persisted. Every commitment, pool,
 * reservation and event below is a concrete, internally consistent protocol
 * state: the solar operator's three linked obligations form the reference
 * commitment graph, and all ten protocol states are represented.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface SeedState {
  seededAt: number;
  organizations: Organization[];
  commitments: Commitment[];
  pools: Pool[];
  reservations: Reservation[];
  params: ProtocolParams;
  events: ProtocolEvent[];
  invoices: Invoice[];
  subscriptions: Subscription[];
  txCounter: number;
}

function sha(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Protocol parameters for a fresh (unseeded) deployment. */
export function defaultParams(now = Date.now()): ProtocolParams {
  const past = (days: number, hours = 0) => now - days * DAY - hours * HOUR;
  return {
    settlementFeeBps: 25,
    originationFeeBps: 40,
    minCollateralRatioBps: 11_000,
    maxFundingWindowDays: 45,
    minCommitmentLovelace: 10_000_000,
    treasuryAddress: "addr_test1qrhestratreasury0x7ucm5e2g8v3k",
    disputeBondLovelace: 250_000_000,
    version: 3,
    updatedAt: past(9),
    history: [
      {
        id: "PC-118",
        at: past(9),
        param: "settlementFeeBps",
        from: "30",
        to: "25",
        proposal: "RIP-118: reduce settlement fee after volume milestone",
        approvedBy: "Governance multi-sig (4 of 6)",
        txHash: sha("tx-gov-118"),
      },
      {
        id: "PC-104",
        at: past(23),
        param: "minCollateralRatioBps",
        from: "10,500",
        to: "11,000",
        proposal: "RIP-104: raise minimum collateral coverage to 110%",
        approvedBy: "Governance multi-sig (5 of 6)",
        txHash: sha("tx-gov-104"),
      },
    ],
  };
}

/**
 * Empty protocol state for a real deployment: no organizations,
 * commitments, pools, reservations, events or subscriptions. Views must
 * render their empty states against this shape.
 */
export function emptySeed(now = Date.now()): SeedState {
  return {
    seededAt: now,
    organizations: [],
    commitments: [],
    pools: [],
    reservations: [],
    params: defaultParams(now),
    events: [],
    invoices: [],
    subscriptions: [],
    txCounter: 0,
  };
}

function evidence(
  id: string,
  label: string,
  content: string,
  publishedAt: number,
  txHash: string,
  disclosedTo: EvidenceRecord["disclosedTo"] = "counterparties",
  contentType = "application/pdf",
  sizeBytes = 128_000
): EvidenceRecord {
  return {
    id,
    label,
    sha256: sha(content),
    sizeBytes,
    contentType,
    disclosedTo,
    publishedAt,
    txHash,
  };
}

function attestation(
  id: string,
  subject: string,
  claim: string,
  issuer: Attestation["issuer"],
  status: Attestation["status"],
  issuedAt: number,
  txHash: string,
  evidenceId?: string,
  note?: string
): Attestation {
  return { id, subject, claim, issuer, status, issuedAt, txHash, evidenceId, note };
}

export function buildSeed(now = Date.now()): SeedState {
  const T = (offsetMs: number) => now + offsetMs;
  const past = (days: number, hours = 0) => T(-(days * DAY) - hours * HOUR);
  const future = (days: number, hours = 0) => T(days * DAY + hours * HOUR);

  const A = "addr_test1"; // preprod-shaped addresses (simulated)
  const org = (
    id: string,
    name: string,
    kind: Organization["kind"],
    suffix: string,
    treasuryLovelace: number,
    treasuryTusdm: number
  ): Organization => ({
    id,
    name,
    kind,
    address: `addr_test1qz${suffix}7ucm5e2g8v3k9m4p`,
    treasuryLovelace,
    treasuryTusdm,
    collateralCommitted: 0,
    createdAt: past(120),
  });

  const organizations: Organization[] = [
    org("org_solara", "Solara Grid Works", "energy_operator", "solara9x", 48_000_000_000, 6_000_000_000),
    org("org_kilifi", "Kilifi Solar Collective", "energy_operator", "kilifi4r", 22_500_000_000, 2_400_000_000),
    org("org_amani", "Amani Foods Ltd", "smb", "amani2p", 9_800_000_000, 12_500_000_000),
    org("org_dao", "Ledger Defence DAO", "dao", "lddao6t", 61_000_000_000, 8_000_000_000),
    org("org_mwangaza", "Mwangaza Infrastructure Partners", "institutional", "mwanga8c", 74_000_000_000, 3_200_000_000),
    org("org_horizon", "Horizon Ledger Studio", "smb", "horizn1d", 6_400_000_000, 4_100_000_000),
    org("org_rhestra", "RHESTRA Ops", "platform", "rhestr0a", 15_000_000_000, 0),
  ];

  const commitments: Commitment[] = [];
  const reservations: Reservation[] = [];
  const events: ProtocolEvent[] = [];

  const baseCommitment = (
    p: Partial<Commitment> & {
      id: string;
      orgId: string;
      orgName: string;
      title: string;
      description: string;
      category: Commitment["category"];
      asset: Commitment["asset"];
      targetAmount: number;
      status: Commitment["status"];
      maturityAt: number;
      fundingWindow: { opensAt: number; closesAt: number };
      createdAt: number;
    }
  ): Commitment => ({
    id: p.id,
    orgId: p.orgId,
    orgName: p.orgName,
    title: p.title,
    description: p.description,
    category: p.category,
    asset: p.asset,
    targetAmount: p.targetAmount,
    fundedAmount: 0,
    returnedAmount: 0,
    status: p.status,
    riskCategory: p.riskCategory ?? "low",
    createdAt: p.createdAt,
    publishedAt: p.publishedAt,
    fundedAt: p.fundedAt,
    settledAt: p.settledAt,
    closedAt: p.closedAt,
    maturityAt: p.maturityAt,
    fundingWindow: p.fundingWindow,
    beneficiary: p.beneficiary ?? { label: "Beneficiary", address: `${A}qbeneficiary00` },
    originator: {
      label: p.orgName,
      address: organizations.find((o) => o.id === p.orgId)?.address ?? `${A}qorigin00`,
    },
    collateral: {
      requiredRatioBps: p.collateral?.requiredRatioBps ?? 11_000,
      postedAmount: p.collateral?.postedAmount ?? 0,
      postedAsset: p.collateral?.postedAsset ?? "ada",
      releasedAt: p.collateral?.releasedAt,
    },
    fees: p.fees ?? { originationBps: 40, settlementBps: 25, providerYieldBps: 470 },
    evidence: p.evidence ?? [],
    attestations: p.attestations ?? [],
    graph: p.graph ?? { dependsOn: [], blocks: [] },
    txs: p.txs ?? [],
    version: p.version ?? 1,
    settlementNonce: p.settlementNonce,
  });

  let txSeedCounter = 0;
  const tx = (
    purpose: ChainTxRef["purpose"],
    at: number
  ): ChainTxRef => ({
    purpose,
    txHash: sha(`seed:${purpose}:${++txSeedCounter}`),
    feeLovelace: 168_000 + (txSeedCounter % 7) * 1_977,
    // Seeded history is illustrative: no chain submission backs it, so the
    // record is local (no block/slot) rather than a fake confirmation.
    blockHeight: 0,
    slot: 0,
    at,
    status: "local",
    source: "engine",
  });

  /* ---------------- The reference commitment graph: Solara Grid Works ---------------- */

  const solProc = baseCommitment({
    id: "CM-SOLPROC",
    orgId: "org_solara",
    orgName: "Solara Grid Works",
    title: "Solar array procurement - Mombasa phase 2",
    description:
      "Procurement settlement for 1,240 bifacial modules and 14 inverters, payable to supplier on delivery acceptance. Reference obligation for the phase 2 build-out.",
    category: "procurement",
    asset: "ada",
    targetAmount: 320_000_000_000, // 320,000 ADA
    status: "settled",
    riskCategory: "minimal",
    createdAt: past(46),
    publishedAt: past(44),
    fundedAt: past(41),
    settledAt: past(26),
    closedAt: past(26),
    maturityAt: past(27),
    fundingWindow: { opensAt: past(44), closesAt: past(41) },
    beneficiary: { label: "Coastline Photovoltaics Ltd", address: `${A}qcoastpv5520` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 352_000_000_000, postedAsset: "ada", releasedAt: past(26) },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 380 },
    evidence: [
      evidence("EV-SOLPROC-1", "Supply contract (executed)", "solara-procurement-contract-v3-signed", past(45), sha("tx-evidence-1"), "public", "application/pdf", 1_240_318),
      evidence("EV-SOLPROC-2", "Delivery acceptance certificate", "mombasa-phase2-delivery-acceptance", past(28), sha("tx-evidence-2"), "counterparties", "application/pdf", 402_119),
    ],
    attestations: [
      attestation("AT-SOLPROC-1", "repayment_authorized", "Supplier confirmed receipt; repayment authorized for settlement window.", "settlement_oracle", "attested", past(27), sha("tx-att-1")),
    ],
    graph: { dependsOn: [], blocks: ["CM-SOLINSTALL"] },
    txs: [tx("publish", past(44)), tx("collateral_lock", past(44)), tx("fund", past(41)), tx("settle_prepare", past(26, 1)), tx("settle_execute", past(26))],
    version: 6,
  });
  solProc.fundedAmount = solProc.targetAmount;
  solProc.returnedAmount = 320_093_750_000;
  commitments.push(solProc);

  const solInstall = baseCommitment({
    id: "CM-SOLINSTALL",
    orgId: "org_solara",
    orgName: "Solara Grid Works",
    title: "Installation milestone payment - grid tie-in",
    description:
      "Milestone payment to the installation crew for the grid tie-in stage. Cannot settle until procurement acceptance (CM-SOLPROC) and the commissioned milestone conditions are satisfied.",
    category: "infrastructure_milestones",
    asset: "ada",
    targetAmount: 180_000_000_000,
    status: "funded",
    riskCategory: "low",
    createdAt: past(24),
    publishedAt: past(23),
    fundedAt: past(19),
    maturityAt: future(9, 4),
    fundingWindow: { opensAt: past(23), closesAt: future(2) },
    beneficiary: { label: "Taita Gridworks Crew Co-op", address: `${A}qtaitacr7701` },
    collateral: { requiredRatioBps: 11_500, postedAmount: 207_000_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 520 },
    evidence: [
      evidence("EV-SOLINST-1", "Milestone schedule (contract schedule B)", "solara-install-milestone-schedule-b", past(24), sha("tx-evidence-3"), "counterparties", "application/pdf", 88_400),
      evidence("EV-SOLINST-2", "Commissioning checklist - 61% complete", "commissioning-checklist-w41", past(3), sha("tx-evidence-4"), "counterparties", "application/pdf", 66_940),
    ],
    attestations: [
      attestation("AT-SOLINST-1", "milestone_progress", "Crew sign-off 61% complete; final sign-off pending.", "originator", "attested", past(3), sha("tx-att-2"), "EV-SOLINST-2"),
    ],
    graph: { dependsOn: ["CM-SOLPROC"], blocks: ["CM-SOLMAINT"] },
    txs: [tx("publish", past(23)), tx("collateral_lock", past(23)), tx("fund", past(21)), tx("fund", past(19))],
    version: 4,
  });
  solInstall.fundedAmount = solInstall.targetAmount;
  commitments.push(solInstall);

  const solMaint = baseCommitment({
    id: "CM-SOLMAINT",
    orgId: "org_solara",
    orgName: "Solara Grid Works",
    title: "Maintenance reserve - Q1 servicing window",
    description:
      "Reserve obligation covering the first quarterly servicing window. Funding dependent on the installation milestone completing its commissioning stage.",
    category: "recurring_obligation",
    asset: "ada",
    targetAmount: 64_000_000_000,
    status: "partially_funded",
    riskCategory: "low",
    createdAt: past(12),
    publishedAt: past(11),
    maturityAt: future(31),
    fundingWindow: { opensAt: past(11), closesAt: future(3, 6) },
    beneficiary: { label: "Rift Valley Service Group", address: `${A}qriftsvc9033` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 70_400_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 440 },
    evidence: [
      evidence("EV-SOLMAINT-1", "Service agreement (annual)", "solara-service-agreement-q1", past(12), sha("tx-evidence-5"), "counterparties", "application/pdf", 210_772),
    ],
    graph: { dependsOn: ["CM-SOLINSTALL"], blocks: [] },
    txs: [tx("publish", past(11)), tx("collateral_lock", past(11)), tx("fund", past(10))],
    version: 3,
  });
  solMaint.fundedAmount = 37_120_000_000; // 58%
  commitments.push(solMaint);

  reservations.push(
    {
      id: "RS-7K21QA",
      commitmentId: "CM-SOLPROC",
      providerId: "p_vertex",
      providerLabel: "Vertex Liquidity Desk",
      poolId: "pool_alpha",
      amount: 320_000_000_000,
      yieldBps: 380,
      status: "repaid",
      createdAt: past(41),
      lockUntil: past(27),
      settledAt: past(26),
      repaidAmount: 320_000_000_000,
      yieldedAmount: 8_586_666_666,
    },
    {
      id: "RS-3M84BX",
      commitmentId: "CM-SOLINSTALL",
      providerId: "p_demo",
      providerLabel: "Keziah Okafor",
      poolId: "pool_alpha",
      amount: 96_000_000_000,
      yieldBps: 520,
      status: "active",
      createdAt: past(21),
      lockUntil: future(9, 4),
    },
    {
      id: "RS-9P15CF",
      commitmentId: "CM-SOLINSTALL",
      providerId: "p_dao",
      providerLabel: "Ledger Defence DAO Treasury",
      poolId: "pool_glacier",
      amount: 84_000_000_000,
      yieldBps: 520,
      status: "active",
      createdAt: past(19),
      lockUntil: future(9, 4),
    },
    {
      id: "RS-2T66HL",
      commitmentId: "CM-SOLMAINT",
      providerId: "p_ind1",
      providerLabel: "Ayo T.",
      poolId: "pool_alpha",
      amount: 22_120_000_000,
      yieldBps: 440,
      status: "active",
      createdAt: past(10),
      lockUntil: future(31),
    },
    {
      id: "RS-5W90KN",
      commitmentId: "CM-SOLMAINT",
      providerId: "p_dao",
      providerLabel: "Ledger Defence DAO Treasury",
      poolId: "pool_glacier",
      amount: 15_000_000_000,
      yieldBps: 440,
      status: "active",
      createdAt: past(10),
      lockUntil: future(31),
    }
  );

  /* ---------------- Kilifi Solar Collective ---------------- */

  const kilifi = baseCommitment({
    id: "CM-KILIFI",
    orgId: "org_kilifi",
    orgName: "Kilifi Solar Collective",
    title: "Mini-grid expansion tranche - Kaloleni",
    description:
      "Working-capital funding for the Kaloleni mini-grid expansion tranche. Repayment source is the collective's metered revenue settlement scheduled with the county offtaker.",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 420_000_000_000,
    status: "published",
    riskCategory: "moderate",
    createdAt: past(6),
    publishedAt: past(5),
    maturityAt: future(38),
    fundingWindow: { opensAt: past(5), closesAt: future(6) },
    beneficiary: { label: "Kaloleni Offtake Account", address: `${A}qkalolen4412` },
    collateral: { requiredRatioBps: 12_500, postedAmount: 525_000_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 710 },
    evidence: [
      evidence("EV-KILIFI-1", "Offtake agreement (county settlement)", "kilofi-county-offtake-signed", past(7), sha("tx-evidence-6"), "counterparties", "application/pdf", 980_233),
      evidence("EV-KILIFI-2", "Metered revenue statement - last quarter", "kilifi-revenue-q3", past(7), sha("tx-evidence-7"), "counterparties", "application/pdf", 148_512),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(5)), tx("collateral_lock", past(5))],
    version: 2,
  });
  commitments.push(kilifi);

  const kilifiDraft = baseCommitment({
    id: "CM-KILIFI2",
    orgId: "org_kilifi",
    orgName: "Kilifi Solar Collective",
    title: "Battery storage order - Kilifi phase 3",
    description:
      "Draft obligation for LFP battery cabinets for phase 3. Awaiting the supplier's final quotation and the collateral top-up before publishing.",
    category: "procurement",
    asset: "ada",
    targetAmount: 150_000_000_000,
    status: "draft",
    riskCategory: "low",
    createdAt: past(1, 3),
    maturityAt: future(44),
    fundingWindow: { opensAt: future(4), closesAt: future(18) },
    beneficiary: { label: "Sahara Power Storage Ltd", address: `${A}qsaharap3310` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 0, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 560 },
    graph: { dependsOn: [], blocks: [] },
    txs: [],
    version: 1,
  });
  commitments.push(kilifiDraft);

  const kilifiPump = baseCommitment({
    id: "CM-KILIFI3",
    orgId: "org_kilifi",
    orgName: "Kilifi Solar Collective",
    title: "Solar pump shipment settlement",
    description:
      "Payment obligation for 34 solar irrigation pumps. Repayment authorized by the settlement oracle after delivery scan verification; waterfall is prepared and awaiting execution.",
    category: "renewable_energy",
    asset: "ada",
    targetAmount: 88_000_000_000,
    status: "settling",
    riskCategory: "low",
    createdAt: past(33),
    publishedAt: past(32),
    fundedAt: past(28),
    maturityAt: future(0, 7),
    fundingWindow: { opensAt: past(32), closesAt: past(28) },
    beneficiary: { label: "Pumpsource Traders", address: `${A}qpumpsrc2211` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 96_800_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 480 },
    evidence: [
      evidence("EV-KILIFI3-1", "Purchase order 2231", "pumpsource-po-2231", past(33), sha("tx-evidence-8"), "counterparties", "application/pdf", 310_440),
      evidence("EV-KILIFI3-2", "Delivery scan report", "pumpsource-delivery-scan", past(0, 3), sha("tx-evidence-9"), "public", "application/pdf", 74_010),
    ],
    attestations: [
      attestation("AT-KILIFI3-1", "repayment_authorized", "Delivery scans verified; repayment authorized.", "settlement_oracle", "attested", past(0, 1), sha("tx-att-3"), "EV-KILIFI3-2"),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(32)), tx("collateral_lock", past(32)), tx("fund", past(28)), tx("settle_prepare", past(0, 1))],
    version: 5,
  });
  kilifiPump.fundedAmount = kilifiPump.targetAmount;
  kilifiPump.settlementNonce = sha("nonce:kilifi3");
  commitments.push(kilifiPump);

  reservations.push(
    {
      id: "RS-4D77MR",
      commitmentId: "CM-KILIFI3",
      providerId: "p_mara",
      providerLabel: "Mara Basin Fund",
      poolId: "pool_aurora",
      amount: 88_000_000_000,
      yieldBps: 480,
      status: "active",
      createdAt: past(28),
      lockUntil: future(0, 7),
    }
  );

  /* ---------------- Amani Foods ---------------- */

  const amani = baseCommitment({
    id: "CM-AMANI",
    orgId: "org_amani",
    orgName: "Amani Foods Ltd",
    title: "Export receivable settlement - produce order 4471",
    description:
      "Settlement of an export produce order against the buyer's confirmed letter of intent. Denominated in the devnet test stablecoin to mirror a fiat-referenced settlement leg.",
    category: "smb_payments",
    asset: "tusdm",
    targetAmount: 96_000_000_000,
    status: "funded",
    riskCategory: "low",
    createdAt: past(17),
    publishedAt: past(16),
    fundedAt: past(13),
    maturityAt: future(2, 3),
    fundingWindow: { opensAt: past(16), closesAt: past(13) },
    beneficiary: { label: "Gulf Produce Importers", address: `${A}qgulfpro8820` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 105_600_000_000, postedAsset: "tusdm" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 390 },
    evidence: [
      evidence("EV-AMANI-1", "Buyer letter of intent", "amani-loi-4471", past(17), sha("tx-evidence-10"), "counterparties", "application/pdf", 96_204),
      evidence("EV-AMANI-2", "Customs pre-clearance", "amani-customs-preclear", past(15), sha("tx-evidence-11"), "counterparties", "application/pdf", 52_360),
    ],
    attestations: [
      attestation("AT-AMANI-1", "repayment_authorized", "Buyer confirmed settlement date; repayment authorized for the maturity window.", "settlement_oracle", "attested", past(1), sha("tx-att-4")),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(16)), tx("collateral_lock", past(16)), tx("fund", past(13))],
    version: 3,
  });
  amani.fundedAmount = amani.targetAmount;
  commitments.push(amani);

  reservations.push(
    {
      id: "RS-8J32PS",
      commitmentId: "CM-AMANI",
      providerId: "p_sable",
      providerLabel: "Sable & Co Treasury",
      poolId: "pool_aurora",
      amount: 61_000_000_000,
      yieldBps: 390,
      status: "active",
      createdAt: past(13),
      lockUntil: future(2, 3),
    },
    {
      id: "RS-1F58DV",
      commitmentId: "CM-AMANI",
      providerId: "p_ind2",
      providerLabel: "Nadia K.",
      amount: 35_000_000_000,
      yieldBps: 390,
      status: "active",
      createdAt: past(13, 2),
      lockUntil: future(2, 3),
    }
  );

  const amaniCold = baseCommitment({
    id: "CM-AMANI2",
    orgId: "org_amani",
    orgName: "Amani Foods Ltd",
    title: "Cold-chain lease obligation - Q1",
    description:
      "Quarterly cold-chain lease settlement with the logistics operator. Published while the export receivable is in flight; repayments are scheduled sequentially.",
    category: "recurring_obligation",
    asset: "ada",
    targetAmount: 58_000_000_000,
    status: "published",
    riskCategory: "moderate",
    createdAt: past(3),
    publishedAt: past(2),
    maturityAt: future(26),
    fundingWindow: { opensAt: past(2), closesAt: future(9) },
    beneficiary: { label: "Pwani Cold Logistics", address: `${A}qpwanicl5523` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 63_800_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 640 },
    evidence: [
      evidence("EV-AMANI2-1", "Lease agreement Q1", "amani-coldchain-lease-q1", past(3), sha("tx-evidence-12"), "counterparties", "application/pdf", 180_050),
    ],
    graph: { dependsOn: ["CM-AMANI"], blocks: [] },
    txs: [tx("publish", past(2)), tx("collateral_lock", past(2))],
    version: 2,
  });
  commitments.push(amaniCold);

  /* ---------------- Ledger Defence DAO ---------------- */

  const daoPayroll = baseCommitment({
    id: "CM-DAO1",
    orgId: "org_dao",
    orgName: "Ledger Defence DAO",
    title: "Delegate payroll batch - epoch 412",
    description:
      "DAO treasury commitment covering the epoch 412 delegate payroll batch. Settled from the treasury wallet on schedule; reference history for repeat funding windows.",
    category: "dao_treasury",
    asset: "ada",
    targetAmount: 210_000_000_000,
    status: "settled",
    riskCategory: "minimal",
    createdAt: past(38),
    publishedAt: past(37),
    fundedAt: past(36),
    settledAt: past(29),
    closedAt: past(29),
    maturityAt: past(30),
    fundingWindow: { opensAt: past(37), closesAt: past(36) },
    beneficiary: { label: "Delegate payroll multi-sig", address: `${A}qldpayrl1100` },
    collateral: { requiredRatioBps: 10_000, postedAmount: 210_000_000_000, postedAsset: "ada", releasedAt: past(29) },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 320 },
    evidence: [
      evidence("EV-DAO1-1", "Governance proposal 118 (payroll)", "lddao-proposal-118-payroll", past(38), sha("tx-evidence-13"), "public", "text/plain", 12_804),
    ],
    attestations: [
      attestation("AT-DAO1-1", "repayment_authorized", "Treasury multi-sig confirmed payroll funding; settlement authorized.", "settlement_oracle", "attested", past(29, 2), sha("tx-att-5"), "EV-DAO1-1"),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(37)), tx("collateral_lock", past(37)), tx("fund", past(36)), tx("settle_prepare", past(29, 3)), tx("settle_execute", past(29))],
    version: 6,
  });
  daoPayroll.fundedAmount = daoPayroll.targetAmount;
  daoPayroll.returnedAmount = 210_067_875_000;
  commitments.push(daoPayroll);

  reservations.push({
    id: "RS-6B41XZ",
    commitmentId: "CM-DAO1",
    providerId: "p_vertex",
    providerLabel: "Vertex Liquidity Desk",
    poolId: "pool_alpha",
    amount: 210_000_000_000,
    yieldBps: 320,
    status: "repaid",
    createdAt: past(36),
    lockUntil: past(30),
    settledAt: past(29),
    repaidAmount: 210_000_000_000,
    yieldedAmount: 4_725_000_000,
  });

  const daoAudit = baseCommitment({
    id: "CM-DAO2",
    orgId: "org_dao",
    orgName: "Ledger Defence DAO",
    title: "Security audit engagement - validators",
    description:
      "Engagement for an external audit of the DAO's validator tooling. Partially funded; remaining capacity open on the Exchange until the window closes.",
    category: "digital_services",
    asset: "ada",
    targetAmount: 84_000_000_000,
    status: "partially_funded",
    riskCategory: "low",
    createdAt: past(8),
    publishedAt: past(7),
    maturityAt: future(21),
    fundingWindow: { opensAt: past(7), closesAt: future(4, 12) },
    beneficiary: { label: "Aegis Audit Collective", address: `${A}qaegisau6604` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 92_400_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 590 },
    evidence: [
      evidence("EV-DAO2-1", "Engagement scope document", "lddao-audit-scope", past(8), sha("tx-evidence-14"), "counterparties", "application/pdf", 76_120),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(7)), tx("collateral_lock", past(7)), tx("fund", past(5))],
    version: 3,
  });
  daoAudit.fundedAmount = 37_800_000_000; // 45%
  commitments.push(daoAudit);

  reservations.push({
    id: "RS-9C20WT",
    commitmentId: "CM-DAO2",
    providerId: "p_ind1",
    providerLabel: "Ayo T.",
    amount: 37_800_000_000,
    yieldBps: 590,
    status: "active",
    createdAt: past(5),
    lockUntil: future(21),
  });

  /* ---------------- Mwangaza: the failure-path reference set ---------------- */

  const mwangaDefault = baseCommitment({
    id: "CM-MWANGA1",
    orgId: "org_mwangaza",
    orgName: "Mwangaza Infrastructure Partners",
    title: "Substation milestone - transformer delivery",
    description:
      "Milestone payment for transformer delivery. Maturity passed without an authorized repayment; the validator froze withdrawals and preserved provider claims. No unauthorized withdrawal occurred.",
    category: "infrastructure_milestones",
    asset: "ada",
    targetAmount: 500_000_000_000,
    status: "expired",
    riskCategory: "elevated",
    createdAt: past(58),
    publishedAt: past(57),
    fundedAt: past(51),
    maturityAt: past(4),
    fundingWindow: { opensAt: past(57), closesAt: past(51) },
    beneficiary: { label: "Transformex Supply Ltd", address: `${A}qtransfx3317` },
    collateral: { requiredRatioBps: 12_000, postedAmount: 600_000_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 830 },
    evidence: [
      evidence("EV-MWANGA1-1", "Milestone delivery schedule", "mwanga-transformer-schedule", past(58), sha("tx-evidence-15"), "counterparties", "application/pdf", 230_118),
    ],
    attestations: [
      attestation("AT-MWANGA1-1", "repayment_authorized", "Claimed repayment authorization", "settlement_oracle", "disputed", past(4, 2), sha("tx-att-6"), undefined, "Oracle attestation contested; evidence did not verify."),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(57)), tx("collateral_lock", past(57)), tx("fund", past(51)), tx("settle_prepare", past(4, 2))],
    version: 4,
  });
  mwangaDefault.fundedAmount = mwangaDefault.targetAmount;
  commitments.push(mwangaDefault);

  reservations.push({
    id: "RS-2H64GJ",
    commitmentId: "CM-MWANGA1",
    providerId: "p_mara",
    providerLabel: "Mara Basin Fund",
    poolId: "pool_aurora",
    amount: 500_000_000_000,
    yieldBps: 830,
    status: "active",
    createdAt: past(51),
    lockUntil: past(4),
  });

  const mwangaDispute = baseCommitment({
    id: "CM-MWANGA2",
    orgId: "org_mwangaza",
    orgName: "Mwangaza Infrastructure Partners",
    title: "Land easement settlement - corridor 7",
    description:
      "Easement payment disputed by the beneficiary after partial completion. Dispute bond posted; state frozen. Arbitration record attached to the Evidence Registry.",
    category: "procurement",
    asset: "ada",
    targetAmount: 120_000_000_000,
    status: "disputed",
    riskCategory: "elevated",
    createdAt: past(47),
    publishedAt: past(46),
    fundedAt: past(43),
    maturityAt: past(6),
    fundingWindow: { opensAt: past(46), closesAt: past(43) },
    beneficiary: { label: "Corridor Land Trust", address: `${A}qcorridor9902` },
    collateral: { requiredRatioBps: 12_000, postedAmount: 144_000_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 760 },
    evidence: [
      evidence("EV-MWANGA2-1", "Easement agreement", "mwanga-easement-corridor7", past(47), sha("tx-evidence-16"), "counterparties", "application/pdf", 154_880),
      evidence("EV-MWANGA2-2", "Surveyor report (contested)", "mwanga-surveyor-report-v2", past(6), sha("tx-evidence-17"), "public", "application/pdf", 88_240),
    ],
    attestations: [
      attestation("AT-MWANGA2-1", "partial_completion", "Surveyor attests 70% completion; originator contests.", "arbitrator", "disputed", past(2), sha("tx-att-7"), "EV-MWANGA2-2", "Dispute bond 250 ADA locked."),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(46)), tx("collateral_lock", past(46)), tx("fund", past(43)), tx("dispute", past(2))],
    version: 5,
  });
  mwangaDispute.fundedAmount = mwangaDispute.targetAmount;
  commitments.push(mwangaDispute);

  reservations.push({
    id: "RS-7N83QK",
    commitmentId: "CM-MWANGA2",
    providerId: "p_vertex",
    providerLabel: "Vertex Liquidity Desk",
    poolId: "pool_alpha",
    amount: 120_000_000_000,
    yieldBps: 760,
    status: "active",
    createdAt: past(43),
    lockUntil: past(6),
  });

  const mwangaRecovery = baseCommitment({
    id: "CM-MWANGA3",
    orgId: "org_mwangaza",
    orgName: "Mwangaza Infrastructure Partners",
    title: "Line crew contractor payment",
    description:
      "Recovery ruling issued after the arbitration window elapsed. Collateral liquidation and pro-rata claim settlement are scheduled through the refund redeemer.",
    category: "smb_payments",
    asset: "ada",
    targetAmount: 76_000_000_000,
    status: "recovery",
    riskCategory: "elevated",
    createdAt: past(62),
    publishedAt: past(61),
    fundedAt: past(58),
    maturityAt: past(11),
    fundingWindow: { opensAt: past(61), closesAt: past(58) },
    beneficiary: { label: "Highline Crew Services", address: `${A}qhighlin4408` },
    collateral: { requiredRatioBps: 12_000, postedAmount: 91_200_000_000, postedAsset: "ada" },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 800 },
    evidence: [
      evidence("EV-MWANGA3-1", "Contractor agreement", "mwanga-linecrew-agreement", past(62), sha("tx-evidence-18"), "counterparties", "application/pdf", 102_560),
    ],
    attestations: [
      attestation("AT-MWANGA3-1", "recovery_ruling", "Arbitration ruling: recovery approved, collateral to claims.", "arbitrator", "attested", past(1, 5), sha("tx-att-8")),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(61)), tx("collateral_lock", past(61)), tx("fund", past(58)), tx("dispute", past(9)), tx("recover", past(1, 5))],
    version: 6,
  });
  mwangaRecovery.fundedAmount = mwangaRecovery.targetAmount;
  commitments.push(mwangaRecovery);

  reservations.push({
    id: "RS-3L70YB",
    commitmentId: "CM-MWANGA3",
    providerId: "p_ind2",
    providerLabel: "Nadia K.",
    amount: 26_000_000_000,
    yieldBps: 800,
    status: "active",
    createdAt: past(58),
    lockUntil: past(11),
  }, {
    id: "RS-5Q18ZM",
    commitmentId: "CM-MWANGA3",
    providerId: "p_dao",
    providerLabel: "Ledger Defence DAO Treasury",
    poolId: "pool_glacier",
    amount: 50_000_000_000,
    yieldBps: 800,
    status: "active",
    createdAt: past(58, 1),
    lockUntil: past(11),
  });

  const horizonRefund = baseCommitment({
    id: "CM-HORIZON1",
    orgId: "org_horizon",
    orgName: "Horizon Ledger Studio",
    title: "Platform integration retainer",
    description:
      "Integration retainer that failed to repay at maturity. Recovery executed: collateral plus recovered funds returned pro rata to claims (71% of principal). Refund replay-protected.",
    category: "digital_services",
    asset: "ada",
    targetAmount: 40_000_000_000,
    status: "refunded",
    riskCategory: "moderate",
    createdAt: past(74),
    publishedAt: past(73),
    fundedAt: past(70),
    settledAt: undefined,
    closedAt: past(14),
    maturityAt: past(16),
    fundingWindow: { opensAt: past(73), closesAt: past(70) },
    beneficiary: { label: "Client escrow (external)", address: `${A}qcltescw2205` },
    collateral: { requiredRatioBps: 11_000, postedAmount: 44_000_000_000, postedAsset: "ada", releasedAt: past(14) },
    fees: { originationBps: 40, settlementBps: 25, providerYieldBps: 700 },
    evidence: [
      evidence("EV-HORIZON1-1", "Retainer agreement", "horizon-retainer-signed", past(74), sha("tx-evidence-19"), "counterparties", "application/pdf", 94_310),
    ],
    attestations: [
      attestation("AT-HORIZON1-1", "recovery_ruling", "Recovery executed; 71% principal recovered.", "arbitrator", "attested", past(15), sha("tx-att-9")),
    ],
    graph: { dependsOn: [], blocks: [] },
    txs: [tx("publish", past(73)), tx("collateral_lock", past(73)), tx("fund", past(70)), tx("dispute", past(16)), tx("recover", past(15)), tx("refund", past(14))],
    version: 7,
  });
  horizonRefund.fundedAmount = horizonRefund.targetAmount;
  horizonRefund.returnedAmount = 28_400_000_000;
  commitments.push(horizonRefund);

  reservations.push({
    id: "RS-8V52CA",
    commitmentId: "CM-HORIZON1",
    providerId: "p_demo",
    providerLabel: "Keziah Okafor",
    poolId: "pool_alpha",
    amount: 40_000_000_000,
    yieldBps: 700,
    status: "refunded",
    createdAt: past(70),
    lockUntil: past(16),
    settledAt: past(14),
    repaidAmount: 28_400_000_000,
    yieldedAmount: 0,
  });

  /* ---------------- Pools ---------------- */

  const pools: Pool[] = [
    {
      id: "pool_alpha",
      name: "Alpha Current Pool",
      operator: "Vertex Liquidity Desk",
      asset: "ada",
      deposited: 4_200_000_000_000,
      reserved: 0,
      deployed: 0,
      returned: 533_311_666_666,
      policy: {
        maxPerCommitmentBps: 2_500,
        maxCategoryConcentrationBps: 4_000,
        minCollateralRatioBps: 11_000,
        allowedCategories: [
          "procurement",
          "renewable_energy",
          "dao_treasury",
          "digital_services",
          "smb_payments",
          "infrastructure_milestones",
          "recurring_obligation",
        ],
        maxLockDays: 60,
      },
      createdAt: past(90),
      positions: [
        { providerId: "p_vertex", providerLabel: "Vertex Liquidity Desk", deposited: 2_100_000_000_000, withdrawn: 0 },
        { providerId: "p_demo", providerLabel: "Keziah Okafor", deposited: 600_000_000_000, withdrawn: 0 },
        { providerId: "p_ind1", providerLabel: "Ayo T.", deposited: 850_000_000_000, withdrawn: 0 },
        { providerId: "p_sable", providerLabel: "Sable & Co Treasury", deposited: 650_000_000_000, withdrawn: 0 },
      ],
    },
    {
      id: "pool_glacier",
      name: "Glacier Reserve Pool",
      operator: "Ledger Defence DAO",
      asset: "ada",
      deposited: 7_800_000_000_000,
      reserved: 0,
      deployed: 0,
      returned: 149_000_000_000,
      policy: {
        maxPerCommitmentBps: 1_500,
        maxCategoryConcentrationBps: 3_000,
        minCollateralRatioBps: 11_500,
        allowedCategories: ["dao_treasury", "renewable_energy", "digital_services", "recurring_obligation", "infrastructure_milestones"],
        maxLockDays: 45,
      },
      createdAt: past(84),
      positions: [
        { providerId: "p_dao", providerLabel: "Ledger Defence DAO Treasury", deposited: 5_300_000_000_000, withdrawn: 0 },
        { providerId: "p_ind2", providerLabel: "Nadia K.", deposited: 1_400_000_000_000, withdrawn: 0 },
        { providerId: "p_ind1", providerLabel: "Ayo T.", deposited: 1_100_000_000_000, withdrawn: 0 },
      ],
    },
    {
      id: "pool_aurora",
      name: "Aurora Growth Pool",
      operator: "Mara Basin Fund",
      asset: "tusdm",
      deposited: 1_800_000_000_000,
      reserved: 0,
      deployed: 0,
      returned: 61_000_000_000,
      policy: {
        maxPerCommitmentBps: 4_000,
        maxCategoryConcentrationBps: 5_000,
        minCollateralRatioBps: 11_000,
        allowedCategories: ["renewable_energy", "smb_payments", "procurement", "infrastructure_milestones"],
        maxLockDays: 75,
      },
      createdAt: past(70),
      positions: [
        { providerId: "p_mara", providerLabel: "Mara Basin Fund", deposited: 1_100_000_000_000, withdrawn: 0 },
        { providerId: "p_sable", providerLabel: "Sable & Co Treasury", deposited: 700_000_000_000, withdrawn: 0 },
      ],
    },
  ];

  // Reserved = active reservations per pool; deployed mirrors funded exposure.
  for (const r of reservations) {
    if (r.poolId && (r.status === "active")) {
      const pool = pools.find((p) => p.id === r.poolId);
      if (pool) pool.reserved += r.amount;
    }
  }
  for (const c of commitments) {
    if (["funded", "settling", "settled", "expired", "disputed", "recovery"].includes(c.status)) {
      for (const r of reservations.filter((x) => x.commitmentId === c.id && x.poolId)) {
        const pool = pools.find((p) => p.id === r.poolId);
        if (pool && r.status !== "repaid" && r.status !== "refunded") pool.deployed += r.amount;
      }
    }
  }

  /* ---------------- Governance parameters ---------------- */

  const params: ProtocolParams = defaultParams(now);

  /* ---------------- Recent protocol events ---------------- */

  const ev = (
    id: string,
    at: number,
    type: string,
    summary: string,
    severity: ProtocolEvent["severity"],
    commitmentId?: string,
    actor?: ProtocolEvent["actor"]
  ): ProtocolEvent => ({ id, at, type, summary, severity, commitmentId, actor });

  events.push(
    ev("PE-3001", past(0, 1), "settlement.prepared", "CM-KILIFI3 settlement prepared; waterfall locked pending execution.", "info", "CM-KILIFI3", "settlement_oracle"),
    ev("PE-3002", past(1, 5), "recovery.authorized", "CM-MWANGA3 recovery ruling recorded by arbitrator; collateral liquidation scheduled.", "critical", "CM-MWANGA3", "arbitrator"),
    ev("PE-3003", past(2), "dispute.raised", "CM-MWANGA2 dispute bond posted; withdrawals frozen.", "critical", "CM-MWANGA2", "arbitrator"),
    ev("PE-3004", past(3), "evidence.published", "Commissioning checklist published for CM-SOLINSTALL (hash on-chain).", "info", "CM-SOLINSTALL", "originator"),
    ev("PE-3005", past(4), "maturity.default", "CM-MWANGA1 reached maturity without authorized repayment; claims preserved.", "critical", "CM-MWANGA1", "protocol"),
    ev("PE-3006", past(5), "funding.completed", "CM-SOLINSTALL fully funded via two reservations.", "info", "CM-SOLINSTALL", "provider"),
    ev("PE-3007", past(6), "pool.deposit", "Glacier Reserve Pool received 400,000 ADA from Nadia K.", "info"),
    ev("PE-3008", past(8), "governance.param", "RIP-118 executed: settlement fee reduced to 25 bps.", "info", undefined, "governance"),
    ev("PE-3009", past(10), "funding.partial", "CM-SOLMAINT reached 58% funding; window closes in 3 days.", "attention", "CM-SOLMAINT", "provider"),
    ev("PE-3010", past(13), "funding.completed", "CM-AMANI fully funded in tUSDM.", "info", "CM-AMANI", "provider"),
    ev("PE-3011", past(14), "refund.executed", "CM-HORIZON1 refund executed pro rata (71% principal recovered).", "critical", "CM-HORIZON1", "protocol"),
    ev("PE-3012", past(16), "evidence.attested", "Buyer settlement authorization attested for CM-AMANI.", "info", "CM-AMANI", "settlement_oracle"),
    ev("PE-3013", past(19), "funding.completed", "CM-SOLINSTALL funding completed at window midpoint.", "info", "CM-SOLINSTALL", "provider"),
    ev("PE-3014", past(26), "settlement.executed", "CM-SOLPROC waterfall executed; 320,000 ADA principal + yield returned.", "info", "CM-SOLPROC", "settlement_oracle"),
    ev("PE-3015", past(29), "settlement.executed", "CM-DAO1 payroll batch settled from treasury.", "info", "CM-DAO1", "settlement_oracle"),
  );

  return {
    seededAt: now,
    organizations,
    commitments,
    pools,
    reservations,
    params,
    events,
    invoices: [],
    subscriptions: [
      {
        id: "SUB-GLACIER01",
        orgId: "org_dao",
        planId: "business",
        status: "active",
        startedAt: past(40),
        renewsAt: future(5),
      },
      {
        id: "SUB-VERTEX01",
        orgId: "org_mwangaza",
        planId: "professional",
        status: "active",
        startedAt: past(21),
        renewsAt: future(9),
      },
      // Demo orgs carry active subscriptions so publish/fund entitlement
      // gates pass in local/demo state (mirrors payments settleInvoice).
      {
        id: "SUB-KILIFI01",
        orgId: "org_kilifi",
        planId: "professional",
        status: "active",
        startedAt: past(30),
        renewsAt: future(15),
      },
      {
        id: "SUB-AMANI01",
        orgId: "org_amani",
        planId: "professional",
        status: "active",
        startedAt: past(12),
        renewsAt: future(20),
      },
      {
        id: "SUB-HORIZON01",
        orgId: "org_horizon",
        planId: "business",
        status: "active",
        startedAt: past(60),
        renewsAt: future(10),
      },
      {
        id: "SUB-SOLARA01",
        orgId: "org_solara",
        planId: "professional",
        status: "active",
        startedAt: past(8),
        renewsAt: future(22),
      },
    ],
    txCounter: txSeedCounter,
  };
}
