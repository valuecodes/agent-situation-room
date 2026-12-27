import { checkMessage } from "~/core/message-text";
import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { canMessage } from "~/view/message-rules";

// A message typed into a row's message box goes to that chat as its next
// prompt, run in the background. No dialog: the box itself says when
// sending stops a job's current turn, so Send is the consent. Conversation
// content: kept in scope only, never stored or logged.

type SendDeps = {
  store: SessionStore;
  /** Rows with a message being sent. */
  sending: Set<string>;
  /** Jobs with a Stop dialog or `claude stop` in flight. */
  stopping: ReadonlySet<string>;
  /** Posts the current rows, so the box shows "Sending…" at once. */
  show: () => void;
  /** Tells the webview the row's message went out (its box empties). */
  sent: (key: string) => void;
  refresh: () => void;
};

/**
 * Sends `text` to the chat of `session`. One at a time per row, and never
 * while it is being stopped. The session is read again from the store: it
 * may have started running or gone since the row was drawn.
 */
const sendRowMessage = async (
  deps: SendDeps,
  session: AgentSession,
  adapter: AgentAdapter,
  text: string
) => {
  const background = adapter.background;
  if (
    background === undefined ||
    checkMessage(text) !== undefined ||
    deps.sending.has(session.key) ||
    deps.stopping.has(session.key)
  ) {
    return;
  }
  const current = deps.store.find(session.key);
  if (current === undefined || !canMessage(current, adapter)) {
    return;
  }
  deps.sending.add(current.key);
  deps.show();
  try {
    if (await background.sendMessage(current, text)) {
      deps.sent(current.key);
      // It runs again: out of Done if it was settled there.
      await deps.store.reopen(current.key);
    }
  } finally {
    deps.sending.delete(current.key);
  }
  // A refused send (it started working) needs a fresh row too.
  deps.refresh();
};

export { sendRowMessage };
