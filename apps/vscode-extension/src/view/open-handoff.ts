import * as vscode from "vscode";

import {
  decidePendingOpen,
  parsePendingOpen,
  PENDING_OPEN_TTL_MS,
} from "~/core/pending-open";
import type { PendingOpen } from "~/core/pending-open";
import type { AgentAdapter, AgentSession } from "~/core/types";

// Open Project hands the chat over to the new window: VS Code's
// `vscode.openFolder` cannot carry an argument. The note is a small file in
// this extension's global storage folder, written to disk before the window
// opens, so the new window's extension can read it as soon as it starts.

type Log = (message: string) => void;

const noteUri = (storage: vscode.Uri) =>
  vscode.Uri.joinPath(storage, "pending-open.json");

/** Called before opening a session's folder in a new window. */
const leavePendingOpen = async (
  storage: vscode.Uri,
  session: AgentSession,
  log: Log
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
  await vscode.workspace.fs.createDirectory(storage);
  await vscode.workspace.fs.writeFile(
    noteUri(storage),
    new TextEncoder().encode(JSON.stringify(pending))
  );
  log("Open Project: left a note for the new window.");
};

const readNote = async (storage: vscode.Uri): Promise<unknown> => {
  try {
    const bytes = await vscode.workspace.fs.readFile(noteUri(storage));
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * On startup: if a note is meant for a folder open in this window, consume
 * it and open that chat through its adapter's documented route.
 */
const resumePendingOpen = async (
  storage: vscode.Uri,
  adapters: AgentAdapter[],
  log: Log
) => {
  const pending = parsePendingOpen(await readNote(storage));
  if (pending === undefined) {
    return;
  }
  // Chats resume only from a window's first folder (see canOpen).
  const primary = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const folders = primary === undefined ? [] : [primary];
  const decision = decidePendingOpen(pending, folders, Date.now());
  if (decision === "keep") {
    return;
  }
  // The Claude Code URI goes to the focused window, and the note is written
  // just before VS Code switches windows: wait until this one has focus
  // (this runs again when it gains focus).
  if (decision === "open" && !vscode.window.state.focused) {
    log("Open Project: note is for this window, waiting for focus.");
    return;
  }
  log(`Open Project: note is for this window, ${decision}.`);
  // Consume before opening, so no other window opens it too.
  await vscode.workspace.fs.delete(noteUri(storage)).then(undefined, () => {
    log("Open Project: could not remove the note.");
  });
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
  const check = adapter.canOpen(session);
  log(
    `Open Project: chat ${check.kind === "chat" ? "opening" : "cannot be opened here"}.`
  );
  if (check.kind === "chat") {
    await adapter.open(session);
  }
};

/**
 * Also hands over to a window that is already open: when Open Project
 * targets a folder open elsewhere, VS Code only switches to that window, so
 * every window watches for the note and the matching one opens the chat.
 */
const watchPendingOpen = (
  storage: vscode.Uri,
  onNote: () => void
): { dispose: () => void } => {
  // The folder must exist to be watched; failures only cost this shortcut.
  vscode.workspace.fs.createDirectory(storage).then(undefined, () => undefined);
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(storage, "pending-open.json"),
    false,
    false,
    true
  );
  const subscriptions = [
    watcher,
    watcher.onDidCreate(onNote),
    watcher.onDidChange(onNote),
  ];
  return {
    dispose: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    },
  };
};

export { leavePendingOpen, resumePendingOpen, watchPendingOpen };
