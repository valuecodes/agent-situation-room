import { describe, expect, it } from "vitest";

import type { SessionRow } from "~/view/messages";
import {
  composerHint,
  contextTooltip,
  contextUse,
  doneLabel,
  filterByProject,
  formatDuration,
  formatRelative,
  formatTokens,
  formatUntil,
  groupRows,
  isLongDetail,
  mainAction,
  modeText,
  modeTooltip,
  projectName,
  projectOptions,
  readViewState,
  rowMeta,
  timeTooltip,
} from "~/webview/format";

const row = (fields: Partial<SessionRow>): SessionRow => ({
  key: "k",
  provider: "Claude Code",
  title: "T",
  status: "idle",
  live: true,
  background: false,
  canRunPlan: false,
  canStop: false,
  canResumeHere: false,
  canMessage: false,
  sending: false,
  canResumeInMode: false,
  manuallyCompleted: false,
  open: "chat",
  bucket: "attention",
  section: "active",
  ...fields,
});

describe("doneLabel", () => {
  it("says what Done also ends", () => {
    expect(doneLabel(row({ doneStops: "job" }))).toBe("Done: stops the job");
    expect(doneLabel(row({ doneStops: "terminal" }))).toBe(
      "Done: closes its terminal"
    );
    expect(doneLabel(row({}))).toBe("Done");
  });
});

describe("composerHint", () => {
  it("says a working job's turn is stopped, since nothing asks first", () => {
    expect(composerHint(row({ background: true, canStop: true }))).toMatch(
      /^Stops its current turn first/
    );
  });

  it("says an idle job continues in the background", () => {
    expect(composerHint(row({ background: true }))).toMatch(
      /^Continues the job/
    );
  });

  it("says a chat becomes a background job", () => {
    expect(composerHint(row({}))).toMatch(/becomes a background job\.$/);
  });
});

describe("modeText and modeTooltip", () => {
  it("names the mode", () => {
    expect(modeText("plan")).toBe("Plan mode");
    expect(modeText("default")).toBe("Manual mode");
  });

  it("says where to change the mode", () => {
    expect(modeTooltip(row({ live: true }), "auto")).toBe(
      "Permission mode: Auto, as of its last prompt. Change it in the chat with Shift+Tab."
    );
    expect(
      modeTooltip(row({ live: false, canResumeInMode: true }), "plan")
    ).toBe(
      "Permission mode: Plan, as of its last prompt. Pick a mode to resume it in a terminal tab here in that mode."
    );
    expect(
      modeTooltip(row({ live: false, canResumeInMode: true }), undefined)
    ).toMatch(/^Permission mode: not recorded\. Pick a mode/);
    expect(modeTooltip(row({ live: true, background: true }), "auto")).toBe(
      "Permission mode: Auto, as of its last prompt."
    );
  });
});

describe("mainAction", () => {
  it("attaches to a background job", () => {
    expect(mainAction(row({ background: true, open: "none" }))).toBe("attach");
  });

  it("opens a chat of this window's folder in the chat panel", () => {
    expect(mainAction(row({ open: "chat" }))).toBe("open");
  });

  it("resumes a chat from another folder in a terminal here", () => {
    expect(mainAction(row({ open: "folder", canResumeHere: true }))).toBe(
      "resumeTerminal"
    );
    // No Claude Code extension in this window: the CLI still resumes it.
    expect(mainAction(row({ open: "none", canResumeHere: true }))).toBe(
      "resumeTerminal"
    );
  });

  it("opens the project when it cannot resume here, e.g. running elsewhere", () => {
    expect(mainAction(row({ open: "folder" }))).toBe("openFolder");
    expect(mainAction(row({ open: "none" }))).toBeUndefined();
  });

  it("keeps the reason it cannot open only when nothing opens it", () => {
    const reason = "The Claude Code extension is not installed in this window.";
    expect(
      rowMeta(row({ open: "none", openReason: reason }), 0, false)
    ).toContain(reason);
    expect(
      rowMeta(
        row({ open: "none", openReason: reason, canResumeHere: true }),
        0,
        false
      )
    ).not.toContain(reason);
  });
});

// Times follow the viewer's locale (12 or 24 hour), so compare with it.
const time = (date: Date) =>
  date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

