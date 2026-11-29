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
  resumable: true,
};

describe("remembered sessions", () => {
  it("remembers live sessions with an ID, metadata only", () => {
    const result = rememberLive(
      {},
      [
        live,
        { ...live, key: "k2", live: false },
        { ...live, key: "k3", sessionId: undefined },
      ],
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
