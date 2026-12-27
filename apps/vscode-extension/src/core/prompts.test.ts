import { describe, expect, it } from "vitest";

import { fitsQuestions, isOneClick, togglePick } from "~/core/prompts";
import type { PromptQuestion } from "~/core/types";

const ask = (question: string, multiSelect: boolean): PromptQuestion => ({
  question,
  multiSelect,
  options: [{ label: "A" }, { label: "B" }, { label: "C" }],
});

describe("question picks", () => {
  it("answers with one click only for a single one-pick question", () => {
    expect(isOneClick([ask("One?", false)])).toBe(true);
    expect(isOneClick([ask("One?", true)])).toBe(false);
    expect(isOneClick([ask("One?", false), ask("Two?", false)])).toBe(false);
  });

  it("moves a single pick, toggles a multi-select, and leaves the rest", () => {
    const questions = [ask("One?", false), ask("Many?", true)];
    let choices = togglePick(questions, [], 0, 2);
    expect(choices).toEqual([[2], []]);
    expect(fitsQuestions(questions, choices)).toBe(false);
    choices = togglePick(questions, choices, 0, 1);
    choices = togglePick(questions, choices, 1, 2);
    choices = togglePick(questions, choices, 1, 0);
    expect(choices).toEqual([[1], [0, 2]]);
    expect(fitsQuestions(questions, choices)).toBe(true);
    expect(togglePick(questions, choices, 1, 2)).toEqual([[1], [0]]);
  });
});
