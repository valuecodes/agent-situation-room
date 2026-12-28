import { describe, expect, it } from "vitest";

import { transcriptDetails } from "~/adapters/claude-code/claude-code-sessions";

const meta = {
  lastText: "Tests pass",
  pending: "Bash: pnpm test",
  context: { tokens: 96_000, model: "claude-opus-5-5" },
};

describe("transcriptDetails", () => {
  it("previews the pending call while blocked on you", () => {
    expect(transcriptDetails(meta, "permission")).toStrictEqual({
      preview: "Bash: pnpm test",
      context: meta.context,
    });
    expect(transcriptDetails(meta, "question").preview).toBe("Bash: pnpm test");
  });

  it("previews the last reply otherwise, or when nothing is pending", () => {
    expect(transcriptDetails(meta, "idle").preview).toBe("Tests pass");
    expect(transcriptDetails(meta, "in-progress").preview).toBe("Tests pass");
    expect(transcriptDetails({ lastText: "Asked" }, "question").preview).toBe(
      "Asked"
    );
  });

  it("passes the pending questions on only while a question waits", () => {
    const asking = {
      pending: "Which?",
      questions: [
        { question: "Which?", multiSelect: false, options: [], moreOptions: 0 },
      ],
    };
    expect(transcriptDetails(asking, "question").questions).toStrictEqual(
      asking.questions
    );
    expect(transcriptDetails(asking, "permission").questions).toBeUndefined();
    expect(transcriptDetails(asking, "idle").questions).toBeUndefined();
  });

  it("passes the plan file path on", () => {
    expect(
      transcriptDetails({ planFile: "/c/plans/a.md" }, "idle").planFile
    ).toBe("/c/plans/a.md");
  });

  it("adds nothing a transcript does not offer", () => {
    expect(transcriptDetails({}, "permission")).toStrictEqual({});
  });
});
