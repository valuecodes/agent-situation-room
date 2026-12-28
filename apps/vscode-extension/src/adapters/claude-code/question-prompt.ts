import {
  fitsQuestions,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
} from "~/core/prompts";
import type { PromptQuestion } from "~/core/types";

// An `AskUserQuestion` prompt as the dashboard can answer it. Claude Code
// takes the answer as the call's own input plus `answers`, from each
// question's text to the picked label. Plain Node: part of the hook script.

/** The prompt that asks the user one to four questions. */
const QUESTION_TOOL = "AskUserQuestion";
/** More text than a row can show: answered in the chat. */
const MAX_TEXT = 4000;
/** Joins a multi-select question's picked labels into its one answer. */
const SEPARATOR = ", ";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const isDistinct = (values: string[]) => new Set(values).size === values.length;

const optionOf = (
  value: unknown
): PromptQuestion["options"][number] | undefined => {
  // With a preview, the preview is what you choose by: only the chat shows it.
  if (!isRecord(value) || !isText(value.label) || isText(value.preview)) {
    return undefined;
  }
  return {
    label: value.label,
    ...(isText(value.description) ? { description: value.description } : {}),
  };
};

const questionOf = (value: unknown): PromptQuestion | undefined => {
  if (
    !isRecord(value) ||
    !isText(value.question) ||
    !Array.isArray(value.options)
  ) {
    return undefined;
  }
  const given = value.options as unknown[];
  const options = given.map(optionOf).filter((option) => option !== undefined);
  const multiSelect = value.multiSelect === true;
  if (
    options.length !== given.length ||
    options.length < MIN_OPTIONS ||
    options.length > MAX_OPTIONS ||
    !isDistinct(options.map(({ label }) => label)) ||
    // Picked labels are joined with it: one that holds it would read as two.
    (multiSelect && options.some(({ label }) => label.includes(SEPARATOR)))
  ) {
    return undefined;
  }
  return {
    ...(isText(value.header) ? { header: value.header } : {}),
    question: value.question,
    multiSelect,
    options,
  };
};

/**
 * The questions of an `AskUserQuestion` input, or `undefined` when the
 * dashboard cannot show them whole or answer them without doubt (answers are
 * keyed by the question's text, so two alike cannot be told apart).
 */
const promptQuestions = (toolInput: unknown): PromptQuestion[] | undefined => {
  if (!isRecord(toolInput) || !Array.isArray(toolInput.questions)) {
    return undefined;
  }
  const given = toolInput.questions as unknown[];
  const questions = given
    .map(questionOf)
    .filter((question) => question !== undefined);
  return questions.length === given.length &&
    questions.length > 0 &&
    questions.length <= MAX_QUESTIONS &&
    isDistinct(questions.map(({ question }) => question)) &&
    JSON.stringify(questions).length <= MAX_TEXT
    ? questions
    : undefined;
};

/**
 * The call's own input with the picked options as its `answers`, in the order
 * offered. `undefined` when the picks do not fit the questions.
 */
const answeredInput = (toolInput: unknown, choices: number[][]) => {
  const questions = promptQuestions(toolInput);
  if (
    questions === undefined ||
    !isRecord(toolInput) ||
    !fitsQuestions(questions, choices)
  ) {
    return undefined;
  }
  const answers = Object.fromEntries(
    questions.map(({ question, options }, index) => [
      question,
      options
        .filter((_option, option) => choices[index]?.includes(option) === true)
        .map(({ label }) => label)
        .join(SEPARATOR),
    ])
  );
  return { ...toolInput, answers };
};

export { answeredInput, promptQuestions, QUESTION_TOOL };
