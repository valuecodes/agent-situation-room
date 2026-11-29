import { describe, expect, it } from "vitest";

import { activeSnoozes, parseSnoozes } from "~/core/snoozes";
import type { AgentSession } from "~/core/types";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "k",
  providerId: "claude-code",
  title: "T",
  status: "idle",
  live: true,
  resumable: true,
  ...fields,
});

describe("snoozes", () => {
  it("parses stored snoozes defensively", () => {
    expect(
      parseSnoozes({ a: { at: 1, until: 2 }, b: { at: "1" }, c: null })
    ).toStrictEqual({ a: { at: 1, until: 2 } });
    expect(parseSnoozes(undefined)).toStrictEqual({});
  });

  it("keeps a snooze until it expires", () => {
    const snoozes = { k: { at: 100, until: 500 } };
    expect(activeSnoozes(snoozes, [session({})], 400)).toStrictEqual(snoozes);
    expect(activeSnoozes(snoozes, [session({})], 500)).toStrictEqual({});
  });

  it("wakes a session that asks for you again", () => {
    const snoozes = { k: { at: 100, until: 500 } };
    expect(
      activeSnoozes(
        snoozes,
        [session({ status: "permission", lastActivity: 200 })],
        300
      )
    ).toStrictEqual({});
    expect(
      activeSnoozes(
        snoozes,
        [session({ status: "idle", lastActivity: 200 })],
        300
      )
    ).toStrictEqual(snoozes);
  });

  it("drops snoozes of sessions that are no longer listed", () => {
    expect(
      activeSnoozes({ gone: { at: 1, until: 500 } }, [session({})], 100)
    ).toStrictEqual({});
  });
});
