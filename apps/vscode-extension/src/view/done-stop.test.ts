import { describe, expect, it } from "vitest";

import type { AgentAdapter, AgentSession } from "~/core/types";
import { canStop, doneStopOf, turnRunning } from "~/view/done-stop";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "k",
  providerId: "claude-code",
  sessionId: "s",
  title: "T",
  status: "idle",
  live: true,
  ...fields,
});

const adapter = (
  options: { background?: boolean; owns?: boolean } = {}
): AgentAdapter => ({
  id: "claude-code",
  displayName: "Claude Code",
  listSessions: () => Promise.resolve({ sessions: [] }),
  canOpen: () => ({ kind: "chat" }),
  open: () => Promise.resolve(),
  openFolder: () => Promise.resolve(),
  terminal: {
    canResume: () => ({ ok: true }),
    resume: () => "started",
    newChat: () => undefined,
    canClose: () => options.owns === true,
    close: () => Promise.resolve(options.owns === true),
  },
  ...(options.background === false
    ? {}
    : {
        background: {
          attach: () => undefined,
          canRunPlan: () => ({ ok: true }),
          runPlan: () => Promise.resolve("started" as const),
          stop: () => Promise.resolve(true),
          sendMessage: () => Promise.resolve(true),
          jobTitle: (s: AgentSession) => s.title,
        },
      }),
});

describe("doneStopOf", () => {
  it("stops a running background job", () => {
    const job = session({ background: true, jobRunning: true });
    expect(doneStopOf(job, adapter())).toBe("job");
    expect(canStop(job, adapter())).toBe(true);
  });

  it("only marks a finished job or one the adapter cannot stop", () => {
    expect(
      doneStopOf(session({ background: true }), adapter())
    ).toBeUndefined();
    expect(
      doneStopOf(
        session({ background: true, jobRunning: true }),
        adapter({ background: false })
      )
    ).toBeUndefined();
  });

  it("closes a chat in a terminal of this window", () => {
    expect(doneStopOf(session({}), adapter({ owns: true }))).toBe("terminal");
  });

  it("only marks a chat this window does not run", () => {
    expect(doneStopOf(session({}), adapter())).toBeUndefined();
    expect(doneStopOf(session({}), undefined)).toBeUndefined();
  });
});

describe("turnRunning", () => {
  it("is true while it works or waits on you mid-turn", () => {
    expect(turnRunning("in-progress")).toBe(true);
    expect(turnRunning("permission")).toBe(true);
    expect(turnRunning("question")).toBe(true);
  });

  it("is false between turns", () => {
    expect(turnRunning("idle")).toBe(false);
    expect(turnRunning("unknown")).toBe(false);
    expect(turnRunning("completed")).toBe(false);
  });
});
