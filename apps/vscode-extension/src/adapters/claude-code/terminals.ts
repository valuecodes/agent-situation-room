import { basename } from "node:path";
import * as vscode from "vscode";

import { isSessionId, resumeArgs } from "~/adapters/claude-code/agents-cli";
import type { AgentSession, BackgroundCheck } from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

type Subscriptions = { dispose: () => unknown }[];

/**
 * Chats open as editor tabs in the second (right) column, which VS Code
 * creates when needed: files stay on the left, chats on the right.
 */
const TERMINAL_LOCATION: vscode.TerminalEditorLocationOptions = {
  viewColumn: vscode.ViewColumn.Two,
};

/** An open terminal this extension started with exactly these arguments. */
const findTerminal = (shellArgs: string[]) =>
  vscode.window.terminals.find((terminal) => {
    if (terminal.exitStatus !== undefined) {
      return false;
    }
    const options = terminal.creationOptions;
    return (
      "shellArgs" in options &&
      Array.isArray(options.shellArgs) &&
      options.shellArgs.join("\n") === shellArgs.join("\n")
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

/** A new chat: the CLI in a terminal tab in `folder`. */
const newChat = (folder: string) => {
  vscode.window
    .createTerminal({
      name: `Claude: ${basename(folder)}`.slice(0, 60),
      cwd: folder,
      // The CLI itself, not a shell: nothing is quoted or interpreted.
      shellPath: readClaudePath(),
      location: TERMINAL_LOCATION,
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

  /** Resumes it in a terminal tab in its folder, or shows the tab it runs in. */
  const resume = (session: AgentSession) => {
    if (!canResume(session).ok) {
      return;
    }
    const terminal =
      terminalFor(session) ??
      vscode.window.createTerminal({
        name: `Claude: ${session.title}`.slice(0, 60),
        cwd: session.projectPath,
        shellPath: readClaudePath(),
        shellArgs: resumeArgs(session.sessionId),
        location: TERMINAL_LOCATION,
      });
    terminal.show();
  };

  return { canResume, resume, newChat };
};

export { createTerminalActions, findTerminal };
