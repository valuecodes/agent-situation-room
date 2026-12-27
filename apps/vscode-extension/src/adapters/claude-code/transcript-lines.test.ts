import { describe, expect, it } from "vitest";

import {
  extractMeta,
  foldLines,
} from "~/adapters/claude-code/transcript-lines";

const lines = (...records: object[]) =>
  records.map((record) => JSON.stringify(record));

const user = (content: unknown, extra: object = {}) => ({
  type: "user",
  message: { role: "user", content },
  ...extra,
});

const assistant = (content: unknown[], usage?: object, extra: object = {}) => ({
  type: "assistant",
  message: {
    id: "msg_1",
    model: "claude-opus-5-5",
    role: "assistant",
    content,
    ...(usage === undefined ? {} : { usage }),
  },
  ...extra,
});

const text = (value: string) => ({ type: "text", text: value });

const tool = (name: string, input: object) => ({
  type: "tool_use",
  name,
  input,
});

const plan = (type: string, planFilePath: unknown) => ({
  type: "attachment",
  attachment: { type, planFilePath },
});

const mode = (permissionMode: unknown) => ({
  type: "permission-mode",
  permissionMode,
  sessionId: "s",
});

describe("extractMeta", () => {
  it("takes the plan file of the last plan-mode attachment", () => {
    expect(
      extractMeta(
        lines(
          plan("plan_mode", "/c/plans/first-plan.md"),
          plan("plan_mode_exit", "/c/plans/second-plan.md"),
          // Not plan-mode attachments, or not a string: ignored.
          plan("other", "/c/plans/other.md"),
          plan("plan_mode", 42),
          { type: "assistant", planFilePath: "/c/plans/tool.md" }
        )
      ).planFile
    ).toBe("/c/plans/second-plan.md");
    expect(
      extractMeta(
        lines(
          plan("plan_mode_exit", "/c/plans/old-plan.md"),
          plan("plan_mode", "/c/plans/new-plan.md")
        )
      ).planFile
    ).toBe("/c/plans/new-plan.md");
    expect(extractMeta(lines({ type: "user" })).planFile).toBeUndefined();
  });

  it("takes the last known permission mode", () => {
    expect(
      extractMeta(
        lines(
          mode("default"),
          user("hi"),
          mode("plan"),
          // Unknown or not a string: ignored, the last known one stays.
          mode("someFutureMode"),
          mode(7),
          { type: "user", permissionMode: "auto" }
        )
      ).permissionMode
    ).toBe("plan");
    expect(
      foldLines({ permissionMode: "plan" }, lines(mode("acceptEdits")))
        .permissionMode
    ).toBe("acceptEdits");
    expect(extractMeta(lines(user("hi"))).permissionMode).toBeUndefined();
  });

  it("separates a custom title from the generated one", () => {
    expect(
      extractMeta(
        lines(
          { type: "user", cwd: "/work/app" },
          { type: "summary", summary: "Summary" },
          { type: "ai-title", aiTitle: "Old AI title" },
          { type: "ai-title", aiTitle: "AI title" },
          { type: "custom-title", customTitle: "Mine" }
        )
      )
    ).toStrictEqual({
      customTitle: "Mine",
      generatedTitle: "AI title",
      firstPrompt: undefined,
      cwd: "/work/app",
    });
  });

  it("falls back to a summary as the generated title", () => {
    expect(extractMeta(lines({ type: "summary", summary: "S" }))).toStrictEqual(
      {
        customTitle: undefined,
        generatedTitle: "S",
        firstPrompt: undefined,
        cwd: undefined,
      }
    );
  });

  it("keeps an AI title over a later summary", () => {
    expect(
      extractMeta(
        lines(
          { type: "ai-title", aiTitle: "AI" },
          { type: "summary", summary: "S" }
        )
      ).generatedTitle
    ).toBe("AI");
  });

  it("takes the first typed prompt, cleaned and shortened", () => {
    const meta = extractMeta(
      lines(
        user("hidden", { isMeta: true }),
        user("<command-name>/init</command-name>"),
        user([{ type: "tool_result", content: "out" }]),
        user("[Request interrupted by user]"),
        user("side", { isSidechain: true }),
        user([
          { type: "image" },
          {
            type: "text",
            text: 'we have\n<pasted_content id="x">\nsecret\n</pasted_content id="x">\n  these:  can we   speed it up?',
          },
        ]),
        user("Later prompt")
      )
    );
    expect(meta.firstPrompt).toBe("we have these: can we speed it up?");
    const long = extractMeta(lines(user("y".repeat(300))));
    expect(long.firstPrompt).toHaveLength(80);
    expect(long.firstPrompt?.endsWith("…")).toBe(true);
  });

  describe("replies", () => {
    const usage = {
      input_tokens: 2,
      cache_read_input_tokens: 83_152,
      cache_creation_input_tokens: 11_724,
      output_tokens: 973,
    };

    it("takes the last reply line, shortened to one line", () => {
      const meta = extractMeta(
        lines(
          assistant([text("First")]),
          assistant([{ type: "thinking" }, text("Done:\n  all   tests pass")])
        )
      );
      expect(meta.lastText).toBe("Done: all tests pass");
      expect(meta.pending).toBeUndefined();
      const long = extractMeta(lines(assistant([text("z".repeat(500))])));
      expect(long.lastText).toHaveLength(160);
      expect(long.lastText?.endsWith("…")).toBe(true);
    });

    it("describes the pending tool call or question", () => {
      expect(
        extractMeta(
          lines(
            assistant([text("Running the tests")]),
            assistant([tool("Bash", { command: "pnpm\n test", timeout: 1 })])
          )
        )
      ).toMatchObject({
        lastText: "Running the tests",
        pending: "Bash: pnpm test",
      });
      expect(
        extractMeta(
          lines(
            assistant([
              tool("AskUserQuestion", {
                questions: [{ question: "Which layout?", header: "Layout" }],
              }),
            ])
          )
        ).pending
      ).toBe("Which layout?");
      expect(
        extractMeta(lines(assistant([tool("Edit", { file_path: "/a/b.ts" })])))
          .pending
      ).toBe("Edit: /a/b.ts");
      expect(
        extractMeta(lines(assistant([tool("TodoWrite", { todos: [] })])))
          .pending
      ).toBe("TodoWrite");
    });

    it("settles a pending call on any later main-thread user line or reply", () => {
      const call = assistant([tool("Bash", { command: "ls" })]);
      // Its result.
      expect(
        extractMeta(
          lines(call, user([{ type: "tool_result", content: "out" }]))
        ).pending
      ).toBeUndefined();
      // A reply after it.
      expect(
        extractMeta(lines(call, assistant([text("Listed")]))).pending
      ).toBeUndefined();
      // A subagent's lines do not settle the main thread's call.
      expect(
        extractMeta(lines(call, user("sub", { isSidechain: true }))).pending
      ).toBe("Bash: ls");
    });

    it("keeps every question of a pending AskUserQuestion, capped", () => {
      const questions = extractMeta(
        lines(
          assistant([
            tool("AskUserQuestion", {
              questions: [
                {
                  question: "Which layout?",
                  header: "Layout",
                  multiSelect: false,
                  options: [
                    { label: "Grid", description: "ignored" },
                    { label: "List" },
                  ],
                },
                {
                  question: "Which   extras?",
                  multiSelect: true,
                  options: ["A", "B", "C", "D", "E", "F", { nolabel: 1 }],
                },
                { header: "No text" },
                { question: "Q3" },
                { question: "Q4" },
                { question: "Q5" },
              ],
            }),
          ])
        )
      ).questions;
      expect(questions).toStrictEqual([
        {
          header: "Layout",
          question: "Which layout?",
          multiSelect: false,
          options: ["Grid", "List"],
          moreOptions: 0,
        },
        {
          question: "Which extras?",
          multiSelect: true,
          options: ["A", "B", "C", "D"],
          moreOptions: 2,
        },
        // The cap counts the question without text; Q5 is past it.
        { question: "Q3", multiSelect: false, options: [], moreOptions: 0 },
      ]);
    });

    it("has no questions for other tools or a question with no text", () => {
      expect(
        extractMeta(lines(assistant([tool("Bash", { command: "ls" })])))
          .questions
      ).toBeUndefined();
      expect(
        extractMeta(
          lines(
            assistant([
              tool("AskUserQuestion", { questions: [{ header: "H" }] }),
            ])
          )
        ).questions
      ).toBeUndefined();
    });

    it("settles pending questions like any pending call", () => {
      const ask = assistant([
        tool("AskUserQuestion", { questions: [{ question: "Which?" }] }),
      ]);
      expect(extractMeta(lines(ask)).questions).toHaveLength(1);
      expect(
        extractMeta(
          lines(ask, user([{ type: "tool_result", content: "answered" }]))
        ).questions
      ).toBeUndefined();
      expect(
        extractMeta(lines(ask, assistant([text("Thanks")]))).questions
      ).toBeUndefined();
      expect(
        extractMeta(lines(ask, assistant([tool("Bash", { command: "ls" })])))
          .questions
      ).toBeUndefined();
    });

    it("settles a pending call across incremental reads", () => {
      const first = foldLines(
        {},
        lines(assistant([tool("Bash", { command: "ls" })]))
      );
      expect(first.pending).toBe("Bash: ls");
      const next = foldLines(
        first,
        lines(user([{ type: "tool_result", content: "out" }]))
      );
      expect(next.pending).toBeUndefined();
    });

    it("takes the context size from the last reply's usage", () => {
      const meta = extractMeta(
        lines(
          assistant([text("a")], { ...usage, input_tokens: 999_999 }),
          // One line per content block, each with the message's usage.
          assistant([{ type: "thinking" }], usage),
          assistant([tool("Bash", { command: "ls" })], usage)
        )
      );
      expect(meta.context).toStrictEqual({
        tokens: 94_878,
        model: "claude-opus-5-5",
      });
    });

    it("skips subagent and stand-in replies", () => {
      const meta = extractMeta(
        lines(
          assistant([text("Main")], usage),
          assistant([text("Sub")], { input_tokens: 5 }, { isSidechain: true }),
          {
            type: "assistant",
            message: {
              model: "<synthetic>",
              content: [text("API Error")],
              usage: { input_tokens: 0 },
            },
          }
        )
      );
      expect(meta.lastText).toBe("Main");
      expect(meta.context?.tokens).toBe(94_878);
    });
  });

  it("ignores corrupt lines and non-object records", () => {
    expect(
      extractMeta([
        "{not json",
        "[1,2]",
        '"text"',
        '{"type":"ai-title","aiTitle":"Ok"}',
      ])
    ).toStrictEqual({
      customTitle: undefined,
      generatedTitle: "Ok",
      firstPrompt: undefined,
      cwd: undefined,
    });
  });
});
