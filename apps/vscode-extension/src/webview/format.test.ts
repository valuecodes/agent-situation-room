import { describe, expect, it } from "vitest";

import type { SessionRow } from "~/view/messages";
import {
  filterRows,
  formatRelative,
  formatUntil,
  groupRows,
  projectName,
  projectOptions,
  readViewState,
  rowMeta,
} from "~/webview/format";

const row = (fields: Partial<SessionRow>): SessionRow => ({
  key: "k",
  provider: "Claude Code",
  title: "T",
  status: "idle",
  live: true,
  background: false,
  canBackground: false,
  canRunPlan: false,
  manuallyCompleted: false,
  open: "chat",
  bucket: "attention",
  section: "active",
  ...fields,
});

// Times follow the viewer's locale (12 or 24 hour), so compare with it.
const time = (date: Date) =>
  date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

describe("format helpers", () => {
  it("formats relative times", () => {
    const now = 10 * 86_400_000;
    expect(formatRelative(undefined, now)).toBe("no activity recorded");
    expect(formatRelative(now - 10_000, now)).toBe("just now");
    expect(formatRelative(now - 5 * 60_000, now)).toBe("5m ago");
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe("2d ago");
  });

  it("formats a snooze end today and on another day", () => {
    const now = new Date(2026, 10, 29, 10, 0).getTime();
    const today = new Date(2026, 10, 29, 14, 0);
    const tomorrow = new Date(2026, 10, 30, 9, 0);
    expect(formatUntil(today.getTime(), now)).toBe(`until ${time(today)}`);
    expect(formatUntil(tomorrow.getTime(), now)).toBe(
      `until ${tomorrow.toLocaleDateString([], { weekday: "short" })} ${time(tomorrow)}`
    );
  });

  it("builds the meta line without repeating the status", () => {
    const now = 10 * 86_400_000;
    const at = now - 5 * 60_000;
    expect(rowMeta(row({ lastActivity: at }), now, false)).toStrictEqual([
      "Ready for review",
      "5m ago",
    ]);
    // An unknown status shows its detail in place of "Unknown".
    expect(
      rowMeta(
        row({ status: "unknown", statusDetail: "Not running" }),
        now,
        false
      )
    ).toStrictEqual(["Not running", "no activity recorded"]);
    expect(rowMeta(row({ status: "unknown" }), now, false)).toStrictEqual([
      "Unknown",
      "no activity recorded",
    ]);
    // Other details, the project and why nothing opens come after.
    expect(
      rowMeta(
        row({
          statusDetail: "From transcript history",
          projectPath: "/w/app",
          open: "none",
          openReason: "No message sent yet.",
        }),
        now,
        true
      )
    ).toStrictEqual([
      "Ready for review",
      "no activity recorded",
      "app",
      "From transcript history",
      "No message sent yet.",
    ]);
    const until = new Date(now + 3_600_000);
    expect(
      rowMeta(row({ snoozedUntil: until.getTime() }), now, false)
    ).toStrictEqual([
      "Ready for review",
      "no activity recorded",
      `Snoozed ${formatUntil(until.getTime(), now)}`,
    ]);
  });

  it("names projects by their last path segment", () => {
    expect(projectName("/home/me/app/")).toBe("app");
    expect(projectName(String.raw`C:\code\app`)).toBe("app");
    expect(projectName(undefined)).toBe("Unknown project");
  });

  it("lists distinct projects sorted by name", () => {
    expect(
      projectOptions([
        row({ projectPath: "/w/zeta" }),
        row({ projectPath: "/w/alpha" }),
        row({ projectPath: "/w/zeta" }),
        row({}),
      ])
    ).toStrictEqual([
      ["/w/alpha", "alpha"],
      ["none", "Unknown project"],
      ["/w/zeta", "zeta"],
    ]);
  });

  it("filters by project and recap bucket", () => {
    const rows = [
      row({ key: "a", projectPath: "/w/a", bucket: "attention" }),
      row({ key: "b", projectPath: "/w/b", bucket: "running" }),
      row({ key: "c", projectPath: "/w/a", bucket: "completed" }),
      row({ key: "d", bucket: "attention" }),
    ];
    const keys = (project: string, bucket: string, current?: string) =>
      filterRows(rows, { project, bucket }, current).map((r) => r.key);
    expect(keys("all", "all")).toStrictEqual(["a", "b", "c", "d"]);
    expect(keys("/w/a", "all")).toStrictEqual(["a", "c"]);
    expect(keys("all", "attention")).toStrictEqual(["a", "d"]);
    expect(keys("none", "attention")).toStrictEqual(["d"]);
    // "current" is this window's folder, and all projects without one.
    expect(keys("current", "all", "/w/b/")).toStrictEqual(["b"]);
    expect(keys("current", "all", undefined)).toStrictEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("groups rows into sections in order, keeping the row order", () => {
    const groups = groupRows([
      row({ key: "done", section: "done" }),
      row({ key: "active-1", section: "active", bucket: "running" }),
      row({ key: "pin-late", section: "pinned", pinnedAt: 20 }),
      row({ key: "active-2", section: "active", bucket: "attention" }),
      row({ key: "pin-early", section: "pinned", pinnedAt: 10 }),
      row({ key: "snooze-late", section: "snoozed", snoozedUntil: 900 }),
      row({ key: "snooze-soon", section: "snoozed", snoozedUntil: 100 }),
    ]);
    expect(
      groups.map((g) => [g.section, g.rows.map((r) => r.key)])
    ).toStrictEqual([
      ["pinned", ["pin-late", "pin-early"]],
      ["active", ["active-1", "active-2"]],
      ["snoozed", ["snooze-late", "snooze-soon"]],
      ["done", ["done"]],
    ]);
  });

  it("drops a collapsed section saved by older versions", () => {
    expect(
      readViewState({ collapsed: ["working", "done"] }).collapsed
    ).toStrictEqual(["done"]);
  });

  it("restores saved view state and rejects invalid values", () => {
    expect(readViewState(undefined)).toStrictEqual({
      filters: { project: "current", bucket: "all" },
      collapsed: ["done"],
    });
    expect(
      readViewState({
        projectFilter: "/w/a",
        bucket: "running",
        collapsed: ["active", "bogus"],
      })
    ).toStrictEqual({
      filters: { project: "/w/a", bucket: "running" },
      collapsed: ["active"],
    });
    expect(
      readViewState({ projectFilter: 4, bucket: "bogus", collapsed: "x" })
    ).toStrictEqual({
      filters: { project: "current", bucket: "all" },
      collapsed: ["done"],
    });
  });

  it("ignores the project saved by older versions, so current applies", () => {
    expect(readViewState({ project: "all" }).filters.project).toBe("current");
  });
});
