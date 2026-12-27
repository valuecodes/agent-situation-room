import { basename } from "node:path";
import * as vscode from "vscode";

import { newChatFolders } from "~/core/new-chat-folders";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { modeOf, pickMode } from "~/view/mode-picker";

type Target =
  | { kind: "panel" }
  | { kind: "folder"; folder: string }
  | { kind: "browse" };

type Item = vscode.QuickPickItem & { target: Target };

const pickFolder = async () => {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Start Chat Here",
    title: "New Claude Code chat in a folder",
    // Starts in this window's folder: in a Remote SSH window, on the host.
    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
  });
  return picked?.[0]?.fsPath;
};

/**
 * The + button: asks where to start the chat. This window's folder opens
 * the Claude Code chat panel, as before; any other folder (one that has
 * chats, or one picked with Browse…) gets the CLI in a terminal tab there,
 * in the permission mode picked next. The chat panel keeps its own mode
 * setting: its link takes no mode.
 */
const startNewChat = async (
  adapter: AgentAdapter,
  sessions: readonly AgentSession[]
) => {
  const firstFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const { terminal } = adapter;
  if (terminal === undefined) {
    await adapter.newChat?.();
    return;
  }
  const items: Item[] = [];
  if (firstFolder !== undefined && adapter.newChat !== undefined) {
    items.push({
      label: `$(comment-discussion) ${basename(firstFolder)}`,
      description: "This window",
      detail: "In the Claude Code chat panel",
      target: { kind: "panel" },
    });
  }
  const own = sessions.filter((session) => session.providerId === adapter.id);
  for (const folder of newChatFolders(firstFolder, own)) {
    items.push({
      label: `$(terminal) ${basename(folder)}`,
      description: folder,
      target: { kind: "folder", folder },
    });
  }
  items.push({
    label: "$(folder-opened) Browse…",
    detail: "Pick a folder for the chat",
    target: { kind: "browse" },
  });
  const picked = await vscode.window.showQuickPick(items, {
    title: "New Claude Code chat",
    placeHolder:
      "Where should the chat start? Other folders open in a terminal tab.",
    matchOnDescription: true,
  });
  if (picked === undefined) {
    return;
  }
  const { target } = picked;
  if (target.kind === "panel") {
    await adapter.newChat?.();
    return;
  }
  const folder = target.kind === "folder" ? target.folder : await pickFolder();
  if (folder === undefined) {
    return;
  }
  const choice = await pickMode({
    title: `New Claude Code chat in ${basename(folder)}`,
    keepLabel: "Your default",
    keepDetail: "The mode your Claude Code settings start chats in",
  });
  if (choice !== undefined) {
    terminal.newChat(folder, modeOf(choice));
  }
};

export { startNewChat };
