import { MAX_MESSAGE_LENGTH } from "~/core/message-text";
import type { SessionRow } from "~/view/messages";
import { el } from "~/webview/dom";
import { composerHint } from "~/webview/format";

// A row's message box: what you type goes to that chat as its next prompt,
// run in the background. There is no dialog, so the box says up front what
// sending does, including stopping a job's current turn. Its text lives in
// main.ts (drafts), so it survives the re-render on every poll.

const composerButton = (
  label: string,
  className: string,
  dataKey: "composeSend" | "composeCancel",
  row: SessionRow
) => {
  const node = el("button", `text-button ${className}`, label);
  node.type = "button";
  node.dataset[dataKey] = row.key;
  return node;
};

const renderComposer = (
  row: SessionRow,
  draft: string,
  error: string | undefined
) => {
  const part = el("div", "composer");
  part.dataset.key = row.key;
  const input = el("textarea", "composer-input");
  input.dataset.composeInput = row.key;
  input.rows = 2;
  input.maxLength = MAX_MESSAGE_LENGTH;
  input.value = draft;
  input.placeholder = `Message "${row.title}"…`;
  input.setAttribute("aria-label", `Message to ${row.title}`);
  input.title = "Enter sends, Shift+Enter adds a line, Escape closes";
  input.disabled = row.sending;
  part.append(input, el("div", "composer-hint", composerHint(row)));
  if (error !== undefined) {
    part.append(el("div", "composer-error", error));
  }
  const actions = el("div", "approval-actions");
  const send = composerButton(
    row.sending ? "Sending…" : "Send",
    "answer-allow",
    "composeSend",
    row
  );
  send.disabled = row.sending;
  const cancel = composerButton("Cancel", "answer-deny", "composeCancel", row);
  cancel.disabled = row.sending;
  actions.append(send, cancel);
  part.append(actions);
  return part;
};

export { renderComposer };
