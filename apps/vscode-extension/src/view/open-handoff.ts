import * as vscode from "vscode";

import {
  decidePendingOpen,
  parsePendingOpen,
  PENDING_OPEN_TTL_MS,
} from "~/core/pending-open";
import type { PendingOpen } from "~/core/pending-open";
import type { AgentAdapter, AgentSession } from "~/core/types";

// Open Project hands the chat over to the new window through shared
// extension state: VS Code's `vscode.openFolder` cannot carry an argument.
const PENDING_KEY = "agentSituationRoom.pendingOpen";

/** Called before opening a session's folder in a new window. */
const leavePendingOpen = async (
  state: vscode.Memento,
  session: AgentSession
) => {
  if (session.sessionId === undefined || session.projectPath === undefined) {
    return;
  }
  const pending: PendingOpen = {
    providerId: session.providerId,
    sessionId: session.sessionId,
    folder: session.projectPath,
    expiresAt: Date.now() + PENDING_OPEN_TTL_MS,
  };
  await state.update(PENDING_KEY, pending);
};

/**
 * On startup: if a pending open is meant for a folder open in this window,
 * consume it and open that chat through its adapter's documented route.
 */
const resumePendingOpen = async (
  state: vscode.Memento,
  adapters: AgentAdapter[]
) => {
  const pending = parsePendingOpen(state.get(PENDING_KEY));
  if (pending === undefined) {
    return;
  }
  const folders = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath
  );
  const decision = decidePendingOpen(pending, folders, Date.now());
  if (decision === "keep") {
    return;
  }
  // Consume before opening, so no other window opens it too.
  await state.update(PENDING_KEY, undefined);
  const adapter = adapters.find((a) => a.id === pending.providerId);
  if (decision === "drop" || adapter === undefined) {
    return;
  }
  const session: AgentSession = {
    key: `${pending.providerId}:${pending.sessionId}`,
    providerId: pending.providerId,
    sessionId: pending.sessionId,
    title: "",
    projectPath: pending.folder,
    status: "unknown",
    live: false,
    // Only sessions with a transcript get an Open Project button.
    resumable: true,
  };
  if (adapter.canOpen(session).kind === "chat") {
    await adapter.open(session);
  }
};

export { leavePendingOpen, resumePendingOpen };
