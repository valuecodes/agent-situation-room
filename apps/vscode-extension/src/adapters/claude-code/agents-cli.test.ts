import { describe, expect, it } from "vitest";

import {
  attachArgs,
  isSessionId,
  messageArgs,
  modeArgs,
  parseAgentsJson,
  parseBackgrounded,
  parseMessageOutcome,
  planRunArgs,
  resumeArgs,
  runAgentsCli,
  runMessage,
  runPlanInBackground,
  runStop,
  startsWithArgs,
  stopArgs,
} from "~/adapters/claude-code/agents-cli";

const ID = "d048917d-78eb-4912-b5d0-1e8edd279a06";

describe("parseAgentsJson", () => {
  it("keeps the known fields of a valid entry", () => {
    const result = parseAgentsJson(
      JSON.stringify([
        {
          pid: 42,
          cwd: "/work/app",
          kind: "interactive",
          startedAt: 1000,
          sessionId: ID.toUpperCase(),
          name: "app-ea",
          status: "waiting",
          waitingFor: "permission prompt",
          extra: "dropped",
        },
      ])
    );
    expect(result).toStrictEqual({
      ok: true,
      entries: [
        {
          pid: 42,
          cwd: "/work/app",
          kind: "interactive",
          startedAt: 1000,
          sessionId: ID,
          name: "app-ea",
          status: "waiting",
          waitingFor: "permission prompt",
          state: undefined,
        },
      ],
    });
  });

  it("drops a session ID that is not a UUID", () => {
    const result = parseAgentsJson(
      JSON.stringify([{ cwd: "/w", sessionId: "../../etc/passwd" }])
    );
    expect(result.ok && result.entries[0]?.sessionId).toBeUndefined();
  });

  it("drops entries without a usable cwd", () => {
    const result = parseAgentsJson(
      JSON.stringify([
        { sessionId: ID },
        { cwd: "" },
        { cwd: "x".repeat(5000) },
        null,
        7,
      ])
    );
    expect(result).toStrictEqual({ ok: true, entries: [] });
  });

  it("caps string lengths and ignores wrongly typed fields", () => {
    const result = parseAgentsJson(
      JSON.stringify([
        { cwd: "/w", name: "n".repeat(500), pid: "42", status: 3 },
      ])
    );
    expect(result.ok && result.entries[0]?.name).toHaveLength(200);
    expect(result.ok && result.entries[0]?.pid).toBeUndefined();
    expect(result.ok && result.entries[0]?.status).toBeUndefined();
  });

  it("caps the number of entries", () => {
    const many = Array.from({ length: 600 }, () => ({ cwd: "/w" }));
    const result = parseAgentsJson(JSON.stringify(many));
    expect(result.ok && result.entries).toHaveLength(500);
  });

  it("reports invalid JSON and unexpected shapes without echoing output", () => {
    const invalid = parseAgentsJson("not json secret-token");
    expect(invalid.ok).toBe(false);
    expect(JSON.stringify(invalid)).not.toContain("secret-token");
    expect(parseAgentsJson('{"cwd":"/w"}').ok).toBe(false);
  });
});

describe("background helpers", () => {
  it("ships a plan in a fresh background session, prompt last", () => {
    expect(
      planRunArgs("Ship: x", "/c/plans/soft-rabbit.md", "auto")
    ).toStrictEqual([
      "--bg",
      "--name",
      "Ship: x",
      "--permission-mode",
      "auto",
      "/ship-feature /c/plans/soft-rabbit.md",
    ]);
    expect(planRunArgs("n", "/p.md", "auto")).not.toContain("--worktree");
  });

  it("runs the job in the configured mode", () => {
    expect(planRunArgs("n", "/p.md", "bypassPermissions")).toStrictEqual([
      "--bg",
      "--name",
      "n",
      "--permission-mode",
      "bypassPermissions",
      "/ship-feature /p.md",
    ]);
  });

  it("reads the short id of a started job", () => {
    expect(parseBackgrounded("backgrounded · 813a0e33 · asr-cmdtest")).toBe(
      "813a0e33"
    );
    expect(parseBackgrounded("Starting background service…")).toBeUndefined();
  });

  it("reports a missing CLI for a plan run with a settings hint, not a timeout", async () => {
    const result = await runPlanInBackground(
      "/nonexistent/claude-binary",
      process.cwd(),
      planRunArgs("n", "/p.md", "auto")
    );
    expect(result).toMatchObject({ ok: false, timedOut: false });
    expect(!result.ok && result.error).toContain(
      "agentSituationRoom.claudePath"
    );
  });

  it("attaches by the short id", () => {
    expect(attachArgs(ID)).toStrictEqual(["attach", "d048917d"]);
  });

  it("stops by the short id", () => {
    expect(stopArgs(ID)).toStrictEqual(["stop", "d048917d"]);
  });

  it("resumes by the full id", () => {
    expect(resumeArgs(ID)).toStrictEqual(["--resume", ID]);
  });
});

