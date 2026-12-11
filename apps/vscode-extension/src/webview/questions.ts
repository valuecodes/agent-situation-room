import type { PendingQuestion } from "~/core/types";
import { el } from "~/webview/dom";

// The questions a waiting chat asks, read only: each question with its
// options, so you know what is asked before you switch to the chat. Nothing
// here answers: a click opens the chat like the rest of the row.

const renderQuestion = (question: PendingQuestion) => {
  const part = el("div", "question");
  const line = el("div", "question-text");
  if (question.header !== undefined) {
    line.append(el("span", "question-header", question.header));
  }
  line.append(question.question);
  part.append(line);
  const options = el("div", "question-options");
  for (const label of question.options) {
    options.append(el("span", "question-option", label));
  }
  const notes = [
    ...(question.moreOptions > 0 ? [`+${question.moreOptions} more`] : []),
    ...(question.multiSelect ? ["multi-select"] : []),
  ];
  if (notes.length > 0) {
    options.append(el("span", "question-note", notes.join(" · ")));
  }
  part.append(options);
  return part;
};

const renderQuestions = (questions: PendingQuestion[]) => {
  const block = el("div", "questions");
  block.title = "Answer in the chat";
  for (const question of questions) {
    block.append(renderQuestion(question));
  }
  return block;
};

export { renderQuestions };
