import { describe, expect, it } from "vitest";

import {
  parseFlags,
  parseRemembered,
  pruneRemembered,
  rememberLive,
} from "~/core/remembered-sessions";
import type { AgentSession } from "~/core/types";

const live: AgentSession = {
  key: "claude-code:a",
  providerId: "claude-code",
  sessionId: "a",
  title: "A",
  projectPath: "/work/app",
  status: "idle",
  live: true,
};

describe("remembered sessions", () => {
  it("remembers live sessions, metadata only", () => {
    const result = rememberLive(
      {},
      [live, { ...live, key: "k2", live: false }],
      1000
    );
    expect(result).toStrictEqual({
      "claude-code:a": {
        key: "claude-code:a",
        providerId: "claude-code",
        sessionId: "a",
        title: "A",
        projectPath: "/work/app",
        lastSeen: 1000,
      },
    });
  });

  it("updates lastSeen at most once a minute unless metadata changes", () => {
    const first = rememberLive({}, [live], 1000);
    expect(rememberLive(first, [live], 30_000)).toStrictEqual(first);
    expect(rememberLive(first, [live], 61_000)["claude-code:a"]?.lastSeen).toBe(
      61_000
    );
    expect(
      rememberLive(first, [{ ...live, title: "Renamed" }], 2000)[
        "claude-code:a"
      ]?.title
    ).toBe("Renamed");
  });

  it("stores the remember title instead of a prompt shown as the title", () => {
    const shown = {
      ...live,
      title: "Fix the login bug",
      rememberTitle: "app-3f",
    };
    const stored = rememberLive({}, [shown], 1000)["claude-code:a"];
    expect(stored?.title).toBe("app-3f");
    expect(JSON.stringify(stored)).not.toContain("login");
    // Unchanged metadata: no rewrite within the minute.
    const first = rememberLive({}, [shown], 1000);
    expect(rememberLive(first, [shown], 30_000)).toStrictEqual(first);
  });

  it("remembers that a session runs in the background", () => {
    const first = rememberLive({}, [{ ...live, background: true }], 1000);
    expect(first["claude-code:a"]?.background).toBe(true);
    // Moving back to a tab is a metadata change: rewritten right away.
    const back = rememberLive(first, [live], 2000);
    expect(back["claude-code:a"]).not.toHaveProperty("background");
    expect(parseRemembered(first)["claude-code:a"]?.background).toBe(true);
    expect(
      parseRemembered({
        x: {
          providerId: "p",
          sessionId: "s",
          title: "t",
          lastSeen: 1,
          background: "yes",
        },
      }).x
    ).not.toHaveProperty("background");
  });

  it("prunes entries older than the cutoff", () => {
    const stored = rememberLive({}, [live], 1000);
    expect(pruneRemembered(stored, 2000)).toStrictEqual({});
    expect(pruneRemembered(stored, 1000)).toStrictEqual(stored);
  });

  it("parses stored data defensively", () => {
    expect(parseRemembered(undefined)).toStrictEqual({});
    expect(
      parseRemembered({
        good: {
          providerId: "p",
          sessionId: "s",
          title: "t",
          lastSeen: 1,
          projectPath: 5,
        },
        bad: { providerId: "p" },
        worse: "x",
      })
    ).toStrictEqual({
      good: {
        key: "good",
        providerId: "p",
        sessionId: "s",
        title: "t",
        projectPath: undefined,
        lastSeen: 1,
      },
    });
    expect(parseFlags({ a: 1, b: "2" })).toStrictEqual({ a: 1 });
    expect(parseFlags(null)).toStrictEqual({});
  });
});