describe("isSessionId", () => {
  it("accepts a session ID in either case", () => {
    expect(isSessionId(ID)).toBe(true);
    expect(isSessionId(ID.toUpperCase())).toBe(true);
  });

  it.each([
    ["a short id", "d048917d"],
    ["a flag", "--dangerously-skip-permissions"],
    ["a leading dash", `-${ID.slice(1)}`],
    ["spaces", ` ${ID}`],
    ["an empty string", ""],
  ])("rejects %s", (_name, value) => {
    expect(isSessionId(value)).toBe(false);
  });
});

describe("messages to a background session", () => {
  it("resumes by the full session ID, the message last after --", () => {
    expect(messageArgs(ID, "-x hi")).toStrictEqual([
      "--bg",
      "--resume",
      ID,
      "--",
      "-x hi",
    ]);
  });

  it("reads a woken session", () => {
    expect(
      parseMessageOutcome(
        "note: woke session d048917d with its saved options (--name, --permission-mode, --model).\nbackgrounded · d048917d · asr-mode-test\n",
        "d048917d"
      )
    ).toStrictEqual({ kind: "woke" });
    expect(
      parseMessageOutcome("backgrounded · d048917d · x", "d048917d")
    ).toStrictEqual({ kind: "woke" });
  });

  it("reads a copy started because the session still ran", () => {
    expect(
      parseMessageOutcome(
        "note: session d048917d is already running in the background, so this started a copy as 09d02051. `claude attach d048917d` opens the original.\nbackgrounded · 09d02051\n",
        "d048917d"
      )
    ).toStrictEqual({ kind: "copy", id: "09d02051" });
  });

  it("reads a copy started from a short id", () => {
    expect(
      parseMessageOutcome(
        "note: started a copy of that conversation as 8028157e. To continue a session under its own id, pass its full session id.\nbackgrounded · 8028157e\n",
        "d048917d"
      )
    ).toStrictEqual({ kind: "copy", id: "8028157e" });
  });

  it("takes another session's id as a copy, never as this one", () => {
    expect(
      parseMessageOutcome("backgrounded · 09d02051", "d048917d")
    ).toStrictEqual({ kind: "copy", id: "09d02051" });
    expect(
      parseMessageOutcome(
        "note: woke session 09d02051 with its saved options (--name).",
        "d048917d"
      )
    ).toStrictEqual({ kind: "unknown" });
    expect(parseMessageOutcome("", "d048917d")).toStrictEqual({
      kind: "unknown",
    });
  });

  it("reads a copy without an id", () => {
    expect(
      parseMessageOutcome("note: started a copy.", "d048917d")
    ).toStrictEqual({ kind: "copy" });
  });

  it("trusts the woke note over a job name that mentions a copy", () => {
    expect(
      parseMessageOutcome(
        "note: woke session d048917d with its saved options (--name).\nbackgrounded · d048917d · started a copy as 12345678\n",
        "d048917d"
      )
    ).toStrictEqual({ kind: "woke" });
  });

  it("reports a missing CLI with a settings hint", async () => {
    const result = await runMessage(
      "/nonexistent/claude-binary",
      undefined,
      ID,
      messageArgs(ID, "hi")
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(
      "agentSituationRoom.claudePath"
    );
  });
});

describe("runStop", () => {
  it("reports a missing CLI with a settings hint", async () => {
    const result = await runStop("/nonexistent/claude-binary", stopArgs(ID));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(
      "agentSituationRoom.claudePath"
    );
  });
});

describe("runAgentsCli", () => {
  it("reports a missing CLI with a settings hint", async () => {
    const result = await runAgentsCli("/nonexistent/claude-binary");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain(
      "agentSituationRoom.claudePath"
    );
  });
});

describe("modeArgs", () => {
  it("passes a picked mode and nothing without one", () => {
    expect(modeArgs("plan")).toStrictEqual(["--permission-mode", "plan"]);
    expect(modeArgs(undefined)).toStrictEqual([]);
  });

  it("goes after the resume arguments, which find the chat's terminal", () => {
    expect([...resumeArgs("s"), ...modeArgs("auto")]).toStrictEqual([
      "--resume",
      "s",
      "--permission-mode",
      "auto",
    ]);
  });
});

describe("startsWithArgs", () => {
  it("finds a resumed chat's terminal whatever mode it started in", () => {
    const tab = [...resumeArgs("s"), ...modeArgs("plan")];
    expect(startsWithArgs(tab, resumeArgs("s"))).toBe(true);
    expect(startsWithArgs(resumeArgs("s"), resumeArgs("s"))).toBe(true);
  });

  it("never matches another chat, a shorter list or no arguments", () => {
    expect(startsWithArgs(resumeArgs("t"), resumeArgs("s"))).toBe(false);
    expect(startsWithArgs(["--resume"], resumeArgs("s"))).toBe(false);
    expect(startsWithArgs(undefined, resumeArgs("s"))).toBe(false);
    expect(startsWithArgs("--resume s", resumeArgs("s"))).toBe(false);
    // An empty prefix would match every terminal.
    expect(startsWithArgs(modeArgs("plan"), [])).toBe(false);
  });
});
