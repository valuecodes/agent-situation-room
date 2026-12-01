import { describe, expect, it } from "vitest";

import type { AgentSession } from "~/core/types";
import { rowContext, statusSinceOf } from "~/view/row-details";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "k",
  providerId: "claude-code",
  sessionId: "s",
  title: "T",
  status: "question",
  live: true,
  ...fields,
});

describe("row details", () => {
  it("times only running sessions in a status that lasts", () => {
    const since = new Map([["k", 1000]]);
    expect(statusSinceOf(session({}), since)).toBe(1000);
    expect(statusSinceOf(session({ live: false }), since)).toBeUndefined();
    expect(
      statusSinceOf(session({ status: "completed" }), since)
    ).toBeUndefined();
    expect(
      statusSinceOf(session({ status: "unknown" }), since)
    ).toBeUndefined();
  });

  it("measures context against the window, or 1M once past it", () => {
    expect(rowContext(undefined, 200_000)).toBeUndefined();
    expect(rowContext({ tokens: 96_000, model: "m" }, 200_000)).toStrictEqual({
      tokens: 96_000,
      model: "m",
      window: 200_000,
    });
    expect(rowContext({ tokens: 250_000 }, 200_000)?.window).toBe(1_000_000);
    expect(rowContext({ tokens: 1_200_000 }, 1_000_000)?.window).toBe(
      1_000_000
    );
    expect(rowContext({ tokens: 2_500_000 }, 2_000_000)?.window).toBe(
      2_000_000
    );
  });
});
