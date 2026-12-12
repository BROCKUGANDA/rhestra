/**
 * Pure builder for the printable settlement receipt.
 *
 * The Settlement view renders this data into a print-only section
 * (@media print in globals.css); keeping the data shaping pure makes
 * the receipt content unit-testable without a browser. Only fields
 * present on the Commitment (and an optional computed waterfall) are
 * shown - absent hashes/waterfall render as explicit "none recorded"
 * lines rather than invented values.
 */
import { formatAsset, formatDateTime, statusLabel } from "@/lib/protocol/format";
import type { Commitment } from "@/lib/protocol/types";

export interface ReceiptWaterfallLineInput {
  rank: number;
  toLabel: string;
  role: string;
  amount: number;
  note: string;
}

export interface SettlementWaterfallInput {
  lines: readonly ReceiptWaterfallLineInput[];
  asset: Commitment["asset"];
  inputAmount: number;
  conservation?: { input: number; allocated: number; difference: number };
  shortfall?: boolean;
}

export interface ReceiptRow {
  key: string;
  value: string;
}

export interface ReceiptData {
  header: "RHESTRA";
  title: "Settlement receipt";
  generatedAt: number;
  generatedAtLabel: string;
  summary: ReceiptRow[];
  waterfall: {
    inputLabel: string;
    lines: { rank: number; toLabel: string; role: string; amountLabel: string; note: string }[];
    conservationLabel: string | null;
    shortfall: boolean;
  } | null;
  txHashes: { purpose: string; txHash: string; atLabel: string; status: string }[];
  footer: string;
}

export function buildSettlementReceipt(
  commitment: Commitment,
  waterfall: SettlementWaterfallInput | null | undefined,
  generatedAt: number,
): ReceiptData {
  const c = commitment;
  const summary: ReceiptRow[] = [
    { key: "Commitment", value: c.id },
    { key: "Title", value: c.title },
    { key: "Originator", value: c.orgName },
    { key: "Status", value: statusLabel(c.status) },
    { key: "Asset", value: c.asset.toUpperCase() },
    { key: "Target amount", value: formatAsset(c.targetAmount, c.asset) },
    { key: "Funded amount", value: formatAsset(c.fundedAmount, c.asset) },
    { key: "Returned amount", value: formatAsset(c.returnedAmount, c.asset) },
    {
      key: "Collateral posted",
      value: formatAsset(c.collateral.postedAmount, c.collateral.postedAsset),
    },
    { key: "Maturity", value: formatDateTime(c.maturityAt) },
  ];
  if (c.publishedAt) summary.push({ key: "Published", value: formatDateTime(c.publishedAt) });
  if (c.fundedAt) summary.push({ key: "Funded", value: formatDateTime(c.fundedAt) });
  if (c.settledAt) summary.push({ key: "Settled", value: formatDateTime(c.settledAt) });
  if (c.closedAt && c.closedAt !== c.settledAt)
    summary.push({ key: "Closed", value: formatDateTime(c.closedAt) });
  if (c.settlementNonce) summary.push({ key: "Settlement nonce", value: c.settlementNonce });
  summary.push({ key: "Protocol version (commitment version)", value: String(c.version) });

  const wf: ReceiptData["waterfall"] = waterfall
    ? {
        inputLabel: formatAsset(waterfall.inputAmount, waterfall.asset),
        lines: [...waterfall.lines]
          .sort((a, b) => a.rank - b.rank)
          .map((l) => ({
            rank: l.rank,
            toLabel: l.toLabel,
            role: l.role,
            amountLabel: formatAsset(l.amount, waterfall.asset),
            note: l.note,
          })),
        conservationLabel: waterfall.conservation
          ? `${formatAsset(waterfall.conservation.allocated, waterfall.asset)} allocated of ${formatAsset(
              waterfall.conservation.input,
              waterfall.asset,
            )} input (difference ${formatAsset(waterfall.conservation.difference, waterfall.asset)})`
          : null,
        shortfall: Boolean(waterfall.shortfall),
      }
    : null;

  const txHashes = [...c.txs]
    .sort((a, b) => a.at - b.at)
    .map((t) => ({
      purpose: t.purpose,
      txHash: t.txHash,
      atLabel: formatDateTime(t.at),
      status: t.status,
    }));

  return {
    header: "RHESTRA",
    title: "Settlement receipt",
    generatedAt,
    generatedAtLabel: formatDateTime(generatedAt),
    summary,
    waterfall: wf,
    txHashes,
    footer:
      "Generated from live protocol state. Amounts are shown exactly as recorded; a hash listed here is a record in this deployment (preprod/simulation scope per the Risk & Data Disclosures) - not a guarantee of repayment.",
  };
}
