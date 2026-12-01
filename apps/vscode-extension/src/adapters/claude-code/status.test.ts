import { describe, expect, it } from "vitest";

import type { AgentsEntry } from "~/adapters/claude-code/agents-cli";
import { isLiveEntry, mapClaudeStatus } from "~/adapters/claude-code/status";

const entry = (fields: Partial<AgentsEntry>): AgentsEntry => ({
  cwd: "/work/app",
  ...fields,
});

describe("mapClaudeStatus", () => {
  it("maps busy to in progress", () => {
    expect(mapClaudeStatus(entry({ status: "busy" }))).toStrictEqual({
      status: "in-progress",
    });
  });

  it("maps idle to idle", () => {
    expect(mapClaudeStatus(entry({ status: "idle" })).status).toBe("idle");
  });

  it("maps a waiting permission prompt to permission", () => {
    expect(
      mapClaudeStatus(
        entry({ status: "waiting", waitingFor: "permission prompt" })
      )
    ).toStrictEqual({ status: "permission", detail: "permission prompt" });
  });

  it("maps waiting for input to question", () => {
    expect(
      mapClaudeStatus(entry({ status: "waiting", waitingFor: "input needed" }))
        .status
    ).toBe("question");
  });

  it("keeps an unrecognised waiting reason as unknown with the raw detail", () => {
    expect(
      mapClaudeStatus(entry({ status: "waiting", waitingFor: "plan approval" }))
    ).toStrictEqual({
      status: "unknown",
      detail: "Waiting for: plan approval",
    });
  });

  it("maps waiting without a reason to unknown", () => {
    expect(mapClaudeStatus(entry({ status: "waiting" })).status).toBe(
      "unknown"
    );
  });

  it("maps background states", () => {
    expect(mapClaudeStatus(entry({ state: "working" })).status).toBe(
      "in-progress"
    );
    // Finished background work waits for review; only the user settles it.
    expect(mapClaudeStatus(entry({ state: "done" }))).toStrictEqual({
      status: "idle",
      detail: "Background task finished",
    });
    expect(mapClaudeStatus(entry({ state: "failed" }))).toStrictEqual({
      status: "unknown",
      detail: "State: failed",
    });
  });

  it("treats a blocked background session as needing attention", () => {
    expect(mapClaudeStatus(entry({ state: "blocked" })).status).toBe(
      "question"
    );
    expect(
      mapClaudeStatus(
        entry({ state: "blocked", waitingFor: "permission prompt" })
      ).status
    ).toBe("permission");
  });

  it("prefers the live status over the state of an entry of unknown kind", () => {
    expect(
      mapClaudeStatus(entry({ status: "idle", state: "working" })).status
    ).toBe("idle");
  });

  it("follows a background job's state while it waits between turns", () => {
    const job = { kind: "background", status: "idle" };
    expect(mapClaudeStatus(entry({ ...job, state: "working" })).status).toBe(
      "in-progress"
    );
    expect(mapClaudeStatus(entry({ ...job, state: "done" }))).toStrictEqual({
      status: "idle",
      detail: "Background task finished",
    });
    // Waiting on the user still wins.
    expect(
      mapClaudeStatus(
        entry({
          kind: "background",
          status: "waiting",
          waitingFor: "input needed",
          state: "working",
        })
      ).status
    ).toBe("question");
  });

  it("returns unknown when nothing is reported", () => {
    expect(mapClaudeStatus(entry({}))).toStrictEqual({ status: "unknown" });
  });
});

describe("isLiveEntry", () => {
  it("is live while a status or an active state is reported", () => {
    expect(isLiveEntry(entry({ status: "idle" }))).toBe(true);
    expect(isLiveEntry(entry({ state: "blocked" }))).toBe(true);
    expect(isLiveEntry(entry({ state: "done" }))).toBe(false);
  });
});
