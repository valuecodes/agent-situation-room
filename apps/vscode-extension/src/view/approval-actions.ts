import * as vscode from "vscode";

import type { AgentAdapter, AgentSession } from "~/core/types";

// Allow and Deny on a row waiting on a permission prompt. The webview sends
// only the row's key: the prompt answered is the one pending when the user
// confirms, and the confirmation shows that very call.

const ALLOW_CONFIRM = "Allow Once";
const OPEN_CHAT = "Open Chat";

/**
 * The prompt the dashboard can answer: only while the session itself reports
 * a permission wait, so a prompt already answered in the chat (whose hook may
 * still be running) never shows.
 */
const approvalOf = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
) =>
  session.status === "permission"
    ? adapter?.approvals?.pending(session)
    : undefined;

/** Denying runs nothing, so it needs no dialog. */
const deny = (session: AgentSession, adapter: AgentAdapter) => {
  const approval = approvalOf(session, adapter);
  if (approval !== undefined) {
    adapter.approvals?.decide(session, approval.id, "deny");
  }
};

const createApprovalActions = () => {
  /** Sessions with an Allow dialog open. */
  const allowing = new Set<string>();

  const allow = async (session: AgentSession, adapter: AgentAdapter) => {
    const approvals = adapter.approvals;
    const approval = approvalOf(session, adapter);
    if (
      approvals === undefined ||
      approval === undefined ||
      allowing.has(session.key)
    ) {
      return;
    }
    allowing.add(session.key);
    try {
      if (!approval.complete) {
        const choice = await vscode.window.showInformationMessage(
          `The ${approval.toolName} call in "${session.title}" is too long to show here: answer it in the chat.`,
          OPEN_CHAT
        );
        if (choice === OPEN_CHAT && adapter.canOpen(session).kind === "chat") {
          await adapter.open(session);
        }
        return;
      }
      // Allowing runs a tool: never on one stray click, and only after the
      // call itself is shown in full.
      const choice = await vscode.window.showWarningMessage(
        `Allow ${approval.toolName} in "${session.title}"?`,
        {
          modal: true,
          detail: `${approval.detail}\n\nAllows this one call only.`,
        },
        ALLOW_CONFIRM
      );
      if (choice !== ALLOW_CONFIRM) {
        return;
      }
      // The very prompt shown, if it is still waiting.
      if (!approvals.decide(session, approval.id, "allow")) {
        void vscode.window.showInformationMessage(
          `That prompt in "${session.title}" was already answered.`
        );
      }
    } finally {
      allowing.delete(session.key);
    }
  };

  return { allow, deny };
};

export { approvalOf, createApprovalActions };
