import { describe, expect, it } from "vitest";

import {
  applyCompletionFlags,
  markCompleted,
  pruneCompletionFlags,
  reopen,
} from "~/core/completion-flags";
import type { AgentSession } from "~/core/types";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "claude-code:a",
  providerId: "claude-code",
  title: "A",
  status: "idle",
  live: true,
  resumable: true,
  ...fields,
});

describe("completion flags", () => {
  it("marks and reopens", () => {
    const flags = markCompleted({}, "k", 100);
    expect(flags).toStrictEqual({ k: 100 });
    expect(reopen(flags, "k")).toStrictEqual({});
  });

  it("shows a flagged session as completed", () => {
    const result = applyCompletionFlags([session({ lastActivity: 50 })], {
      "claude-code:a": 100,
    });
    expect(result.sessions[0]?.status).toBe("completed");
    expect(result.manual.has("claude-code:a")).toBe(true);
    expect(result.flags).toStrictEqual({ "claude-code:a": 100 });
  });

  it("auto-reopens when the session is active again after being marked", () => {
    const result = applyCompletionFlags(
      [session({ status: "in-progress", lastActivity: 200 })],
      { "claude-code:a": 100 }
    );
    expect(result.sessions[0]?.status).toBe("in-progress");
    expect(result.flags).toStrictEqual({});
    expect(result.manual.size).toBe(0);
  });

  it("stays completed when activity predates the mark or is unknown", () => {
    const flags = { "claude-code:a": 100 };
    expect(
      applyCompletionFlags(
        [session({ status: "in-progress", lastActivity: 90 })],
        flags
      ).sessions[0]?.status
    ).toBe("completed");
    expect(
      applyCompletionFlags([session({ status: "permission" })], flags)
        .sessions[0]?.status
    ).toBe("completed");
    expect(
      applyCompletionFlags(
        [session({ status: "in-progress", lastActivity: 200, live: false })],
        flags
      ).sessions[0]?.status
    ).toBe("completed");
  });

  it("prunes old flags of sessions that are no longer listed", () => {
    expect(
      pruneCompletionFlags(
        { listed: 1, old: 1, fresh: 500 },
        new Set(["listed"]),
        100
      )
    ).toStrictEqual({ listed: 1, fresh: 500 });
  });
});
