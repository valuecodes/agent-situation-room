import * as vscode from "vscode";

import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { modeOf, pickMode } from "~/view/mode-picker";
import { canResumeInMode } from "~/view/resume-in-mode";

/**
 * Resume in a mode… on a row: asks for a permission mode, then resumes the
 * chat in a terminal tab here in it. The chat is read again after the
 * picker: it may have started running meanwhile.
 */
const resumeInMode = async (
  store: SessionStore,
  session: AgentSession,
  adapter: AgentAdapter
) => {
  const liveKnown = () => store.snapshot().errors.length === 0;
  if (!canResumeInMode(session, adapter, liveKnown())) {
    return;
  }
  const choice = await pickMode({
    title: `Resume "${session.title}" in a terminal tab`,
    keepLabel: "Keep its mode",
    keepDetail: "The mode it last ran in",
    current: session.permissionMode,
  });
  const current = store.find(session.key);
  if (choice === undefined || current === undefined) {
    return;
  }
  if (!canResumeInMode(current, adapter, liveKnown())) {
    void vscode.window.showInformationMessage(
      `"${current.title}" may have started running, so it was not resumed. Change its mode in the chat with Shift+Tab.`
    );
    return;
  }
  const mode = modeOf(choice);
  // A tab already open for it (not listed as running yet) keeps its own
  // mode: it is shown, not resumed a second time.
  if (
    adapter.terminal?.resume(current, mode) === "shown" &&
    mode !== undefined
  ) {
    void vscode.window.showInformationMessage(
      `"${current.title}" is already open in a terminal tab, so its mode did not change. Change it in the chat with Shift+Tab.`
    );
  }
};

export { resumeInMode };
