import { describe, expect, it } from "vitest";

import {
  collectClaudeSessions,
  preferEntry,
} from "~/adapters/claude-code/claude-code-sessions";
import type { TranscriptReader } from "~/adapters/claude-code/transcripts";
import type { AgentSession } from "~/core/types";

const ID = "2933500a-4f11-4f39-8a5f-1dc24ae922e1";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: `claude-code:${ID}`,
  providerId: "claude-code",
  sessionId: ID,
  title: "T",
  status: "idle",
  live: true,
  ...fields,
});

describe("duplicate entries for one session", () => {
  it("prefers the live entry, then the one that needs you, then the newest", () => {
    const idle = session({ lastActivity: 2000 });
    const question = session({ status: "question", lastActivity: 1000 });
    expect(preferEntry(idle, question)).toBe(question);
    expect(preferEntry(question, idle)).toBe(question);
    const ended = session({ status: "permission", live: false });
    expect(preferEntry(ended, idle)).toBe(idle);
    const newer = session({ lastActivity: 3000 });
    expect(preferEntry(idle, newer)).toBe(newer);
    expect(preferEntry(newer, idle)).toBe(newer);
  });

  it("shows a question from the second process of a resumed chat", async () => {
    const reader: TranscriptReader = {
      find: (sessionId) =>
        Promise.resolve({
          sessionId,
          path: `/t/${sessionId}.jsonl`,
          mtimeMs: 1,
        }),
      listRecent: () => Promise.resolve([]),
      meta: () => Promise.resolve({}),
      invalidate: () => undefined,
    };
    const snapshot = await collectClaudeSessions(
      {
        runCli: () =>
          Promise.resolve({
            ok: true,
            entries: [
              // An older copy, left idle after the chat was resumed.
              { cwd: "/w", sessionId: ID, startedAt: 1000, status: "idle" },
              {
                cwd: "/w",
                sessionId: ID,
                startedAt: 2000,
                status: "waiting",
                waitingFor: "input needed",
              },
            ],
          }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.sessions[0]?.status).toBe("question");
  });
});
