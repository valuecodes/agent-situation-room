import { describe, expect, it } from "vitest";

import { trackSince } from "~/core/state-since";
import type { AgentSession } from "~/core/types";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "claude-code:a",
  providerId: "claude-code",
  sessionId: "a",
  title: "T",
  status: "in-progress",
  live: true,
  ...fields,
});

describe("trackSince", () => {
  it("seeds a quiet status from the last activity, a working one from now", () => {
    const now = 100_000;
    const tracked = trackSince(
      new Map(),
      [
        session({ key: "q", status: "question", lastActivity: 40_000 }),
        session({ key: "w", status: "in-progress", lastActivity: 40_000 }),
        session({ key: "n", status: "idle" }),
        // A clock skewed into the future never yields a negative duration.
        session({ key: "f", status: "permission", lastActivity: 200_000 }),
      ],
      now
    );
    expect(tracked.get("q")).toStrictEqual({
      status: "question",
      since: 40_000,
    });
    expect(tracked.get("w")?.since).toBe(now);
    expect(tracked.get("n")?.since).toBe(now);
    expect(tracked.get("f")?.since).toBe(now);
  });

  it("keeps the start while the status holds and restarts it on a change", () => {
    const first = trackSince(
      new Map(),
      [session({ status: "in-progress" })],
      1000
    );
    const same = trackSince(
      first,
      [session({ status: "in-progress", lastActivity: 1500 })],
      2000
    );
    expect(same.get("claude-code:a")?.since).toBe(1000);
    // Noticed late: a quiet status counts from its transcript write.
    const changed = trackSince(
      same,
      [session({ status: "question", lastActivity: 2500 })],
      3000
    );
    expect(changed.get("claude-code:a")).toStrictEqual({
      status: "question",
      since: 2500,
    });
    // A last activity older than the previous status: starts now.
    const stale = trackSince(
      changed,
      [session({ status: "idle", lastActivity: 2000 })],
      4000
    );
    expect(stale.get("claude-code:a")?.since).toBe(4000);
    // Back to working: starts now.
    const working = trackSince(
      stale,
      [session({ status: "in-progress", lastActivity: 4500 })],
      5000
    );
    expect(working.get("claude-code:a")?.since).toBe(5000);
  });

  it("keeps the start through an unknown status that says nothing", () => {
    const blocked = trackSince(
      new Map(),
      [session({ status: "permission", lastActivity: 1000 })],
      2000
    );
    const permission = session({ status: "permission", lastActivity: 1000 });
    // A live session with an unrecognised reason.
    const unrecognised = trackSince(
      blocked,
      [session({ status: "unknown" })],
      3000
    );
    expect(
      trackSince(unrecognised, [permission], 4000).get("claude-code:a")
    ).toStrictEqual({ status: "permission", since: 1000 });
    // A failed status check.
    const failed = trackSince(
      blocked,
      [session({ status: "unknown", live: false })],
      3000,
      true
    );
    expect(
      trackSince(failed, [permission], 4000).get("claude-code:a")
    ).toStrictEqual({ status: "permission", since: 1000 });
  });

  it("starts over once a session was seen stopped", () => {
    const waiting = trackSince(
      new Map(),
      [session({ status: "question", lastActivity: 1000 })],
      2000
    );
    const stopped = trackSince(
      waiting,
      [session({ status: "unknown", live: false, lastActivity: 1000 })],
      3000
    );
    // Resumed later, waiting on the same question without a new write.
    const resumed = trackSince(
      stopped,
      [session({ status: "question", lastActivity: 1000 })],
      9000
    );
    expect(resumed.get("claude-code:a")).toStrictEqual({
      status: "question",
      since: 9000,
    });
  });

  it("drops sessions that are no longer listed", () => {
    const first = trackSince(new Map(), [session({})], 1000);
    expect(trackSince(first, [], 2000).size).toBe(0);
  });
});
