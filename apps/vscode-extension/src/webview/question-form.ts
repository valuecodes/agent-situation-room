import { fitsQuestions, isOneClick, togglePick } from "~/core/prompts";
import type { PromptQuestion } from "~/core/types";
import type { SessionRow, WebviewMessage } from "~/view/messages";
import { el } from "~/webview/dom";
import { mainAction } from "~/webview/format";

// A question prompt the dashboard can answer: every option as a button with
// its description. A single question with one pick is answered by the click;
// otherwise the options toggle and Answer sends them once every question has
// a pick. Only option indexes are sent. A typed answer is given in the chat.

type Approval = NonNullable<SessionRow["approval"]>;
/** Options picked but not sent yet, by prompt id. */
type Picks = ReadonlyMap<string, number[][]>;

const renderOption = (
  row: SessionRow,
  approval: Approval,
  place: { question: number; option: number },
  { label, description }: PromptQuestion["options"][number],
  /** Undefined when a click answers right away. */
  picked: boolean | undefined
) => {
  const node = el("button", "question-choice");
  node.type = "button";
  node.dataset.key = row.key;
  node.dataset.pickFor = approval.id;
  node.dataset.question = String(place.question);
  node.dataset.option = String(place.option);
  if (picked !== undefined) {
    node.setAttribute("aria-pressed", String(picked));
  }
  node.append(el("span", "question-choice-label", label));
  if (description !== undefined && description !== label) {
    node.append(el("span", "question-choice-description", description));
  }
  return node;
};

const renderQuestionForm = (
  row: SessionRow,
  approval: Approval,
  questions: PromptQuestion[],
  picks: Picks
) => {
  const oneClick = isOneClick(questions);
  const choices = picks.get(approval.id) ?? [];
  const form = el("div", "approval");
  for (const [index, question] of questions.entries()) {
    const part = el("div", "question");
    part.setAttribute("role", "group");
    part.setAttribute("aria-label", question.question);
    const line = el("div", "question-text");
    if (question.header !== undefined) {
      line.append(el("span", "question-header", question.header));
    }
    line.append(question.question);
    if (question.multiSelect) {
      line.append(" ", el("span", "question-note", "(pick one or more)"));
    }
    part.append(
      line,
      ...question.options.map((option, at) =>
        renderOption(
          row,
          approval,
          { question: index, option: at },
          option,
          oneClick ? undefined : (choices[index]?.includes(at) ?? false)
        )
      )
    );
    form.append(part);
  }
  const actions = el("div", "approval-actions");
  if (!oneClick) {
    const answer = el("button", "text-button", "Answer");
    answer.type = "button";
    answer.dataset.key = row.key;
    answer.dataset.answerFor = approval.id;
    answer.disabled = !fitsQuestions(questions, choices);
    answer.title = answer.disabled
      ? "Pick an option for every question first"
      : "Send these answers to the chat";
    actions.append(answer);
  }
  const action = mainAction(row);
  if (action !== undefined) {
    const chat = el("button", "link-button", "Answer in Chat");
    chat.type = "button";
    chat.title = "Open the chat, for an answer of your own";
    chat.dataset.action = action;
    chat.dataset.key = row.key;
    actions.append(chat);
  }
  form.append(actions);
  return form;
};

type Pick = {
  kind: "pick";
  /** The prompt, and the option clicked (as its button names them). */
  id: string;
  question?: string;
  option?: string;
  /** Every pick for the prompt after this click. */
  choices: number[][];
};

type QuestionClick = { kind: "send"; message: WebviewMessage } | Pick;

/** What a click on a question form does, if anything. */
const questionClick = (
  node: EventTarget | null,
  rows: SessionRow[],
  picks: Picks
): QuestionClick | undefined => {
  const button =
    node instanceof Element ? node.closest<HTMLButtonElement>("button") : null;
  if (button === null || button.disabled) {
    return undefined;
  }
  const { key, pickFor, answerFor, question, option } = button.dataset;
  const id = pickFor ?? answerFor;
  const approval = rows.find((row) => row.key === key)?.approval;
  // The rows may be newer than the button: only the prompt it shows counts.
  if (
    key === undefined ||
    id === undefined ||
    approval?.id !== id ||
    approval.questions === undefined
  ) {
    return undefined;
  }
  const picked = picks.get(id) ?? [];
  const choices =
    pickFor === undefined
      ? picked
      : togglePick(
          approval.questions,
          picked,
          Number(question),
          Number(option)
        );
  return pickFor === undefined || isOneClick(approval.questions)
    ? { kind: "send", message: { type: "answerQuestion", key, id, choices } }
    : { kind: "pick", id, question, option, choices };
};

/** After a redraw, keeps the keyboard on the option just clicked. */
const focusOption = (container: HTMLElement, pick: Pick) => {
  [...container.querySelectorAll<HTMLElement>("button.question-choice")]
    .find(
      ({ dataset }) =>
        dataset.pickFor === pick.id &&
        dataset.question === pick.question &&
        dataset.option === pick.option
    )
    ?.focus();
};

/** Forgets the picks of prompts that no row shows any more. */
const dropOldPicks = (picks: Map<string, number[][]>, rows: SessionRow[]) => {
  const waiting = new Set(rows.map((row) => row.approval?.id));
  for (const id of picks.keys()) {
    if (!waiting.has(id)) {
      picks.delete(id);
    }
  }
};

export { dropOldPicks, focusOption, questionClick, renderQuestionForm };
