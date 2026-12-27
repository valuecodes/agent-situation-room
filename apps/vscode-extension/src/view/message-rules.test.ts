import { describe, expect, it } from "vitest";

import type { AgentAdapter, AgentSession } from "~/core/types";
import { canMessage } from "~/view/message-rules";

const session = (overrides: Partial<AgentSession> = {}): AgentSession => ({
  key: "claude-code:s1",
  providerId: "claude-code",
  sessionId: "s1",
  title: "Fix login",
  projectPath: "/work/app",
  status: "idle",
  live: false,
  ...overrides,
});

const withBackground = { background: {} } as unknown as AgentAdapter;
const withoutBackground = {} as unknown as AgentAdapter;

describe("canMessage", () => {
  it("offers a box on a background session, running or not", () => {
    expect(
      canMessage(session({ background: true, live: true }), withBackground)
    ).toBe(true);
    expect(canMessage(session({ background: true }), withBackground)).toBe(
      true
    );
  });

  it("offers a box on a chat no process runs", () => {
    expect(canMessage(session(), withBackground)).toBe(true);
  });

  it("offers none on a running chat: nothing can type into it", () => {
    expect(canMessage(session({ live: true }), withBackground)).toBe(false);
  });

  it("offers none on a chat whose folder is unknown", () => {
    expect(
      canMessage(session({ projectPath: undefined }), withBackground)
    ).toBe(false);
  });

  it("offers none without background support or an adapter", () => {
    expect(canMessage(session(), withoutBackground)).toBe(false);
    expect(canMessage(session(), undefined)).toBe(false);
  });
});
