/**
 * RHESTRA protocol core types.
 *
 * Amounts are integers in base units: lovelace (1 ADA = 1_000_000 lovelace)
 * for the ada asset, and base units (1 tUSDM = 1_000_000 units) for the
 * devnet test stablecoin. No floats ever cross a protocol boundary.
 */

export type AssetId = "ada" | "tusdm";

export interface AssetSpec {
  id: AssetId;
  symbol: string;
  name: string;
  decimals: number;
  /** Minimum ADA that must accompany every UTxO (preprod policy, simulated). */
  minUtxoLovelace: number;
}

export const ASSETS: Record<AssetId, AssetSpec> = {
  ada: {
    id: "ada",
    symbol: "ADA",
    name: "Cardano native asset",
    decimals: 6,
    minUtxoLovelace: 1_000_000,
  },
  tusdm: {
    id: "tusdm",
    symbol: "tUSDM",
    name: "Devnet test stablecoin (simulated)",
    decimals: 6,
    minUtxoLovelace: 1_000_000,
  },
};

export type CommitmentCategory =
  | "renewable_energy"
  | "smb_payments"
  | "dao_treasury"
  | "procurement"
  | "infrastructure_milestones"
  | "digital_services"
  | "recurring_obligation";

export const CATEGORY_LABEL: Record<CommitmentCategory, string> = {
  renewable_energy: "Renewable energy",
  smb_payments: "SMB payment obligation",
  dao_treasury: "DAO treasury commitment",
  procurement: "Supplier procurement",
  infrastructure_milestones: "Infrastructure milestone",
  digital_services: "Digital services",
  recurring_obligation: "Recurring obligation",
};

/** The ten protocol states, exactly as specified in the UTxO design. */
export type CommitmentStatus =
  | "draft"
  | "published"
  | "partially_funded"
  | "funded"
  | "expired"
  | "settling"
  | "settled"
  | "disputed"
  | "recovery"
  | "refunded";

/** Authorized actors - every transition names exactly one. */
export type Actor =
  | "originator"
  | "provider"
  | "settlement_oracle"
  | "arbitrator"
  | "protocol"
  | "governance";

export type RedeemerName =
  | "PublishCommitment"
  | "FundCommitment"
  | "CompleteFunding"
  | "PrepareSettlement"
  | "ExecuteWaterfall"
  | "ExpireUnfunded"
  | "MaturityDefault"
  | "RaiseDispute"
  | "ResolveToFulfillment"
  | "AuthorizeLateSettlement"
  | "AuthorizeRecovery"
  | "ExecuteRefund";

export interface StateTransition {
  from: CommitmentStatus;
  to: CommitmentStatus;
  actor: Actor;
  redeemer: RedeemerName;
  /** Human explanation of what the validator checks before allowing this. */
  guard: string;
}

