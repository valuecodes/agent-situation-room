import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  parseReply,
  parseRequest,
  replyLine,
  requestFromHookInput,
  summarizeRequest,
} from "~/adapters/claude-code/approval-protocol";
import { hookOutput } from "~/adapters/claude-code/hook-decision";

const KEY = randomBytes(32);
const TOOL = "AskUserQuestion";

const color = {
  question: "Which color?",
  header: "Color",
  multiSelect: false,
  options: [
    { label: "Red", description: "Warm" },
    { label: "Blue", description: "Cold" },
  ],
};
const fruits = {
  question: "Which fruits?",
  header: "Fruit",
  multiSelect: true,
  options: [{ label: "Apple" }, { label: "Pear" }, { label: "Plum" }],
};
const input = { questions: [color, fruits] };

/** What the hook would send the windows for these questions. */
const forwarded = (questions: unknown) =>
  requestFromHookInput(
    {
      session_id: "s1",
      hook_event_name: "PermissionRequest",
      tool_name: TOOL,
      tool_input: { questions },
    },
    "r1"
  );

const withOptions = (options: unknown) => [{ ...color, options }];

describe("question prompts", () => {
  it("forwards a question whole", () => {
    expect(parseRequest(forwarded([color, fruits]))?.toolInput).toEqual(input);
  });

  it.each([
    ["no questions", undefined],
    ["an empty list", []],
    ["two alike", [color, color]],
    ["one without options", [color, { question: "No options?" }]],
    [
      "more than four",
      [1, 2, 3, 4, 5].map((n) => ({ ...color, question: `Q${n}` })),
    ],
    ["a single option", withOptions([{ label: "Only" }])],
    ["options alike", withOptions([{ label: "Same" }, { label: "Same" }])],
    ["a blank label", withOptions([{ label: "A" }, { label: " " }])],
    ["a preview", withOptions([{ label: "A" }, { label: "B", preview: "x" }])],
    [
      "a multi-select label with the answer separator",
      [{ ...fruits, options: [{ label: "Apple" }, { label: "Pear, Plum" }] }],
    ],
    [
      "too much text",
      withOptions([
        { label: "A" },
        { label: "B", description: "x".repeat(4000) },
      ]),
    ],
  ])("leaves %s to the chat", (_name, questions) => {
    expect(forwarded(questions)).toBeUndefined();
    // The window checks what it receives, too.
    expect(
      parseRequest({
        type: "request",
        id: "r1",
        sessionId: "s1",
        toolName: TOOL,
        toolInput: { questions },
      })
    ).toBeUndefined();
  });

  it("answers with the hook's own input and the picked labels", () => {
    expect(hookOutput({ choices: [[1], [2, 0]] }, TOOL, input)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "allow",
          updatedInput: {
            ...input,
            answers: { "Which color?": "Blue", "Which fruits?": "Apple, Plum" },
          },
        },
      },
    });
  });

  it("gives no decision for picks that do not fit the questions", () => {
    for (const choices of [
      [],
      [[0]],
      [[], [0]],
      [[0], []],
      [[0, 1], [0]],
      [[2], [0]],
      [[-1], [0]],
      [[0], [0, 0]],
      [[0], [0], [0]],
    ]) {
      expect(hookOutput({ choices }, TOOL, input)).toBeUndefined();
    }
  });

  it("never mixes up answers and permission decisions", () => {
    for (const decision of ["allow", "deny", "handoff"] as const) {
      expect(hookOutput(decision, TOOL, input)).toBeUndefined();
    }
    for (const tool of ["Bash", "ExitPlanMode"]) {
      expect(hookOutput({ choices: [[0], [0]] }, tool, input)).toBeUndefined();
    }
  });

  it("accepts a signed answer, but not with other picks", () => {
    const signed = JSON.parse(
      replyLine(KEY, "r1", { choices: [[1], [0, 2]] })
    ) as Record<string, unknown>;
    expect(parseReply(signed, "r1", KEY)).toEqual({ choices: [[1], [0, 2]] });
    expect(parseReply(signed, "r2", KEY)).toBeUndefined();
    for (const change of [
      { choices: [[0], [0, 2]] },
      { choices: [["1"], [0, 2]] },
      { choices: undefined },
      { decision: "allow" },
    ]) {
      expect(parseReply({ ...signed, ...change }, "r1", KEY)).toBeUndefined();
    }
  });

  it("gives the row every question and option", () => {
    expect(summarizeRequest(TOOL, input)).toEqual({
      line: "Question: Which color?",
      detail: "",
      complete: true,
      kind: "question",
      questions: input.questions,
    });
  });
});
