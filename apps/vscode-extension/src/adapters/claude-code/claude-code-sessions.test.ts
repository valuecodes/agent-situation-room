import { describe, expect, it, vi } from "vitest";

import type { CliResult } from "~/adapters/claude-code/agents-cli";
import { collectClaudeSessions } from "~/adapters/claude-code/claude-code-sessions";
import type { TranscriptMeta } from "~/adapters/claude-code/transcript-lines";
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
  titles: Omit<TranscriptMeta, "cwd"> = { generatedTitle: "From history" }
) => {
  const meta = vi.fn<TranscriptReader["meta"]>((_file, budget) => {
    budget.looks -= 1;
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
    invalidate: () => undefined,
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
  it("lists only live sessions that have a transcript", async () => {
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
              pid: 41,
            },
            // No message sent yet: no transcript.
            { cwd: "/work/app", sessionId: ID_C, status: "idle" },
            // No session ID reported yet.
            { cwd: "/work/app", pid: 7, status: "idle" },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    expect(snapshot.error).toBeUndefined();
    expect(snapshot.sessions).toStrictEqual([
      {
        key: `claude-code:${ID_A}`,
        providerId: "claude-code",
        sessionId: ID_A,
        title: "app-ea",
        projectPath: "/work/app",
        lastActivity: 9000,
        status: "in-progress",
        statusDetail: undefined,
        live: true,
        pid: 41,
        background: false,
      },
    ]);
  });

  it("marks background sessions from the CLI kind or state", async () => {
    const { reader } = fakeReader({ [ID_A]: 9000, [ID_B]: 800, [ID_C]: 700 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            { cwd: "/w", sessionId: ID_A, kind: "background", status: "idle" },
            // Not running: its process ID is not kept.
            { cwd: "/w", sessionId: ID_B, state: "stopped", pid: 42 },
            { cwd: "/w", sessionId: ID_C, kind: "interactive", status: "idle" },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    const flags = Object.fromEntries(
      snapshot.sessions.map((session) => [
        session.sessionId,
        session.background,
      ])
    );
    expect(flags).toStrictEqual({ [ID_A]: true, [ID_B]: true, [ID_C]: false });
    expect(snapshot.sessions.some((session) => "pid" in session)).toBe(false);
  });

  it("marks only working or blocked jobs as running, not a finished live one", async () => {
    const { reader } = fakeReader({ [ID_A]: 9000, [ID_B]: 800, [ID_C]: 700 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({
          ok: true,
          entries: [
            {
              cwd: "/w",
              sessionId: ID_A,
              kind: "background",
              state: "working",
            },
            {
              cwd: "/w",
              sessionId: ID_B,
              kind: "background",
              state: "blocked",
            },
            {
              cwd: "/w",
              sessionId: ID_C,
              kind: "background",
              state: "done",
              status: "idle",
            },
          ],
        }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      []
    );
    const running = Object.fromEntries(
      snapshot.sessions.map((session) => [
        session.sessionId,
        [session.live, session.jobRunning],
      ])
    );
    expect(running).toStrictEqual({
      [ID_A]: [true, true],
      [ID_B]: [true, true],
      [ID_C]: [true, undefined],
    });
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

  it("keeps a remembered background session marked when the CLI fails", async () => {
    const { reader } = fakeReader({ [ID_B]: 800 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({ ok: false, error: "CLI missing" }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      [{ ...remembered, background: true }]
    );
    expect(snapshot.sessions[0]?.background).toBe(true);
  });

  it("drops a remembered session whose transcript is gone", async () => {
    const { reader } = fakeReader({});
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({ ok: true, entries: [] }),
        transcripts: reader,
        history: { enabled: false, sinceMs: 0 },
      },
      [remembered]
    );
    expect(snapshot.sessions).toStrictEqual([]);
  });

  it("prefers the live entry over a remembered one", async () => {
    const { reader } = fakeReader({ [ID_B]: 1 });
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
    // The user-chosen name is kept; its transcript is still read for the
    // preview and context size.
    expect(meta).toHaveBeenCalledTimes(3);
    expect(snapshot.sessions.some((s) => "rememberTitle" in s)).toBe(false);
  });

  it("prefers a custom transcript title and keeps the name without one", async () => {
    const custom = fakeReader({ [ID_A]: 1 }, [], {
      customTitle: "Mine",
      generatedTitle: "Generated",
      firstPrompt: "Prompt",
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

  it("shows the first prompt until a title exists, but remembers the name", async () => {
    const entries = [{ cwd: "/work/app", sessionId: ID_A, name: "app-ea" }];
    const options = { history: { enabled: true, sinceMs: 0 } };
    const early = fakeReader({ [ID_A]: 1 }, [], {
      firstPrompt: "Fix the login bug",
    });
    const before = await collectClaudeSessions(
      {
        ...options,
        runCli: cli({ ok: true, entries }),
        transcripts: early.reader,
      },
      []
    );
    expect(before.sessions[0]).toMatchObject({
      title: "Fix the login bug",
      rememberTitle: "app-ea",
    });
    const later = fakeReader({ [ID_A]: 2 }, [], {
      generatedTitle: "Login bug fix",
      firstPrompt: "Fix the login bug",
    });
    const after = await collectClaudeSessions(
      {
        ...options,
        runCli: cli({ ok: true, entries }),
        transcripts: later.reader,
      },
      []
    );
    expect(after.sessions[0]?.title).toBe("Login bug fix");
    expect(after.sessions[0]?.rememberTitle).toBeUndefined();
  });

  it("upgrades a remembered placeholder but keeps a remembered name", async () => {
    const { reader } = fakeReader({ [ID_A]: 1, [ID_B]: 1 });
    const snapshot = await collectClaudeSessions(
      {
        runCli: cli({ ok: true, entries: [] }),
        transcripts: reader,
        history: { enabled: true, sinceMs: 0 },
      },
      [
        {
          ...remembered,
          key: `claude-code:${ID_A}`,
          sessionId: ID_A,
          title: "app-ea",
        },
        { ...remembered, title: "Billing fix" },
      ]
    );
    expect(snapshot.sessions.map((s) => s.title)).toStrictEqual([
      "From history",
      "Billing fix",
    ]);
  });

  it("adds history sessions as unknown when enabled", async () => {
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
      },
    ]);
  });

  it("titles history sessions by first prompt, then by ID", async () => {
    const history = [{ sessionId: ID_C, path: "/t/c.jsonl", mtimeMs: 5 }];
    const options = {
      runCli: cli({ ok: true, entries: [] }),
      history: { enabled: true, sinceMs: 0 },
    };
    const prompt = fakeReader({}, history, { firstPrompt: "Add dark mode" });
    const withPrompt = await collectClaudeSessions(
      { ...options, transcripts: prompt.reader },
      []
    );
    expect(withPrompt.sessions[0]?.title).toBe("Add dark mode");
    const empty = fakeReader({}, history, {});
    const withNothing = await collectClaudeSessions(
      { ...options, transcripts: empty.reader },
      []
    );
    expect(withNothing.sessions[0]?.title).toBe("Session 33333333");
  });
});
