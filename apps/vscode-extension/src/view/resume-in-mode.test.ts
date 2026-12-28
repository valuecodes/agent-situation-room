import { describe, expect, it } from "vitest";

import type { AgentAdapter, AgentSession } from "~/core/types";
import { canResumeInMode } from "~/view/resume-in-mode";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "k",
  providerId: "claude-code",
  sessionId: "s",
  title: "T",
  status: "unknown",
  live: false,
  ...fields,
});

const adapter = (canResume: boolean): AgentAdapter => ({
  id: "claude-code",
  displayName: "Claude Code",
  listSessions: () => Promise.resolve({ sessions: [] }),
  canOpen: () => ({ kind: "chat" }),
  open: () => Promise.resolve(),
  openFolder: () => Promise.resolve(),
  terminal: {
    canResume: () =>
      canResume ? { ok: true } : { ok: false, reason: "Unknown folder." },
    resume: () => "started",
    newChat: () => undefined,
    canClose: () => false,
    close: () => Promise.resolve(false),
  },
});

describe("canResumeInMode", () => {
  it("offers a chat that is not running, from any folder", () => {
    expect(canResumeInMode(session({}), adapter(true), true)).toBe(true);
  });

  it("never offers a running chat, a background job or one it cannot resume", () => {
    expect(canResumeInMode(session({ live: true }), adapter(true), true)).toBe(
      false
    );
    expect(
      canResumeInMode(session({ background: true }), adapter(true), true)
    ).toBe(false);
    expect(canResumeInMode(session({}), adapter(false), true)).toBe(false);
    expect(canResumeInMode(session({}), undefined, true)).toBe(false);
  });

  it("offers nothing while live status is unavailable: a chat may run", () => {
    expect(canResumeInMode(session({}), adapter(true), false)).toBe(false);
  });
});
