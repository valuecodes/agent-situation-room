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

  it("adds nothing a transcript does not offer", () => {
    expect(transcriptDetails({}, "permission")).toStrictEqual({});
  });
});
