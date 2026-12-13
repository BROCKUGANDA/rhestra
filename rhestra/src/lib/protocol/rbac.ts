/**
 * Shared RBAC map - the single source of truth used by BOTH the API layer
 * (enforcement) and the UI (capability gating). Adding an action here makes
 * it enforceable everywhere at once.
 */

export type Role = "visitor" | "member" | "oracle" | "arbitrator" | "governance";

export type CapabilityAction =
  | "create_commitment"
  | "publish"
  | "fund"
  | "pool_deposit"
  | "pool_withdraw"
  | "attest_repayment"
  | "settle_prepare"
  | "settle_execute"
  | "expire"
  | "dispute"
  | "resolve_fulfillment"
  | "late_settlement"
  | "recover"
  | "refund"
  | "governance_update"
  | "billing_checkout";

export const ACTION_ROLES: Record<CapabilityAction, Role[]> = {
  create_commitment: ["member", "governance"],
  publish: ["member", "governance"],
  fund: ["member"],
  pool_deposit: ["member"],
  pool_withdraw: ["member"],
  attest_repayment: ["oracle"],
  settle_prepare: ["oracle"],
  settle_execute: ["oracle"],
  expire: ["member", "oracle"],
  dispute: ["arbitrator"],
  resolve_fulfillment: ["arbitrator"],
  late_settlement: ["arbitrator"],
  recover: ["arbitrator"],
  refund: ["arbitrator"],
  governance_update: ["governance"],
  billing_checkout: ["member", "governance"],
};

export const ROLE_META: Record<Role, { label: string; blurb: string }> = {
  visitor: { label: "Visitor", blurb: "Read-only access to every market and registry." },
  member: {
    label: "Organization member",
    blurb: "Creates and publishes commitments, funds as a provider, manages billing.",
  },
  oracle: {
    label: "Settlement oracle",
    blurb: "Attests authorized repayment; prepares and executes waterfalls.",
  },
  arbitrator: {
    label: "Arbitrator",
    blurb: "Raises disputes, resolves to fulfillment, authorizes recovery and refunds.",
  },
  governance: {
    label: "Governance",
    blurb: "Approves protocol parameter changes and organization-wide operations.",
  },
};

export function can(action: CapabilityAction, role: Role): boolean {
  return ACTION_ROLES[action].includes(role);
}

export function roleLabel(role: Role): string {
  return ROLE_META[role].label;
}

/**
 * Landing surface per role: where a freshly authenticated user is routed.
 * Every console page stays readable to every role (viewers included); the
 * home only decides what opens first.
 */
export const ROLE_HOME: Record<Role, string> = {
  visitor: "/console",
  member: "/console",
  oracle: "/settlement",
  arbitrator: "/console",
  governance: "/governance",
};

export function roleHome(role: Role): string {
  return ROLE_HOME[role] ?? "/console";
}

/** Roles a session may hold; visitor is unauthenticated and never assigned. */
export const SIGNUP_ROLES: Role[] = ["member", "oracle", "arbitrator", "governance"];
