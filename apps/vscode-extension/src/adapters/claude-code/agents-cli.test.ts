import { describe, expect, it } from "vitest";

import {
  attachArgs,
  isSessionId,
  parseAgentsJson,
  parseBackgrounded,
  planRunArgs,
  resumeArgs,
  runAgentsCli,
  runPlanInBackground,
  runStop,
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
    expect(planRunArgs("Ship: x", "/c/plans/soft-rabbit.md")).toStrictEqual([
      "--bg",
      "--name",
      "Ship: x",
      "--permission-mode",
      "auto",
      "/ship-feature /c/plans/soft-rabbit.md",
    ]);
    expect(planRunArgs("n", "/p.md")).not.toContain("--worktree");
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
      planRunArgs("n", "/p.md")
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
