import { join } from "node:path";
import * as vscode from "vscode";

import {
  attachArgs,
  isSafePrompt,
  runAgentsCli,
  runBackground,
} from "~/adapters/claude-code/agents-cli";
import {
  collectClaudeSessions,
  PROVIDER_ID,
} from "~/adapters/claude-code/claude-code-sessions";
import { isLiveEntry } from "~/adapters/claude-code/status";
import {
  createTranscriptReader,
  resolveConfigDir,
} from "~/adapters/claude-code/transcripts";
import { isSamePath } from "~/core/paths";
import type {
  AgentAdapter,
  AgentSession,
  BackgroundCheck,
  OpenCheck,
} from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

type AdapterSettings = () => { historyEnabled: boolean; historyDays: number };

const CLAUDE_EXTENSION_ID = "anthropic.claude-code";
const DAY_MS = 86_400_000;

const canOpen = (session: AgentSession): OpenCheck => {
  // Opening it in a tab would resume a second copy: attach instead.
  if (session.background === true) {
    return { kind: "none", reason: "Background session · click to attach" };
  }
  if (vscode.extensions.getExtension(CLAUDE_EXTENSION_ID) === undefined) {
    return {
      kind: "none",
      reason: "The Claude Code extension is not installed in this window.",
    };
  }
  const { projectPath } = session;
  if (projectPath === undefined) {
    return { kind: "none", reason: "The project folder is unknown." };
  }
  // Claude Code resumes sessions "from the folder open in VS Code". Tested in
  // a multi-root window: only the first folder counts, and a session from
  // another folder opens as a new, empty chat. So only the first folder.
  const primary = vscode.workspace.workspaceFolders?.[0];
  if (primary !== undefined && isSamePath(primary.uri.fsPath, projectPath)) {
    return { kind: "chat" };
  }
  return {
    kind: "folder",
    reason:
      "This conversation belongs to another folder: opens it in its own window, then the chat.",
  };
};

/** Documented handler: focuses the tab if open, otherwise resumes it. */
const open = async (session: AgentSession) => {
  const uri = vscode.Uri.from({
    scheme: vscode.env.uriScheme,
    authority: CLAUDE_EXTENSION_ID,
    path: "/open",
    query: `session=${encodeURIComponent(session.sessionId)}`,
  });
  await vscode.env.openExternal(uri);
};

const openFolder = async (session: AgentSession) => {
  const { projectPath } = session;
  if (projectPath === undefined) {
    return;
  }
  // Keep the current window's scheme and authority (e.g. a Remote SSH host).
  const base = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (base === undefined && vscode.env.remoteName !== undefined) {
    void vscode.window.showInformationMessage(
      `Open ${projectPath} on the remote host to continue this conversation.`
    );
    return;
  }
  const local = vscode.Uri.file(projectPath);
  const target = base === undefined ? local : base.with({ path: local.path });
  await vscode.commands.executeCommand("vscode.openFolder", target, {
    forceNewWindow: true,
  });
};

/**
 * Only a chat with no running process moves under the same ID: for a running
 * one, `claude --resume --bg` starts a copy instead.
 */
const canMoveToBackground = (session: AgentSession): BackgroundCheck => {
  if (session.background === true) {
    return { ok: false, reason: "Already a background session." };
  }
  if (session.live) {
    return { ok: false, reason: "Close the chat first: it is still running." };
  }
  if (session.projectPath === undefined) {
    return { ok: false, reason: "The project folder is unknown." };
  }
  return { ok: true };
};

const showResult = (
  result: Awaited<ReturnType<typeof runBackground>>,
  title: string
) => {
  if (!result.ok) {
    void vscode.window.showErrorMessage(result.error);
  } else if (result.copyId === undefined) {
    void vscode.window.showInformationMessage(
      `"${title}" now runs in the background. Use Attach to open it.`
    );
  } else {
    void vscode.window.showWarningMessage(
      `The chat is still open in another Claude Code process, so Claude Code started a copy (${result.copyId}). The original is unchanged. Stop the copy with \`claude stop ${result.copyId}\` if you do not need it.`
    );
  }
};

/** `claude attach` in a terminal; also reopens a stopped background session. */
const attach = (session: AgentSession) => {
  const terminal = vscode.window.createTerminal({
    name: `Claude: ${session.title}`.slice(0, 60),
    cwd: session.projectPath,
    // The CLI itself, not a shell: nothing is quoted or interpreted.
    shellPath: readClaudePath(),
    shellArgs: attachArgs(session.sessionId),
  });
  terminal.show();
};

/** Moves one chat at a time per session, so a double click runs it once. */
const createBackgroundActions = () => {
  const moving = new Set<string>();

  const move = async (session: AgentSession) => {
    const { projectPath } = session;
    if (projectPath === undefined || moving.has(session.key)) {
      return;
    }
    moving.add(session.key);
    try {
      const prompt = await vscode.window.showInputBox({
        title: `Continue "${session.title}" in the background`,
        prompt:
          "Optional: what Claude should do next. Leave empty to keep it idle until you attach.",
        ignoreFocusOut: true,
        validateInput: (value) =>
          isSafePrompt(value) ? undefined : "The prompt cannot start with -.",
      });
      if (prompt === undefined) {
        return;
      }
      const claudePath = readClaudePath();
      // Checked again right before moving: the list may be a poll old.
      const cli = await runAgentsCli(claudePath);
      if (!cli.ok) {
        void vscode.window.showErrorMessage(cli.error);
        return;
      }
      const running = cli.entries.some(
        (entry) => entry.sessionId === session.sessionId && isLiveEntry(entry)
      );
      if (running) {
        void vscode.window.showWarningMessage(
          "This chat is still running. Close it first, then try again."
        );
        return;
      }
      showResult(
        await runBackground(claudePath, session.sessionId, projectPath, prompt),
        session.title
      );
    } finally {
      moving.delete(session.key);
    }
  };

  return { canMove: canMoveToBackground, move, attach };
};

/**
 * Claude Code appends to a session's transcript whenever its state moves
 * (a reply finishes, a permission prompt or question appears, a tool runs).
 * Watching those files, for change events only, lets the dashboard refresh
 * right away. Nothing is read here. A new transcript also drops the cached
 * directory scan, so a new chat shows up without waiting for the rescan.
 */
const watchTranscripts = (
  configDir: string,
  onActivity: () => void,
  onCreate: () => void
) => {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(
      vscode.Uri.file(join(configDir, "projects")),
      "*/*.jsonl"
    )
  );
  const subscriptions = [
    watcher,
    watcher.onDidCreate(() => {
      onCreate();
      onActivity();
    }),
    watcher.onDidChange(onActivity),
    watcher.onDidDelete(onActivity),
  ];
  return {
    dispose: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    },
  };
};

const createClaudeCodeAdapter = (settings: AdapterSettings): AgentAdapter => {
  const configDir = resolveConfigDir();
  const transcripts = createTranscriptReader({ configDir });
  return {
    watch: (onActivity) =>
      watchTranscripts(configDir, onActivity, transcripts.invalidate),
    id: PROVIDER_ID,
    displayName: "Claude Code",
    listSessions: (remembered) => {
      const { historyEnabled, historyDays } = settings();
      return collectClaudeSessions(
        {
          runCli: () => runAgentsCli(readClaudePath()),
          transcripts,
          history: {
            enabled: historyEnabled,
            sinceMs: Date.now() - historyDays * DAY_MS,
          },
        },
        remembered
      );
    },
    canOpen,
    open,
    openFolder,
    background: createBackgroundActions(),
  };
};

export { createClaudeCodeAdapter };
