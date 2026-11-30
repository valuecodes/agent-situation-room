import { join } from "node:path";
import * as vscode from "vscode";

import { runAgentsCli } from "~/adapters/claude-code/agents-cli";
import { createChatTabCloser } from "~/adapters/claude-code/chat-tab-closer";
import {
  collectClaudeSessions,
  PROVIDER_ID,
} from "~/adapters/claude-code/claude-code-sessions";
import {
  createTranscriptReader,
  resolveConfigDir,
} from "~/adapters/claude-code/transcripts";
import { isSamePath } from "~/core/paths";
import type { AgentAdapter, AgentSession, OpenCheck } from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

type AdapterSettings = () => { historyEnabled: boolean; historyDays: number };

const CLAUDE_EXTENSION_ID = "anthropic.claude-code";
const DAY_MS = 86_400_000;

const canOpen = (session: AgentSession): OpenCheck => {
  if (vscode.extensions.getExtension(CLAUDE_EXTENSION_ID) === undefined) {
    return {
      kind: "none",
      reason: "The Claude Code extension is not installed in this window.",
    };
  }
  if (session.sessionId === undefined) {
    return {
      kind: "none",
      reason: "Claude Code has not reported a session ID yet.",
    };
  }
  if (!session.resumable) {
    return {
      kind: "none",
      // Opening it would start a fresh conversation instead.
      reason: "No messages yet, nothing to open.",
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
  if (session.sessionId === undefined) {
    return;
  }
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
 * Claude Code appends to a session's transcript whenever its state moves
 * (a reply finishes, a permission prompt or question appears, a tool runs).
 * Watching those files, for change events only, lets the dashboard refresh
 * right away. Nothing is read here.
 */
const watchTranscripts = (configDir: string, onActivity: () => void) => {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(
      vscode.Uri.file(join(configDir, "projects")),
      "*/*.jsonl"
    )
  );
  const subscriptions = [
    watcher,
    watcher.onDidCreate(onActivity),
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
  const tabs = createChatTabCloser();
  return {
    watch: (onActivity) => watchTranscripts(configDir, onActivity),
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
    open: async (session) => {
      tabs.willOpen(session);
      await open(session);
    },
    openFolder,
    closeChat: tabs.closeChat,
    dispose: tabs.dispose,
  };
};

export { createClaudeCodeAdapter };
