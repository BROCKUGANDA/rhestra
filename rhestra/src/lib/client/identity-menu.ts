/**
 * Pure logic for the header identity menu.
 *
 * Kept free of React/DOM so the item set and keyboard navigation can be
 * unit-tested without rendering the AppShell. The menu only ever offers
 * actions that are valid for the current session state:
 *  - signed in:  switch identity (opens the RBAC modal), sign out
 *  - visitor:    sign in (real route), switch identity (RBAC demo modal)
 */

export interface IdentityMenuSession {
  role: string;
  label: string;
  orgId?: string;
  email?: string;
}

export type IdentityMenuItemId = "identity" | "signin" | "signout";

export interface IdentityMenuItem {
  id: IdentityMenuItemId;
  label: string;
  hint: string;
  /** Set for navigation items; absent for action items handled in-page. */
  href?: string;
}

export function identityMenuItems(
  session: IdentityMenuSession | null
): IdentityMenuItem[] {
  if (session) {
    return [
      {
        id: "identity",
        label: "Switch identity & role",
        hint: "RBAC demo - issue a session for another role or organisation.",
      },
      {
        id: "signout",
        label: "Sign out",
        hint: "Ends the session and returns to the read-only visitor view.",
      },
    ];
  }
  return [
    {
      id: "signin",
      label: "Sign in",
      hint: "Use your account email to reach member and operator actions.",
      href: "/signin",
    },
    {
      id: "identity",
      label: "Identity & role",
      hint: "Preview the RBAC roles available in this demo workspace.",
    },
  ];
}

/** Avatar initial for a session label ("Visitor" when signed out). */
export function identityInitial(session: IdentityMenuSession | null): string {
  const label = (session?.label ?? "Visitor").trim();
  return label ? label.charAt(0).toUpperCase() : "V";
}

/**
 * Next focused index for menu keyboard navigation.
 * ArrowDown/ArrowUp wrap around; Home/End jump to the ends.
 * `current` is -1 when focus has not entered the menu yet.
 */
export function nextMenuIndex(
  current: number,
  key: "ArrowDown" | "ArrowUp" | "Home" | "End",
  count: number
): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % count;
  return current < 0 ? count - 1 : (current - 1 + count) % count;
}
