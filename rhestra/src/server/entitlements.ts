/**
 * Plan entitlements: seats, usage quotas and feature gates per subscription
 * tier (see PLANS in payments/index.ts). Resolution: the org's active
 * subscription (status active and not past renewsAt); anything else —
 * including no subscription — falls back to the read-only Community plan.
 *
 * Metering: publishes this calendar month (UTC) count commitments of the
 * org with an on-chain publish tx stamped in the current month.
 * Seats: no member directory exists yet, so seatsUsed counts the org
 * itself (1) until membership lands; assertSeatAvailable is the seam the
 * future invite flow must call.
 */
import { getState } from "@/server/store";
import { PLANS, type BillingPlan } from "@/server/payments";

/** Minimal structural view of store state (avoids coupling to its full type). */
interface EntitlementState {
  subscriptions: { orgId: string; planId: string; status: string; renewsAt: number }[];
  commitments: { orgId: string; onchainTxHash?: string | null; publishedAt?: number }[];
}

export type PlanId = BillingPlan["id"];

export interface Entitlements {
  planId: PlanId;
  planName: string;
  seats: number | null;
  seatsUsed: number;
  monthlyPublishes: number | null;
  publishesUsedThisMonth: number;
  developerApi: boolean;
  canPublish: boolean;
  subscribed: boolean;
}

export class EntitlementError extends Error {
  readonly code: "plan_required" | "usage_limit" | "seat_limit";
  constructor(code: EntitlementError["code"], message: string) {
    super(message);
    this.code = code;
  }
}


export function planById(planId: string): BillingPlan {
  return PLANS.find((p) => p.id === planId) ?? PLANS[0];
}

function monthStartMs(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function getEntitlements(
  orgId: string,
  state: EntitlementState = getState(),
  now: number = Date.now()
): Entitlements {
  const sub = (state.subscriptions ?? []).find((x) => x.orgId === orgId);
  const subscribed = Boolean(sub && sub.status === "active" && sub.renewsAt > now);
  const plan = planById(subscribed ? sub!.planId : "community");
  const start = monthStartMs(now);
  const publishesUsedThisMonth = (state.commitments ?? []).filter(
    (c) =>
      c.orgId === orgId &&
      Boolean(c.onchainTxHash) &&
      typeof c.publishedAt === "number" &&
      c.publishedAt >= start
  ).length;
  const canPublish =
    plan.monthlyPublishes === null || publishesUsedThisMonth < plan.monthlyPublishes;
  return {
    planId: plan.id,
    planName: plan.name,
    seats: plan.seats,
    seatsUsed: 1,
    monthlyPublishes: plan.monthlyPublishes,
    publishesUsedThisMonth,
    developerApi: plan.developerApi,
    canPublish,
    subscribed,
  };
}

/** Gate for on-chain publish: paid plan with remaining monthly quota. */
export function assertCanPublish(orgId: string, state?: EntitlementState, now?: number): Entitlements {
  const ent = getEntitlements(orgId, state, now);
  if (!ent.subscribed || ent.planId === "community") {
    throw new EntitlementError(
      "plan_required",
      "Publishing commitments on-chain requires a Professional, Business or Institutional subscription."
    );
  }
  if (!ent.canPublish) {
    throw new EntitlementError(
      "usage_limit",
      `Monthly publish quota reached for the ${ent.planName} plan (${ent.publishesUsedThisMonth}/${ent.monthlyPublishes}).`
    );
  }
  return ent;
}

/** Gate for paid-plan actions (fund/settle): any active paid subscription. */
export function assertPaidPlan(orgId: string, state?: EntitlementState, now?: number): Entitlements {
  const ent = getEntitlements(orgId, state, now);
  if (!ent.subscribed || ent.planId === "community") {
    throw new EntitlementError(
      "plan_required",
      "This action requires a Professional, Business or Institutional subscription."
    );
  }
  return ent;
}

/** Seat capacity check for the future member-invite flow. */
export function assertSeatAvailable(
  orgId: string,
  state?: EntitlementState,
  now?: number,
  additionalSeats = 1
): Entitlements {
  const ent = getEntitlements(orgId, state, now);
  if (ent.seats !== null && ent.seatsUsed + additionalSeats > ent.seats) {
    throw new EntitlementError(
      "seat_limit",
      `Seat limit reached for the ${ent.planName} plan (${ent.seatsUsed}/${ent.seats} used).`
    );
  }
  return ent;
}
