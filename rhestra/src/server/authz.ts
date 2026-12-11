import { can, type CapabilityAction } from "@/lib/protocol/rbac";
import { ProtocolError } from "./engine";
import type { SessionPayload } from "./session";

/**
 * Route-level authorization. The engine stays pure (on-chain parity); the
 * API layer decides who may call it, exactly like a dApp frontend decides
 * which wallet actions to expose to which signed-in role.
 */
export function requireCapability(session: SessionPayload | null, action: CapabilityAction): SessionPayload {
  if (!session || session.role === "visitor") {
    throw new ProtocolError(
      "Sign in with an organization identity to perform this action.",
      "unauthorized_actor"
    );
  }
  if (!can(action, session.role)) {
    throw new ProtocolError(
      `Role "${session.role}" is not authorized for ${action}. Switch identity in the top bar.`,
      "forbidden_role"
    );
  }
  return session;
}

export function requireOrgScope(session: SessionPayload, orgId: string): void {
  if (session.role === "governance") return;
  if (session.role === "member" && session.orgId === orgId) return;
  throw new ProtocolError(
    "This commitment belongs to a different organization workspace.",
    "forbidden_role"
  );
}
