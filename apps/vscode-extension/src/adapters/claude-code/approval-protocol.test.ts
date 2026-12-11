import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  approvalsDir,
  hookOutput,
  lineReader,
  parseReply,
  parseRequest,
  replyLine,
  requestFromHookInput,
  summarizeRequest,
} from "~/adapters/claude-code/approval-protocol";

const KEY = randomBytes(32);

/** A window's reply as the hook receives it. */
const reply = (
  key: Buffer,
  id: string,
  decision: "allow" | "deny" | "handoff"
) => JSON.parse(replyLine(key, id, decision)) as unknown;

const hookInput = {
  session_id: "df622746-a39b-4510-a7be-e15c15e84979",
  transcript_path: "/home/me/.claude/projects/x/df622746.jsonl",
  cwd: "/home/me/code/app",
  permission_mode: "default",
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: { command: "touch /tmp/x", description: "Create a file" },
  permission_suggestions: [{ type: "addRules", behavior: "allow" }],
};

const planInput = {
  plan: "# Plan: Add login\n\n## Context\nUsers need to sign in.",
  planFilePath: "/home/me/.claude/plans/soft-inventing-rabbit.md",
};

describe("approval protocol", () => {
  it("keeps the approvals folder short, under the home folder", () => {
    expect(approvalsDir("/home/me")).toBe(
      "/home/me/.cache/agent-situation-room/approvals"
    );
  });

  it("turns the hook input into a request, without the suggestions", () => {
    expect(requestFromHookInput(hookInput, "r1")).toEqual({
      type: "request",
      id: "r1",
      sessionId: hookInput.session_id,
      toolName: "Bash",
      toolInput: hookInput.tool_input,
    });
  });

  it("ignores other hook events and malformed input", () => {
    expect(
      requestFromHookInput({ ...hookInput, hook_event_name: "PreToolUse" }, "r")
    ).toBeUndefined();
    expect(
      requestFromHookInput({ ...hookInput, session_id: 3 }, "r")
    ).toBeUndefined();
    expect(requestFromHookInput(null, "r")).toBeUndefined();
    expect(requestFromHookInput([], "r")).toBeUndefined();
  });

  it("validates requests from the socket", () => {
    const request = requestFromHookInput(hookInput, "r1");
    expect(parseRequest(request)).toEqual(request);
    expect(parseRequest({ ...request, id: "" })).toBeUndefined();
    expect(parseRequest({ ...request, type: "decision" })).toBeUndefined();
    expect(
      parseRequest({ ...request, toolName: "x".repeat(201) })
    ).toBeUndefined();
  });

  it("never forwards question prompts", () => {
    expect(
      requestFromHookInput({ ...hookInput, tool_name: "AskUserQuestion" }, "r")
    ).toBeUndefined();
  });

  it("forwards a plan approval only with its plan text", () => {
    expect(
      requestFromHookInput(
        { ...hookInput, tool_name: "ExitPlanMode", tool_input: planInput },
        "r"
      )?.toolInput
    ).toEqual(planInput);
    expect(
      requestFromHookInput(
        { ...hookInput, tool_name: "ExitPlanMode", tool_input: {} },
        "r"
      )
    ).toBeUndefined();
  });

  it("accepts a signed reply for its own request and a known decision", () => {
    expect(parseReply(reply(KEY, "r1", "allow"), "r1", KEY)).toBe("allow");
    expect(parseReply(reply(KEY, "r1", "deny"), "r1", KEY)).toBe("deny");
    // Another request, another key, or no key of the right size.
    expect(parseReply(reply(KEY, "r2", "allow"), "r1", KEY)).toBeUndefined();
    expect(
      parseReply(reply(randomBytes(32), "r1", "allow"), "r1", KEY)
    ).toBeUndefined();
    expect(
      parseReply(reply(KEY, "r1", "allow"), "r1", Buffer.alloc(0))
    ).toBeUndefined();
  });

  it("refuses unsigned, altered or unknown replies", () => {
    const signed = JSON.parse(replyLine(KEY, "r1", "deny")) as {
      mac: string;
    };
    expect(
      parseReply({ type: "decision", id: "r1", decision: "allow" }, "r1", KEY)
    ).toBeUndefined();
    // A deny's signature does not make an allow.
    expect(
      parseReply(
        { type: "decision", id: "r1", decision: "allow", mac: signed.mac },
        "r1",
        KEY
      )
    ).toBeUndefined();
    expect(
      parseReply(
        { type: "decision", id: "r1", decision: "always", mac: signed.mac },
        "r1",
        KEY
      )
    ).toBeUndefined();
    expect(
      parseReply(
        { type: "decision", id: "r1", decision: "deny", mac: "zz" },
        "r1",
        KEY
      )
    ).toBeUndefined();
  });

  it("prints only a behavior for a tool call, never input changes or rules", () => {
    expect(hookOutput("allow", "Bash", hookInput.tool_input)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow" },
      },
    });
    const deny = JSON.stringify(
      hookOutput("deny", "Bash", hookInput.tool_input)
    );
    expect(deny).toContain('"behavior":"deny"');
    expect(deny).not.toContain("updatedPermissions");
    expect(deny).not.toContain("updatedInput");
    expect(deny).not.toContain("interrupt");
  });

  it("approves a plan with its own input unchanged, in accept-edits mode", () => {
    expect(hookOutput("allow", "ExitPlanMode", planInput)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "allow",
          updatedInput: planInput,
          updatedPermissions: [
            { type: "setMode", mode: "acceptEdits", destination: "session" },
          ],
        },
      },
    });
  });

  it("denies a plan like any call: no input, rule or interrupt", () => {
    expect(
      hookOutput("deny", "ExitPlanMode", planInput)?.hookSpecificOutput.decision
    ).toEqual(hookOutput("deny", "Bash", {})?.hookSpecificOutput.decision);
  });

  it("hands a plan off with a fixed message and an interrupt only", () => {
    const decision = hookOutput("handoff", "ExitPlanMode", planInput)
      ?.hookSpecificOutput.decision;
    expect(decision).toEqual({
      behavior: "deny",
      message: expect.stringContaining("/ship-feature") as unknown,
      interrupt: true,
    });
    expect(JSON.stringify(decision)).not.toContain(planInput.plan);
  });

  it("gives no decision for a handoff of anything but a plan", () => {
    expect(hookOutput("handoff", "Bash", hookInput.tool_input)).toBeUndefined();
  });

  it("accepts a signed handoff, and no allow or deny from its signature", () => {
    expect(parseReply(reply(KEY, "r1", "handoff"), "r1", KEY)).toBe("handoff");
    const signed = JSON.parse(replyLine(KEY, "r1", "handoff")) as {
      mac: string;
    };
    for (const decision of ["allow", "deny"]) {
      expect(
        parseReply(
          { type: "decision", id: "r1", decision, mac: signed.mac },
          "r1",
          KEY
        )
      ).toBeUndefined();
    }
  });

  it("names the subagent that asks, capped, and keeps it over the socket", () => {
    const request = requestFromHookInput(
      { ...hookInput, agent_id: "a49e", agent_type: "general-purpose" },
      "r1"
    );
    expect(request?.agentType).toBe("general-purpose");
    expect(parseRequest(request)).toEqual(request);
    expect(
      requestFromHookInput({ ...hookInput, agent_type: "x".repeat(101) }, "r")
        ?.agentType
    ).toBeUndefined();
    expect(
      requestFromHookInput({ ...hookInput, agent_type: 7 }, "r")?.agentType
    ).toBeUndefined();
  });

  it("reads JSON lines across chunks and skips non-JSON lines", () => {
    const values: unknown[] = [];
    const read = lineReader(
      (value) => values.push(value),
      () => values.push("overflow")
    );
    read('{"a":');
    read('1}\nnot json\n{"b":2}\n');
    expect(values).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("gives up on a line over the cap", () => {
    let overflowed = false;
    const read = lineReader(
      () => undefined,
      () => {
        overflowed = true;
      }
    );
    read("x".repeat(600 * 1024));
    expect(overflowed).toBe(true);
  });
});