describe("format helpers", () => {
  it("folds a permission prompt's call over eight lines or 600 characters", () => {
    expect(isLongDetail("pnpm test")).toBe(false);
    expect(isLongDetail(Array.from({ length: 8 }, () => "x").join("\n"))).toBe(
      false
    );
    expect(isLongDetail(Array.from({ length: 9 }, () => "x").join("\n"))).toBe(
      true
    );
    expect(isLongDetail("x".repeat(601))).toBe(true);
  });

  it("formats relative times", () => {
    const now = 10 * 86_400_000;
    expect(formatRelative(undefined, now)).toBe("no activity recorded");
    expect(formatRelative(now - 10_000, now)).toBe("just now");
    expect(formatRelative(now - 5 * 60_000, now)).toBe("5m ago");
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe("2d ago");
  });

  it("formats how long a status has lasted", () => {
    const now = 10 * 86_400_000;
    expect(formatDuration(now - 10_000, now)).toBe("<1m");
    expect(formatDuration(now + 60_000, now)).toBe("<1m");
    expect(formatDuration(now - 14 * 60_000, now)).toBe("14m");
    expect(formatDuration(now - 2 * 3_600_000, now)).toBe("2h");
    expect(formatDuration(now - 125 * 60_000, now)).toBe("2h 5m");
    expect(formatDuration(now - 76 * 3_600_000, now)).toBe("3d 4h");
    expect(formatDuration(now - 48 * 3_600_000, now)).toBe("2d");
  });

  it("formats token counts", () => {
    expect(formatTokens(850)).toBe("850");
    expect(formatTokens(96_212)).toBe("96k");
    expect(formatTokens(999_499)).toBe("999k");
    expect(formatTokens(999_500)).toBe("1M");
    expect(formatTokens(1_250_000)).toBe("1.3M");
    expect(formatTokens(12_400_000)).toBe("12M");
  });

  it("measures context use against the window", () => {
    expect(contextUse({ tokens: 96_000, window: 200_000 })).toStrictEqual({
      share: 0.48,
      level: "ok",
    });
    expect(contextUse({ tokens: 140_000, window: 200_000 }).level).toBe("high");
    expect(contextUse({ tokens: 250_000, window: 200_000 })).toStrictEqual({
      share: 1,
      level: "full",
    });
    expect(
      contextTooltip({
        tokens: 96_212,
        window: 200_000,
        model: "claude-opus-5-5",
      })
    ).toBe("96,212 tokens of 200k context (48%) · claude-opus-5-5");
    expect(contextTooltip({ tokens: 500, window: 1_000_000 })).toBe(
      "500 tokens of 1M context (0%)"
    );
  });

  it("shows how long a running status has lasted, with its start in the tooltip", () => {
    const now = 10 * 86_400_000;
    const since = now - 14 * 60_000;
    const blocked = row({
      status: "question",
      statusSince: since,
      lastActivity: now - 5 * 60_000,
    });
    expect(rowMeta(blocked, now, false)).toStrictEqual([
      "Question asked",
      "14m",
    ]);
    expect(timeTooltip(blocked, now)).toBe(
      `Question asked since ${time(new Date(since))}\nLast activity 5m ago`
    );
    expect(timeTooltip(row({ lastActivity: now - 5 * 60_000 }), now)).toBe(
      "Last activity 5m ago"
    );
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

  it("labels a plan approval as one, without the prompt detail", () => {
    const now = 10 * 86_400_000;
    const since = now - 2 * 60_000;
    const plan = row({
      status: "permission",
      statusDetail: "permission prompt",
      statusSince: since,
      approval: {
        id: "p1",
        toolName: "ExitPlanMode",
        detail: "",
        complete: true,
        kind: "plan",
      },
    });
    expect(rowMeta(plan, now, false)).toStrictEqual(["Plan approval", "2m"]);
    expect(timeTooltip(plan, now)).toContain("Plan approval since");
    expect(rowMeta({ ...plan, approval: undefined }, now, false)).toStrictEqual(
      ["Permission required", "2m", "permission prompt"]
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

  it("filters by project", () => {
    const rows = [
      row({ key: "a", projectPath: "/w/a" }),
      row({ key: "b", projectPath: "/w/b" }),
      row({ key: "c", projectPath: "/w/a" }),
      row({ key: "d" }),
    ];
    const keys = (project: string, current?: string) =>
      filterByProject(rows, project, current).map((r) => r.key);
    expect(keys("all")).toStrictEqual(["a", "b", "c", "d"]);
    expect(keys("/w/a")).toStrictEqual(["a", "c"]);
    expect(keys("none")).toStrictEqual(["d"]);
    // "current" is this window's folder, and all projects without one.
    expect(keys("current", "/w/b/")).toStrictEqual(["b"]);
    expect(keys("current", undefined)).toStrictEqual(["a", "b", "c", "d"]);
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
      filters: { project: "current" },
      collapsed: ["done"],
    });
    expect(
      readViewState({
        projectFilter: "/w/a",
        collapsed: ["active", "bogus"],
      })
    ).toStrictEqual({
      filters: { project: "/w/a" },
      collapsed: ["active"],
    });
    expect(readViewState({ projectFilter: 4, collapsed: "x" })).toStrictEqual({
      filters: { project: "current" },
      collapsed: ["done"],
    });
  });

  it("ignores the tile filter saved by older versions", () => {
    expect(
      readViewState({ projectFilter: "/w/a", bucket: "running" }).filters
    ).toStrictEqual({ project: "/w/a" });
  });

  it("ignores the project saved by older versions, so current applies", () => {
    expect(readViewState({ project: "all" }).filters.project).toBe("current");
  });
});
