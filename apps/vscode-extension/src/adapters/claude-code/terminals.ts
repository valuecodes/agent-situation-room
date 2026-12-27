import { basename } from "node:path";
import * as vscode from "vscode";

import {
  isSessionId,
  modeArgs,
  resumeArgs,
  startsWithArgs,
} from "~/adapters/claude-code/agents-cli";
import type { PermissionMode } from "~/core/permission-modes";
import type { AgentSession, BackgroundCheck, Resumed } from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

type Subscriptions = { dispose: () => unknown }[];

/**
 * Each chat opens as an editor tab in a new column at the right, so open
 * chats show side by side. An empty column (such as the only one in a window
 * with nothing open) is used first. VS Code has at most nine columns.
 */
const chatLocation = (): vscode.TerminalEditorLocationOptions => {
  const groups = vscode.window.tabGroups.all;
  const empty = groups.find((group) => group.tabs.length === 0);
  return {
    viewColumn:
      empty?.viewColumn ?? Math.min(groups.length + 1, vscode.ViewColumn.Nine),
  };
};

/** An open terminal this extension started with these arguments first
 * (more may follow, such as a permission mode). */
const findTerminal = (shellArgs: string[]) =>
  vscode.window.terminals.find((terminal) => {
    if (terminal.exitStatus !== undefined) {
      return false;
    }
    const options = terminal.creationOptions;
    return (
      "shellArgs" in options && startsWithArgs(options.shellArgs, shellArgs)
    );
  });

/**
 * This window's terminals by process ID, so a live chat is found in the
 * terminal it runs in: `claude agents` reports its `pid`, which is the
 * terminal's own process when the CLI is the terminal's program.
 */
const createTerminalIndex = (subscriptions: Subscriptions) => {
  const byPid = new Map<number, vscode.Terminal>();
  const add = (terminal: vscode.Terminal) => {
    terminal.processId.then(
      (pid) => {
        if (pid !== undefined) {
          byPid.set(pid, terminal);
        }
      },
      () => undefined
    );
  };
  for (const terminal of vscode.window.terminals) {
    add(terminal);
  }
  subscriptions.push(
    vscode.window.onDidOpenTerminal(add),
    vscode.window.onDidCloseTerminal((closed) => {
      for (const [pid, terminal] of byPid) {
        if (terminal === closed) {
          byPid.delete(pid);
        }
      }
    })
  );
  return (pid: number) => {
    const terminal = byPid.get(pid);
    return terminal?.exitStatus === undefined ? terminal : undefined;
  };
};

/** A new chat: the CLI in a terminal tab in `folder`, in `mode` if given. */
const newChat = (folder: string, mode?: PermissionMode) => {
  vscode.window
    .createTerminal({
      name: `Claude: ${basename(folder)}`.slice(0, 60),
      cwd: folder,
      // The CLI itself, not a shell: nothing is quoted or interpreted.
      shellPath: readClaudePath(),
      shellArgs: modeArgs(mode),
      location: chatLocation(),
    })
    .show();
};

/**
 * Chats in a terminal of this window, in their own folder: the CLI resumes
 * and starts chats in the folder it runs in, so no window of their own (and
 * over Remote SSH, no new login) is needed.
 */
const createTerminalActions = (subscriptions: Subscriptions) => {
  const terminalByPid = createTerminalIndex(subscriptions);
  const terminalFor = (session: AgentSession) =>
    (session.pid === undefined ? undefined : terminalByPid(session.pid)) ??
    findTerminal(resumeArgs(session.sessionId));

  const canResume = (session: AgentSession): BackgroundCheck => {
    if (session.background === true) {
      return { ok: false, reason: "Background session: attach instead." };
    }
    if (session.projectPath === undefined) {
      return { ok: false, reason: "The project folder is unknown." };
    }
    if (!isSessionId(session.sessionId)) {
      return { ok: false, reason: "Not a Claude Code session ID." };
    }
    // Resuming it again would run a second copy of the same chat.
    if (session.live && terminalFor(session) === undefined) {
      return { ok: false, reason: "Running in another window or terminal." };
    }
    return { ok: true };
  };

  /** Resumes it in a terminal tab in its folder, in `mode` if given, or
   * shows the tab it runs in (whose mode only the chat itself changes). */
  const resume = (session: AgentSession, mode?: PermissionMode): Resumed => {
    if (!canResume(session).ok) {
      return "refused";
    }
    const open = terminalFor(session);
    if (open !== undefined) {
      open.show();
      return "shown";
    }
    vscode.window
      .createTerminal({
        name: `Claude: ${session.title}`.slice(0, 60),
        cwd: session.projectPath,
        shellPath: readClaudePath(),
        shellArgs: [...resumeArgs(session.sessionId), ...modeArgs(mode)],
        location: chatLocation(),
      })
      .show();
    return "started";
  };

  return { canResume, resume, newChat };
};

export { createTerminalActions, findTerminal };
