import type {
  PendingApproval,
  PromptQuestion,
  SessionStatus,
} from "~/core/types";

// Answers to a question prompt are option indexes, never text: one list of
// picked indexes per question. Plain TS, shared by the webview, the extension
// host and the hook script, which each check them.

/** `AskUserQuestion` asks 1–4 questions of 2–4 options each. */
const MAX_QUESTIONS = 4;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;

/** The status a session reports while a prompt of this kind waits. */
const waitStatusOf = (kind: PendingApproval["kind"]): SessionStatus =>
  kind === "question" ? "question" : "permission";

const isIndex = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < MAX_OPTIONS;

/** Untrusted input as option picks, or `undefined` for any other shape. */
const parseChoices = (value: unknown): number[][] | undefined => {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_QUESTIONS
  ) {
    return undefined;
  }
  const choices: number[][] = [];
  for (const picks of value as unknown[]) {
    if (
      !Array.isArray(picks) ||
      picks.length > MAX_OPTIONS ||
      !picks.every(isIndex)
    ) {
      return undefined;
    }
    choices.push([...picks]);
  }
  return choices;
};

/**
 * Whether the picks answer every question: one option each, or at least one
 * for a multi-select, all of them offered and none twice.
 */
const fitsQuestions = (questions: PromptQuestion[], choices: number[][]) =>
  questions.length > 0 &&
  choices.length === questions.length &&
  questions.every(({ options, multiSelect }, index) => {
    const picks = choices[index] ?? [];
    return (
      (multiSelect ? picks.length > 0 : picks.length === 1) &&
      new Set(picks).size === picks.length &&
      picks.every((pick) => isIndex(pick) && pick < options.length)
    );
  });

/** A single question with one pick: a click on an option answers it. */
const isOneClick = (questions: PromptQuestion[]) =>
  questions.length === 1 && questions[0]?.multiSelect === false;

/** The picks after a click on `option` of `question`: a multi-select toggles
 * it, any other question moves its one pick there. */
const togglePick = (
  questions: PromptQuestion[],
  choices: number[][],
  question: number,
  option: number
): number[][] =>
  questions.map(({ multiSelect }, index) => {
    const picks = choices[index] ?? [];
    if (index !== question) {
      return picks;
    }
    if (!multiSelect) {
      return [option];
    }
    return picks.includes(option)
      ? picks.filter((pick) => pick !== option)
      : [...picks, option].toSorted((a, b) => a - b);
  });

export {
  fitsQuestions,
  isOneClick,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
  parseChoices,
  togglePick,
  waitStatusOf,
};
