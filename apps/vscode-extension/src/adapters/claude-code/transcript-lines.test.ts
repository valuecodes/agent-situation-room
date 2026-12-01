import { describe, expect, it } from "vitest";

import { extractMeta } from "~/adapters/claude-code/transcript-lines";

const lines = (...records: object[]) =>
  records.map((record) => JSON.stringify(record));

const user = (content: unknown, extra: object = {}) => ({
  type: "user",
  message: { role: "user", content },
  ...extra,
});

const plan = (type: string, planFilePath: unknown) => ({
  type: "attachment",
  attachment: { type, planFilePath },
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