export const TRANSITIONS: StateTransition[] = [
  {
    from: "draft",
    to: "published",
    actor: "originator",
    redeemer: "PublishCommitment",
    guard: "Collateral locked, evidence hashes present, funding window opens in the future, target above the minimum commitment size.",
  },
  {
    from: "published",
    to: "partially_funded",
    actor: "provider",
    redeemer: "FundCommitment",
    guard: "Funding window open, pool policy permits the category, allocation limits respected, exact asset conserved into the commitment UTxO.",
  },
  {
    from: "partially_funded",
    to: "partially_funded",
    actor: "provider",
    redeemer: "FundCommitment",
    guard: "Same as initial funding; cumulative funded amount stays below target.",
  },
  {
    from: "partially_funded",
    to: "funded",
    actor: "provider",
    redeemer: "CompleteFunding",
    guard: "Cumulative funded amount equals target exactly; funding window still open.",
  },
  {
    from: "funded",
    to: "settling",
    actor: "settlement_oracle",
    redeemer: "PrepareSettlement",
    guard: "Authorized repayment attestation present, validity interval valid, settlement inputs announced via reference input.",
  },
  {
    from: "settling",
    to: "settled",
    actor: "settlement_oracle",
    redeemer: "ExecuteWaterfall",
    guard: "Waterfall lines sum exactly to the input; every output pays its line; settlement nonce prevents double execution.",
  },
  {
    from: "published",
    to: "expired",
    actor: "protocol",
    redeemer: "ExpireUnfunded",
    guard: "Funding window closed with zero funding; deposits return to providers in the same transaction.",
  },
  {
    from: "partially_funded",
    to: "expired",
    actor: "protocol",
    redeemer: "ExpireUnfunded",
    guard: "Funding window closed below target; partial deposits return pro rata to providers.",
  },
  {
    from: "funded",
    to: "expired",
    actor: "protocol",
    redeemer: "MaturityDefault",
    guard: "Maturity passed with no authorized repayment; validator blocks withdrawal and preserves outstanding claims.",
  },
  {
    from: "expired",
    to: "disputed",
    actor: "arbitrator",
    redeemer: "RaiseDispute",
    guard: "Dispute bond posted; evidence hash recorded; state frozen against withdrawals.",
  },
  {
    from: "disputed",
    to: "settling",
    actor: "arbitrator",
    redeemer: "ResolveToFulfillment",
    guard: "Arbitration ruling authorizes repayment; settlement waterfall may now run once.",
  },
  {
    from: "expired",
    to: "settling",
    actor: "arbitrator",
    redeemer: "AuthorizeLateSettlement",
    guard: "Late repayment authorized with penalty fee appended to the waterfall.",
  },
  {
    from: "disputed",
    to: "recovery",
    actor: "arbitrator",
    redeemer: "AuthorizeRecovery",
    guard: "Recovery ruling confirmed; collateral liquidation order issued.",
  },
  {
    from: "recovery",
    to: "refunded",
    actor: "protocol",
    redeemer: "ExecuteRefund",
    guard: "Collateral and remaining funds distribute pro rata to claims; refund nonce prevents replay.",
  },
];

export function transitionsFrom(status: CommitmentStatus): StateTransition[] {
  return TRANSITIONS.filter((t) => t.from === status);
}

/* ------------------------------------------------------------------ */
/* Evidence and attestation registry                                   */
/* ------------------------------------------------------------------ */

export interface EvidenceRecord {
  id: string;
  label: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  disclosedTo: "public" | "counterparties";
  publishedAt: number;
  txHash: string;
}

export type AttestationStatus = "pending" | "attested" | "disputed";

export interface Attestation {
  id: string;
  subject: string;
  claim: string;
  issuer: Actor | "governance";
  status: AttestationStatus;
  issuedAt: number;
  evidenceId?: string;
  txHash: string;
  note?: string;
}

/* ------------------------------------------------------------------ */
/* Commitment object                                                   */
/* ------------------------------------------------------------------ */

export type RiskCategory = "minimal" | "low" | "moderate" | "elevated";

export const RISK_LABEL: Record<RiskCategory, string> = {
  minimal: "Minimal",
  low: "Low",
  moderate: "Moderate",
  elevated: "Elevated",
};

export interface ChainTxRef {
  purpose:
    | "publish"
    | "onchain_publish"
    | "collateral_lock"
    | "fund"
    | "settle_prepare"
    | "settle_execute"
    | "refund"
    | "dispute"
    | "recover"
    | "governance";
  txHash: string;
  feeLovelace: number;
  blockHeight: number;
  slot: number;
  at: number;
  /**
   * "local" = an engine/protocol-ledger receipt that was never submitted to a
   * chain (no block, no explorer entry). "submitted"/"confirmed" only ever
   * come from a real chain adapter.
   */
  status: "local" | "submitted" | "confirmed";
  /** Where the record came from; absent on legacy records = "engine". */
  source?: "engine" | "chain";
}

export type ProtocolSeverity = "info" | "attention" | "critical";

export interface ProtocolEvent {
  id: string;
  at: number;
  type: string;
  summary: string;
  actor?: Actor;
  commitmentId?: string;
  severity: ProtocolSeverity;
}

