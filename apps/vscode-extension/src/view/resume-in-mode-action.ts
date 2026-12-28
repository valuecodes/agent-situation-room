import * as vscode from "vscode";

import type { PermissionMode } from "~/core/permission-modes";
import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { canResumeInMode } from "~/view/resume-in-mode";

/**
 * A mode picked from a row's mode dropdown: resumes the chat in a terminal
 * tab here in that mode, with no further question (bypass included: the
 * dropdown marks it). The row is checked again: the chat may have started
 * running since it was drawn.
 */
const resumeInMode = (
  store: SessionStore,
  session: AgentSession,
  adapter: AgentAdapter,
  mode: PermissionMode
) => {
  const liveKnown = store.snapshot().errors.length === 0;
  if (!canResumeInMode(session, adapter, liveKnown)) {
    void vscode.window.showInformationMessage(
      `"${session.title}" may have started running, so it was not resumed. Change its mode in the chat with Shift+Tab.`
    );
    return;
  }
  // A tab already open for it (not listed as running yet) keeps its own
  // mode: it is shown, not resumed a second time.
  if (adapter.terminal?.resume(session, mode) === "shown") {
    void vscode.window.showInformationMessage(
      `"${session.title}" is already open in a terminal tab, so its mode did not change. Change it in the chat with Shift+Tab.`
    );
  }
};

export { resumeInMode };
