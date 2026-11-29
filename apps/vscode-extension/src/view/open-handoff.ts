import * as vscode from "vscode";

import {
  decidePendingOpen,
  parsePendingOpen,
  PENDING_OPEN_TTL_MS,
} from "~/core/pending-open";
import type { PendingOpen } from "~/core/pending-open";
import type { AgentAdapter, AgentSession } from "~/core/types";

// Add to Window opens the chat once its folder is part of this window. Adding
// a folder to a single-folder window reloads it as a multi-root workspace
// (restarting this extension), so the chat to open is left as a short-lived
// note in extension state and picked up after the folders change or the
// extension starts again.
const PENDING_KEY = "agentSituationRoom.pendingOpen";

type Log = (message: string) => void;

/** The folder as a URI of this window (keeps e.g. a Remote SSH authority). */
const folderUri = (path: string): vscode.Uri => {
  const local = vscode.Uri.file(path);
  const base = vscode.workspace.workspaceFolders?.[0]?.uri;
  return base === undefined ? local : base.with({ path: local.path });
};

/** Adds the session's folder to this window, then its chat opens. */
const addToWindowAndOpen = async (
  state: vscode.Memento,
  session: AgentSession,
  log: Log
) => {
  const { sessionId, projectPath } = session;
  if (sessionId === undefined || projectPath === undefined) {
    return;
  }
  const pending: PendingOpen = {
    providerId: session.providerId,
    sessionId,
    folder: projectPath,
    expiresAt: Date.now() + PENDING_OPEN_TTL_MS,
  };
  await state.update(PENDING_KEY, pending);
  const index = vscode.workspace.workspaceFolders?.length ?? 0;
  const added = vscode.workspace.updateWorkspaceFolders(index, 0, {
    uri: folderUri(projectPath),
  });
  log(`Add to window: folder ${added ? "added" : "could not be added"}.`);
  if (!added) {
    await state.update(PENDING_KEY, undefined);
    void vscode.window.showErrorMessage(
      `Could not add ${projectPath} to this window.`
    );
  }
};

/**
 * Opens a chat left by Add to Window once its folder is in this window.
 * Runs on startup and whenever the window's folders change.
 */
const resumePendingOpen = async (
  state: vscode.Memento,
  adapters: AgentAdapter[],
  log: Log
) => {
  const pending = parsePendingOpen(state.get(PENDING_KEY));
  if (pending === undefined) {
    return;
  }
  const folders = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath
  );
  const decision = decidePendingOpen(pending, folders, Date.now());
  log(`Pending chat: ${decision}.`);
  if (decision === "keep") {
    return;
  }
  // Consume before opening, so it opens only once.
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
    // Only sessions with a transcript get an Add to Window button.
    resumable: true,
  };
  const check = adapter.canOpen(session);
  log(`Pending chat: can open as ${check.kind}.`);
  if (check.kind === "chat") {
    await adapter.open(session);
  }
};

export { addToWindowAndOpen, resumePendingOpen };
