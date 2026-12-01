import { describe, expect, it } from "vitest";

import {
  attachArgs,
  backgroundArgs,
  isSafePrompt,
  parseAgentsJson,
  parseBackgrounded,
  parseBackgroundOutput,
  planRunArgs,
  runAgentsCli,
  runBackground,
  runPlanInBackground,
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
  it("resumes the same session ID in the background, with an optional prompt", () => {
    expect(backgroundArgs(ID)).toStrictEqual(["--resume", ID, "--bg"]);
    expect(backgroundArgs(ID, "  ")).toStrictEqual(["--resume", ID, "--bg"]);
    expect(backgroundArgs(ID, " run the tests ")).toStrictEqual([
      "--resume",
      ID,
      "--bg",
      "run the tests",
    ]);
  });

  it("never passes a prompt that would be read as an option", () => {
    expect(isSafePrompt("--dangerously-skip-permissions")).toBe(false);
    expect(isSafePrompt("  -p")).toBe(false);
    expect(isSafePrompt("fix the -p flag")).toBe(true);
    expect(backgroundArgs(ID, "--model x")).toStrictEqual([
      "--resume",
      ID,
      "--bg",
    ]);
  });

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

  it("reports a missing CLI for a plan run without claiming a timeout", async () => {
    const result = await runPlanInBackground(
      "/nonexistent/claude-binary",
      process.cwd(),
      planRunArgs("n", "/p.md")
    );
    expect(result).toMatchObject({ ok: false, timedOut: false });
  });

  it("attaches by the short id", () => {
    expect(attachArgs(ID)).toStrictEqual(["attach", "d048917d"]);
  });

  it("detects when the CLI started a copy instead of moving", () => {
    expect(
      parseBackgroundOutput("backgrounded · d048917d (idle — send a prompt)")
    ).toStrictEqual({ ok: true });
    expect(
      parseBackgroundOutput(
        "note: session d048917d is open in another Claude Code process, so this started a copy as 8AA9361B. The original conversation is unchanged."
      )
    ).toStrictEqual({ ok: true, copyId: "8aa9361b" });
  });

  it("reports a missing CLI with a settings hint", async () => {
    const result = await runBackground(
      "/nonexistent/claude-binary",
      ID,
      process.cwd()
    );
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
