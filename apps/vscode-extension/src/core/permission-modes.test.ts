import { describe, expect, it } from "vitest";

import {
  isBackgroundMode,
  isPermissionMode,
  PICKABLE_MODES,
} from "~/core/permission-modes";

describe("permission modes", () => {
  it("knows Claude Code's transcript names only", () => {
    expect(isPermissionMode("plan")).toBe(true);
    expect(isPermissionMode("default")).toBe(true);
    expect(isPermissionMode("manual")).toBe(false);
    expect(isPermissionMode(3)).toBe(false);
  });

  it("offers bypass last in the pickers", () => {
    expect(PICKABLE_MODES.at(-1)).toBe("bypassPermissions");
  });

  it("lets background jobs run only in modes that do not stall them", () => {
    expect(isBackgroundMode("auto")).toBe(true);
    expect(isBackgroundMode("bypassPermissions")).toBe(true);
    expect(isBackgroundMode("plan")).toBe(false);
    expect(isBackgroundMode("default")).toBe(false);
    expect(isBackgroundMode(undefined)).toBe(false);
  });
});
