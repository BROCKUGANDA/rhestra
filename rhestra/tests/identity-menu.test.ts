import { describe, expect, it } from "vitest";
import {
  identityInitial,
  identityMenuItems,
  nextMenuIndex,
} from "../src/lib/client/identity-menu";

const member = { role: "member", label: "Amara Asante", orgId: "org_kilifi" };

describe("identityMenuItems", () => {
  it("offers sign-out (and no sign-in) when signed in", () => {
    const items = identityMenuItems(member);
    expect(items.map((i) => i.id)).toEqual(["identity", "signout"]);
    expect(items.find((i) => i.id === "signout")?.href).toBeUndefined();
  });

  it("offers sign-in with a real href when signed out", () => {
    const items = identityMenuItems(null);
    expect(items.map((i) => i.id)).toEqual(["signin", "identity"]);
    expect(items[0].href).toBe("/signin");
  });
});

describe("identityInitial", () => {
  it("uses the label initial and falls back to V for visitors", () => {
    expect(identityInitial(member)).toBe("A");
    expect(identityInitial(null)).toBe("V");
    expect(identityInitial({ role: "oracle", label: "  " })).toBe("V");
  });
});

describe("nextMenuIndex", () => {
  it("moves down from no focus to the first item and wraps at the end", () => {
    expect(nextMenuIndex(-1, "ArrowDown", 3)).toBe(0);
    expect(nextMenuIndex(0, "ArrowDown", 3)).toBe(1);
    expect(nextMenuIndex(2, "ArrowDown", 3)).toBe(0);
  });

  it("moves up from no focus to the last item and wraps at the start", () => {
    expect(nextMenuIndex(-1, "ArrowUp", 3)).toBe(2);
    expect(nextMenuIndex(0, "ArrowUp", 3)).toBe(2);
  });

  it("supports Home/End and guards empty menus", () => {
    expect(nextMenuIndex(1, "Home", 3)).toBe(0);
    expect(nextMenuIndex(1, "End", 3)).toBe(2);
    expect(nextMenuIndex(-1, "ArrowDown", 0)).toBe(-1);
  });
});
