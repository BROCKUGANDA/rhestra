import type {
  ChainState,
  Commitment,
  Organization,
  Pool,
  ProtocolEvent,
  ProtocolParams,
  Reservation,
} from "./types";

/** Client-facing API shapes shared by routes and pages. */

/* Intelligence agent report shapes (client-safe). */
export type AgentSeverity = "info" | "attention" | "critical";

export interface AgentFinding {
  severity: AgentSeverity;
  title: string;
  detail: string;
}

export interface AgentReport {
  agent: string;
  role: string;
  headline: string;
  metrics: { label: string; value: string }[];
  findings: AgentFinding[];
  recommendation: string;
  permissions: "read-only";
}

export interface ProtocolSnapshot {
  chain: ChainState;
  params: ProtocolParams;
  commitments: Commitment[];
  pools: Pool[];
  reservations: Reservation[];
  organizations: Organization[];
  events: ProtocolEvent[];
  serverTime: number;
}

export interface StreamMessage {
  kind: "tick" | "event";
  chain?: ChainState;
  event?: ProtocolEvent;
}

export interface CommitmentDetail {
  commitment: Commitment;
  reservations: Reservation[];
  pools: Pool[];
  waterfallPreview: {
    atFullTarget: WaterfallPreview;
    atPartial: WaterfallPreview;
  };
  graphNeighbors: Commitment[];
}

export interface WaterfallPreview {
  inputAmount: number;
  asset: Commitment["asset"];
  lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[];
  feesTotal: number;
  providersTotal: number;
  conservation: { input: number; allocated: number; difference: number };
  shortfall: boolean;
}
