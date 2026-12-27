import * as vscode from "vscode";

import {
  isSessionId,
  messageArgs,
  runAgentsCli,
  runMessage,
  runStop,
  stopArgs,
} from "~/adapters/claude-code/agents-cli";
import type { AgentsEntry } from "~/adapters/claude-code/agents-cli";
import { isLiveEntry } from "~/adapters/claude-code/status";
import type { AgentSession } from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

/** Every entry listed for the session (one conversation can be listed
 * twice), or undefined when `claude agents` could not be read. */
const entriesOf = async (claudePath: string, session: AgentSession) => {
  const cli = await runAgentsCli(claudePath);
  return cli.ok
    ? cli.entries.filter((entry) => entry.sessionId === session.sessionId)
    : undefined;
};

const isWorking = (entry: AgentsEntry) =>
  entry.state === "working" || entry.state === "blocked";

/**
 * Stops the session if it still runs (else `--resume` would start a copy),
 * then wakes it in the background with `text` as its next prompt. Liveness
 * is read fresh, not from the row, which can be a poll old. `text` is
 * conversation content: never stored, logged or shown in a message.
 * Resolves to whether it was sent.
 */
const sendJobMessage = async (
  session: AgentSession,
  text: string
): Promise<boolean> => {
  // Only the full ID continues the conversation itself.
  if (!isSessionId(session.sessionId)) {
    return false;
  }
  const claudePath = readClaudePath();
  const before = await entriesOf(claudePath, session);
  // Unknown status: it could be mid-turn, and stopping it unasked would
  // end that turn.
  if (before === undefined) {
    void vscode.window.showErrorMessage(
      `Could not read whether "${session.title}" is working, so nothing was sent. Try again.`
    );
    return false;
  }
  // A chat that is not a background job is messaged only while nothing
  // runs it: never stop a chat someone has open in a panel or terminal.
  if (session.background !== true && before.some(isLiveEntry)) {
    void vscode.window.showWarningMessage(
      `"${session.title}" is running now, so nothing was sent. Type into the chat itself.`
    );
    return false;
  }
  // Its message box says sending stops a turn only when the row showed it
  // working: interrupt only then.
  if (before.some(isWorking) && session.jobRunning !== true) {
    void vscode.window.showWarningMessage(
      `"${session.title}" started working since the dashboard last looked, so nothing was sent. Send again to stop its current turn and send.`
    );
    return false;
  }
  if (before.some(isLiveEntry)) {
    const stopped = await runStop(claudePath, stopArgs(session.sessionId));
    if (!stopped.ok) {
      void vscode.window.showErrorMessage(stopped.error);
      return false;
    }
  }
  const result = await runMessage(
    claudePath,
    session.projectPath,
    session.sessionId,
    messageArgs(session.sessionId, text)
  );
  if (!result.ok) {
    // It was stopped above, so running now means the send woke it (a slow
    // first start can outlast the timeout).
    const after = await entriesOf(claudePath, session);
    if (after?.some(isLiveEntry) !== true) {
      void vscode.window.showErrorMessage(result.error);
      return false;
    }
    void vscode.window.showWarningMessage(
      `Claude Code was slow to answer, but "${session.title}" is running again. Check its row.`
    );
    return true;
  }
  const { outcome } = result;
  if (outcome.kind === "copy") {
    const id = outcome.id === undefined ? "" : ` (${outcome.id})`;
    void vscode.window.showErrorMessage(
      `Claude Code started a copy${id} instead of continuing this conversation. Stop the copy from its row if you don't want it.`
    );
    return false;
  }
  if (outcome.kind === "unknown") {
    void vscode.window.showWarningMessage(
      `Sent, but Claude Code did not confirm that "${session.title}" woke. Check its row.`
    );
    return true;
  }
  void vscode.window.showInformationMessage(
    `Message sent. "${session.title}" continues in the background.`
  );
  return true;
};

export { sendJobMessage };