export interface Commitment {
  id: string;
  orgId: string;
  orgName: string;
  title: string;
  description: string;
  category: CommitmentCategory;
  asset: AssetId;
  targetAmount: number;
  fundedAmount: number;
  /** Funds returned to providers through settlement or refund. */
  returnedAmount: number;
  status: CommitmentStatus;
  riskCategory: RiskCategory;
  createdAt: number;
  publishedAt?: number;
  fundedAt?: number;
  settledAt?: number;
  closedAt?: number;
  maturityAt: number;
  fundingWindow: { opensAt: number; closesAt: number };
  beneficiary: { label: string; address: string };
  originator: { label: string; address: string };
  collateral: {
    requiredRatioBps: number;
    postedAmount: number;
    postedAsset: AssetId;
    releasedAt?: number;
  };
  fees: { originationBps: number; settlementBps: number; providerYieldBps: number };
  evidence: EvidenceRecord[];
  attestations: Attestation[];
  /** Commitment graph edges. */
  graph: { dependsOn: string[]; blocks: string[] };
  txs: ChainTxRef[];
  /** Real preprod tx hash once the operator publishes on-chain via
   *  POST /api/chain/publish. Additive record only: the TS engine state
   *  machine is unchanged (a Draft stays Draft in-engine until the
   *  simulated publish transition runs). Absent = never published on-chain. */
  onchainTxHash?: string;
  /** Block height of onchainTxHash on preprod, when the provider confirms it. */
  onchainBlockHeight?: number;
  /** Wall-clock ms when the on-chain publish was recorded by the server. */
  onchainPublishedAt?: number;
  /** Parameterised commitment.spend script address the UTxO was locked at. */
  onchainScriptAddress?: string;
  /** Real preprod fund tx (CompleteFunding/FundCommitment spend) via
   *  POST /api/chain/fund. Additive record only; absent = not funded on-chain. */
  onchainFundTxHash?: string;
  onchainFundBlockHeight?: number;
  onchainFundedAt?: number;
  /** PrepareSettle tx hash when the on-chain settle was prepared. */
  onchainPrepareTxHash?: string;
  /** Real preprod ExecuteSettle tx via POST /api/chain/settle. */
  onchainSettleTxHash?: string;
  onchainSettleBlockHeight?: number;
  onchainSettledAt?: number;
  /** Deterministic waterfall summary recorded at on-chain settle (lovelace). */
  onchainWaterfallSummary?: {
    repaymentLovelace: number;
    feeLovelace: number;
    penaltyLovelace: number;
    principalLovelace: number;
    yieldLovelace: number;
    residualLovelace: number;
    collateralLovelace: number;
  };
  /** Monotonic version nonce; every transition consumes it (replay protection). */
  version: number;
  /** Settlement execution nonce; guards double settlement. */
  settlementNonce?: string;
  /** Late-settlement penalty authorized by an arbitrator (bps of the
   *  repayment input), carried into the waterfall at execution. Set only
   *  via AuthorizeLateSettlement; 0/absent on the normal paths. */
  latePenaltyBps?: number;
}

/* ------------------------------------------------------------------ */
/* Liquidity pools and reservations                                    */
/* ------------------------------------------------------------------ */

export interface PoolPolicy {
  maxPerCommitmentBps: number;
  maxCategoryConcentrationBps: number;
  minCollateralRatioBps: number;
  allowedCategories: CommitmentCategory[];
  maxLockDays: number;
}

export interface Reservation {
  id: string;
  commitmentId: string;
  providerId: string;
  providerLabel: string;
  poolId?: string;
  amount: number;
  yieldBps: number;
  status: "active" | "repaid" | "defaulted" | "refunded";
  createdAt: number;
  lockUntil: number;
  settledAt?: number;
  repaidAmount?: number;
  yieldedAmount?: number;
}

export interface Pool {
  id: string;
  name: string;
  operator: string;
  asset: AssetId;
  deposited: number;
  /** Capital reserved against live commitments. */
  reserved: number;
  deployed: number;
  returned: number;
  policy: PoolPolicy;
  createdAt: number;
  positions: {
    providerId: string;
    providerLabel: string;
    deposited: number;
    withdrawn: number;
  }[];
}

