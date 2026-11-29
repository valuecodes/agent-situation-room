import { describe, expect, it } from "vitest";

import type { SessionRow } from "~/view/messages";
import {
  filterRows,
  formatRelative,
  projectName,
  projectOptions,
  readFilters,
} from "~/webview/format";

const row = (fields: Partial<SessionRow>): SessionRow => ({
  key: "k",
  provider: "Claude Code",
  title: "T",
  status: "idle",
  live: true,
  manuallyCompleted: false,
  open: "chat",
  ...fields,
});

describe("format helpers", () => {
  it("formats relative times", () => {
    const now = 10 * 86_400_000;
    expect(formatRelative(undefined, now)).toBe("no activity recorded");
    expect(formatRelative(now - 10_000, now)).toBe("just now");
    expect(formatRelative(now - 5 * 60_000, now)).toBe("5m ago");
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe("2d ago");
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

  it("filters by project and status", () => {
    const rows = [
      row({ key: "a", projectPath: "/w/a", status: "permission" }),
      row({ key: "b", projectPath: "/w/b", status: "question" }),
      row({ key: "c", projectPath: "/w/a", status: "idle" }),
      row({ key: "d", status: "unknown" }),
    ];
    const keys = (project: string, status: string) =>
      filterRows(rows, { project, status }).map((r) => r.key);
    expect(keys("all", "all")).toStrictEqual(["a", "b", "c", "d"]);
    expect(keys("/w/a", "all")).toStrictEqual(["a", "c"]);
    expect(keys("all", "attention")).toStrictEqual(["a", "b"]);
    expect(keys("none", "unknown")).toStrictEqual(["d"]);
  });

  it("restores saved filters and rejects invalid ones", () => {
    expect(readFilters(undefined)).toStrictEqual({
      project: "all",
      status: "all",
    });
    expect(readFilters({ project: "/w/a", status: "question" })).toStrictEqual({
      project: "/w/a",
      status: "question",
    });
    expect(readFilters({ project: 4, status: "bogus" })).toStrictEqual({
      project: "all",
      status: "all",
    });
  });
});
