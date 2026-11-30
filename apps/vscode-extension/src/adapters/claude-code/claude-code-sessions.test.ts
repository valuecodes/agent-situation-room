import { describe, expect, it, vi } from "vitest";

import type { CliResult } from "~/adapters/claude-code/agents-cli";
import { collectClaudeSessions } from "~/adapters/claude-code/claude-code-sessions";
import type {
  TranscriptFile,
  TranscriptReader,
} from "~/adapters/claude-code/transcripts";
import type { RememberedSession } from "~/core/types";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";

const fakeReader = (
  files: Record<string, number>,
  history: TranscriptFile[] = [],
  titles: { customTitle?: string; generatedTitle?: string } = {
    generatedTitle: "From history",
  }
) => {
  const meta = vi.fn<TranscriptReader["meta"]>((_file, budget) => {
    budget.reads -= 1;
    return Promise.resolve({ ...titles, cwd: "/work/old" });
  });
  const reader: TranscriptReader = {
    find: (sessionId) => {
      const mtimeMs = files[sessionId];
      return Promise.resolve(
        mtimeMs === undefined
          ? undefined
          : { sessionId, path: `/t/${sessionId}.jsonl`, mtimeMs }
      );
    },
    listRecent: () => Promise.resolve(history),
    meta,
  };
  return { reader, meta };
};

const cli = (result: CliResult) => () => Promise.resolve(result);

const remembered: RememberedSession = {
  key: `claude-code:${ID_B}`,
  providerId: "claude-code",
  sessionId: ID_B,
  title: "Earlier",
  projectPath: "/work/app",
  lastSeen: 500,
};

describe("collectClaudeSessions", () => {
  it("builds live sessions and marks only those with a transcript resumable", async () => {
    const { reader } = fakeReader({ [ID_A]: 9000 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            {
              cwd: "/work/app",
              sessionId: ID_A,
              name: "app-ea",
              status: "busy",
              startedAt: 100,
            },
            {
              cwd: "/work/app",
              sessionId: ID_C,
              status: "idle",
              startedAt: 200,
            },
            { cwd: "/work/app", pid: 7, status: "idle" },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    expect(snapshot.error).toBeUndefined();
    expect(snapshot.sessions).toMatchObject([
      {
        key: `claude-code:${ID_A}`,
        title: "app-ea",
        status: "in-progress",
        live: true,
        resumable: true,
        lastActivity: 9000,
      },
      {
        key: `claude-code:${ID_C}`,
        title: "Session 33333333",
        resumable: false,
        lastActivity: 200,
      },
      {
        key: "claude-code:pid:7",
        sessionId: undefined,
        title: "New session",
        statusDetail: "No session ID reported yet",
      },
    ]);
  });

  it("keeps remembered sessions as not running, or stale when the CLI fails", async () => {
    const { reader } = fakeReader({ [ID_B]: 800 });
    const options = {
      transcripts: reader,
      history: { enabled: false, sinceMs: 0 },
    };
    const ok = await collectClaudeSessions(
      { ...options, runCli: cli({ ok: true, entries: [] }) },
      [remembered]
    );
    expect(ok.sessions).toMatchObject([
      {
        key: remembered.key,
        status: "unknown",
        statusDetail: "Not running",
        live: false,
        resumable: true,
        lastActivity: 800,
      },
    ]);
    const failed = await collectClaudeSessions(
      { ...options, runCli: cli({ ok: false, error: "CLI missing" }) },
      [remembered]
    );
    expect(failed.error).toBe("CLI missing");
    expect(failed.sessions[0]?.statusDetail).toBe("Live status unavailable");
  });

  it("prefers the live entry over a remembered one", async () => {
    const { reader } = fakeReader({});
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            {
              cwd: "/work/app",
              sessionId: ID_B,
              status: "waiting",
              waitingFor: "permission prompt",
            },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      [remembered]
    );
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.sessions[0]?.status).toBe("permission");
  });

  it("never reads transcript content while history is off", async () => {
    const history = [{ sessionId: ID_C, path: "/t/c.jsonl", mtimeMs: 5 }];
    const { reader, meta } = fakeReader({ [ID_A]: 9000 }, history);
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            { cwd: "/work/my_app", sessionId: ID_A, name: "my-app-3f" },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    expect(meta).not.toHaveBeenCalled();
    expect(snapshot.sessions.map((s) => s.title)).toStrictEqual(["my-app-3f"]);
  });

  it("replaces default names with the transcript title when enabled", async () => {
    const { reader, meta } = fakeReader({ [ID_A]: 1, [ID_B]: 1, [ID_C]: 1 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            { cwd: "/work/my_app", sessionId: ID_A, name: "my-app-3f" },
            { cwd: "/work/my_app", sessionId: ID_B, name: "Billing fix" },
            { cwd: "/work/my_app", sessionId: ID_C },
          ],
        }),
        transcripts: reader,
        history: { enabled: true, sinceMs: 0 },
      },
      []
    );
    expect(snapshot.sessions.map((s) => s.title)).toStrictEqual([
      "From history",
      "Billing fix",
      "From history",
    ]);
    // The user-chosen name is kept without reading its transcript.
    expect(meta).toHaveBeenCalledTimes(2);
  });

  it("prefers a custom transcript title and keeps the name without one", async () => {
    const custom = fakeReader({ [ID_A]: 1 }, [], {
      customTitle: "Mine",
      generatedTitle: "Generated",
    });
    const entries = [{ cwd: "/work/app", sessionId: ID_A, name: "app-ea" }];
    const options = { history: { enabled: true, sinceMs: 0 } };
    const withCustom = await collectClaudeSessions(
      {
        ...options,
        runCli: cli({ ok: true, entries }),
        transcripts: custom.reader,
      },
      []
    );
    expect(withCustom.sessions[0]?.title).toBe("Mine");
    const none = fakeReader({ [ID_A]: 1 }, [], {});
    const withoutTitle = await collectClaudeSessions(
      {
        ...options,
        runCli: cli({ ok: true, entries }),
        transcripts: none.reader,
      },
      []
    );
    expect(withoutTitle.sessions[0]?.title).toBe("app-ea");
  });

  it("adds history sessions as unknown and resumable when enabled", async () => {
    const history = [{ sessionId: ID_C, path: "/t/c.jsonl", mtimeMs: 5 }];
    const { reader, meta } = fakeReader({}, history);
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({ ok: true, entries: [] }),
        transcripts: reader,
        history: { enabled: true, sinceMs: 0 },
      },
      []
    );
    expect(meta).toHaveBeenCalledOnce();
    expect(snapshot.sessions).toMatchObject([
      {
        key: `claude-code:${ID_C}`,
        title: "From history",
        projectPath: "/work/old",
        status: "unknown",
        resumable: true,
      },
    ]);
  });
});