/* ------------------------------------------------------------------ */
/* Settlement waterfall                                                */
/* ------------------------------------------------------------------ */

export type WaterfallRole =
  | "protocol_fee"
  | "provider_principal"
  | "provider_yield"
  | "penalty_fee"
  | "collateral_release"
  | "originator_remainder";

export interface WaterfallLine {
  rank: number;
  to: string;
  toLabel: string;
  role: WaterfallRole;
  amount: number;
  asset: AssetId;
  note: string;
}

export interface WaterfallResult {
  commitmentId: string;
  inputAmount: number;
  asset: AssetId;
  lines: WaterfallLine[];
  conservation: { input: number; allocated: number; difference: number };
  feesTotal: number;
  providersTotal: number;
  shortfall: boolean;
}

/* ------------------------------------------------------------------ */
/* Organizations, treasury, governance                                 */
/* ------------------------------------------------------------------ */

export interface Organization {
  id: string;
  name: string;
  kind: "energy_operator" | "dao" | "smb" | "institutional" | "platform";
  address: string;
  treasuryLovelace: number;
  treasuryTusdm: number;
  collateralCommitted: number;
  createdAt: number;
}

export interface ParamChange {
  id: string;
  at: number;
  param: string;
  from: string;
  to: string;
  proposal: string;
  approvedBy: string;
  txHash: string;
}

export interface ProtocolParams {
  settlementFeeBps: number;
  originationFeeBps: number;
  minCollateralRatioBps: number;
  maxFundingWindowDays: number;
  minCommitmentLovelace: number;
  treasuryAddress: string;
  disputeBondLovelace: number;
  version: number;
  updatedAt: number;
  history: ParamChange[];
}

/* ------------------------------------------------------------------ */
/* Billing (fiat settlement leg via the payment provider seam)         */
/* ------------------------------------------------------------------ */

export interface Invoice {
  id: string;
  reference: string;
  orgId: string;
  orgName: string;
  planId: "community" | "professional" | "business" | "institutional";
  amountMinor: number;
  currency: string;
  status: "pending" | "paid" | "failed" | "abandoned";
  provider: string;
  providerMode: "live" | "test" | "sandbox";
  createdAt: number;
  paidAt?: number;
  authorizationUrl?: string;
}

export interface Subscription {
  id: string;
  orgId: string;
  planId: "community" | "professional" | "business" | "institutional";
  status: "active" | "past_due" | "canceled";
  startedAt: number;
  renewsAt: number;
}

/* ------------------------------------------------------------------ */
/* Simulated chain and wallet layer                                    */
/* ------------------------------------------------------------------ */

export interface ChainState {
  network: "preprod" | "mainnet";
  /** Adapter mode: "simulated" until live Koios reads succeed; then the live network ("preprod" | "mainnet") only on a real tip. */
  mode: "simulated" | "preprod" | "mainnet";
  note: string;
  slot: number;
  blockHeight: number;
  epoch: number;
  startedAt: number;
  txCount: number;
}

export interface WalletDescriptor {
  id: string;
  name: string;
  /** Mock CIP-30 api name a dApp would discover via window.cardano. */
  apiName: string;
  iconGlyph: string;
  available: boolean;
  supportedNetworks: ("preprod" | "mainnet")[];
  balanceLovelace: number;
  balanceTusdm: number;
  address: string;
  stakeAddress: string;
}

export type WalletConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "rejected"
  | "unavailable"
  | "wrong_network";

/* ------------------------------------------------------------------ */
/* Provider identity (demo session)                                    */
/* ------------------------------------------------------------------ */

export interface ProviderIdentity {
  id: string;
  label: string;
  kind: "individual" | "treasury" | "institutional";
}

export const PROTOCOL_VERSION = "0.3.1-hackathon";
export const NETWORK_ID_PREPROD = 0;
