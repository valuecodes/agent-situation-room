import * as vscode from "vscode";

import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";

// Send message… on a background job's row: the text is asked here, in the
// host (the webview sends only the row key), and goes to the job as its
// next prompt. Conversation content: kept in scope only, never stored.

type SendDeps = {
  store: SessionStore;
  /** Jobs with a message box open or a message being sent. */
  sending: Set<string>;
  /** Jobs with a Stop dialog or `claude stop` in flight. */
  stopping: ReadonlySet<string>;
  refresh: () => void;
};

const SEND_CONFIRM = "Stop and Send";
const MAX_MESSAGE_LENGTH = 10_000;

/** Any background session takes a message, running or not. */
const canMessage = (session: AgentSession, adapter: AgentAdapter | undefined) =>
  adapter?.background !== undefined && session.background === true;

/** Input box validation: undefined accepts the text. */
const checkMessage = (text: string): string | undefined => {
  if (text.trim().length === 0) {
    return "Type a message.";
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return `At most ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`;
  }
  // A process argument cannot hold one: the send would fail.
  if (text.includes("\0")) {
    return "Remove the NUL character.";
  }
  return undefined;
};

/** Asks only while the job is working: sending ends its current turn. */
const confirmInterrupt = async (session: AgentSession) => {
  if (session.jobRunning !== true) {
    return true;
  }
  const choice = await vscode.window.showWarningMessage(
    `Send to "${session.title}"?`,
    {
      modal: true,
      detail:
        "It is working now: sending stops its current turn first, and a prompt it waits on is dropped.",
    },
    SEND_CONFIRM
  );
  return choice === SEND_CONFIRM;
};

/**
 * Asks for a message and sends it to the background job of `session`. One
 * at a time per job, and never while it is being stopped. The job is read
 * again after the box closes: it may have started working or gone.
 */
const sendJobMessage = async (
  deps: SendDeps,
  session: AgentSession,
  adapter: AgentAdapter
) => {
  const background = adapter.background;
  if (
    background === undefined ||
    !canMessage(session, adapter) ||
    deps.sending.has(session.key) ||
    deps.stopping.has(session.key)
  ) {
    return;
  }
  deps.sending.add(session.key);
  try {
    const text = await vscode.window.showInputBox({
      title: `Message "${session.title}"`,
      prompt:
        "Sent as its next prompt. It continues in the background, under the same id.",
      placeHolder: "Your message",
      ignoreFocusOut: true,
      validateInput: checkMessage,
    });
    if (text === undefined || checkMessage(text) !== undefined) {
      return;
    }
    const current = deps.store.find(session.key);
    if (
      current === undefined ||
      !canMessage(current, adapter) ||
      !(await confirmInterrupt(current))
    ) {
      return;
    }
    if (await background.sendMessage(current, text)) {
      // It runs again: out of Done if it was settled there.
      await deps.store.reopen(current.key);
    }
  } finally {
    deps.sending.delete(session.key);
  }
  // Reached only after a send was tried: a refused one (the job started
  // working) needs a fresh row too.
  deps.refresh();
};

export { canMessage, sendJobMessage };