const tabTitle = (plan: string) =>
  summarizeRequest("ExitPlanMode", { plan }).planTabTitle;

describe("summarizeRequest", () => {
  it("takes Claude's description out of the call, to show it first", () => {
    expect(
      summarizeRequest("Bash", {
        command: "touch /tmp/x",
        description: "Create an empty\nfile",
        timeout: 5000,
      })
    ).toEqual({
      line: "Bash: touch /tmp/x",
      detail: 'touch /tmp/x\n\nOther input:\n{\n  "timeout": 5000\n}',
      complete: true,
      description: "Create an empty file",
      kind: "tool",
    });
    expect(
      summarizeRequest("Bash", { command: "ls", description: "" })
    ).toEqual({
      line: "Bash: ls",
      detail: 'ls\n\nOther input:\n{\n  "description": ""\n}',
      complete: true,
      kind: "tool",
    });
  });

  it("shows a Bash command in full", () => {
    const summary = summarizeRequest("Bash", { command: "rm -rf build\nls" });
    expect(summary).toEqual({
      line: "Bash: rm -rf build ls",
      detail: "rm -rf build\nls",
      complete: true,
      kind: "tool",
    });
  });

  it("marks a command too long to show as incomplete", () => {
    const summary = summarizeRequest("Bash", { command: "a".repeat(5000) });
    expect(summary.complete).toBe(false);
    expect(summary.line.length).toBeLessThanOrEqual(306);
  });

  it("shows the file a file tool changes and the change itself", () => {
    expect(
      summarizeRequest("Edit", {
        file_path: "/repo/src/a.ts",
        old_string: "const a = 1;",
        new_string: "",
      })
    ).toEqual({
      line: "Edit: /repo/src/a.ts",
      detail: "/repo/src/a.ts\n\nReplace:\nconst a = 1;\n\nWith:\n",
      complete: true,
      kind: "tool",
    });
    const multi = summarizeRequest("MultiEdit", {
      file_path: "/repo/a.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d" },
      ],
    });
    expect(multi.detail).toBe(
      "/repo/a.ts\n\nReplace:\na\n\nWith:\nb\n\nReplace:\nc\n\nWith:\nd"
    );
    expect(
      summarizeRequest("Write", { file_path: "/repo/b.ts", content: "x = 1" })
        .detail
    ).toBe("/repo/b.ts\n\nNew content:\nx = 1");
    expect(
      summarizeRequest("NotebookEdit", {
        notebook_path: "/repo/n.ipynb",
        new_source: "print(1)",
      }).detail
    ).toBe("/repo/n.ipynb\n\nNew cell source:\nprint(1)");
  });

  it("shows every input field that changes what the call does", () => {
    expect(
      summarizeRequest("Edit", {
        file_path: "/repo/a.ts",
        old_string: "a",
        new_string: "b",
        replace_all: true,
      }).detail
    ).toBe("/repo/a.ts\n\nReplace every occurrence of:\na\n\nWith:\nb");
    const notebook = summarizeRequest("NotebookEdit", {
      notebook_path: "/repo/n.ipynb",
      new_source: "",
      cell_id: "c3",
      edit_mode: "delete",
    }).detail;
    expect(notebook).toContain('"cell_id": "c3"');
    expect(notebook).toContain('"edit_mode": "delete"');
    const bash = summarizeRequest("Bash", {
      command: "pnpm dev",
      run_in_background: true,
    }).detail;
    expect(bash).toBe(
      'pnpm dev\n\nOther input:\n{\n  "run_in_background": true\n}'
    );
  });

  it("leaves a change too long to show to the chat", () => {
    const summary = summarizeRequest("Write", {
      file_path: "/repo/big.ts",
      content: "x".repeat(5000),
    });
    expect(summary.line).toBe("Write: /repo/big.ts");
    expect(summary.complete).toBe(false);
  });

  it("shows a URL, or the whole input for other tools", () => {
    expect(summarizeRequest("WebFetch", { url: "https://x.test" }).line).toBe(
      "WebFetch: https://x.test"
    );
    const other = summarizeRequest("mcp__db__query", { sql: "select 1" });
    expect(other.detail).toContain('"sql": "select 1"');
    expect(other.complete).toBe(true);
  });

  it("sums up a plan as its title, an excerpt and its file", () => {
    expect(summarizeRequest("ExitPlanMode", planInput)).toEqual({
      line: "Plan: Add login",
      detail: "Users need to sign in.",
      complete: true,
      description: "Add login",
      kind: "plan",
      planTabTitle: "Plan: Add login",
      planFile: planInput.planFilePath,
    });
    const listed = summarizeRequest("ExitPlanMode", {
      plan: "# T\n\n- one\n2. two\n> three\nfour",
    });
    expect(listed.detail).toBe("one two three");
    // A plan of any length can be approved: it is read with Open Plan.
    const long = summarizeRequest("ExitPlanMode", {
      plan: "y".repeat(50_000),
    });
    expect(long.complete).toBe(true);
    expect(long.detail.length).toBeLessThanOrEqual(300);
    expect(long.planFile).toBeUndefined();
  });

  it("titles Claude Code's plan tab the way that extension does", () => {
    expect(tabTitle("\n# Ship it ##\nbody")).toBe("Ship it");
    expect(tabTitle("## Only a subheading\n# Later")).toBe("Claude’s Plan");
    expect(tabTitle("Plain text first\n# Later")).toBe("Claude’s Plan");
    expect(tabTitle(`# ${"x".repeat(201)}`)).toBe("Claude’s Plan");
    expect(tabTitle("")).toBe("Claude’s Plan");
  });
});
