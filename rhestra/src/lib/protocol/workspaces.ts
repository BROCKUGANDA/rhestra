/**
 * Client-safe workspace registry for the simulated preprod deployment.
 * Mirrors the organizations seeded in the protocol store; imported by both
 * the server account registry and the auth UI (single source of truth).
 */
export interface Workspace {
  id: string;
  name: string;
  kind: "energy_operator" | "smb" | "dao" | "institutional" | "platform";
}

export const WORKSPACES: Workspace[] = [
  { id: "org_kilifi", name: "Kilifi Solar Collective", kind: "energy_operator" },
  { id: "org_solara", name: "Solara Grid Works", kind: "energy_operator" },
  { id: "org_amani", name: "Amani Foods Ltd", kind: "smb" },
  { id: "org_horizon", name: "Horizon Ledger Studio", kind: "smb" },
  { id: "org_dao", name: "Ledger Defence DAO", kind: "dao" },
  { id: "org_mwangaza", name: "Mwangaza Infrastructure Partners", kind: "institutional" },
  { id: "org_rhestra", name: "RHESTRA Ops", kind: "platform" },
];

export function isWorkspaceId(id: string): boolean {
  return WORKSPACES.some((w) => w.id === id);
}
