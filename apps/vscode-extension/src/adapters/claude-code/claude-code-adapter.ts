import { join } from "node:path";
import * as vscode from "vscode";

import {
  attachArgs,
  planRunArgs,
  runAgentsCli,
  runPlanInBackground,
  runStop,
  stopArgs,
} from "~/adapters/claude-code/agents-cli";
import { createApprovals } from "~/adapters/claude-code/approval-commands";
import {
  collectClaudeSessions,
  PROVIDER_ID,
} from "~/adapters/claude-code/claude-code-sessions";
import { sendJobMessage } from "~/adapters/claude-code/job-message";
import {
  checkPlanFile,
  foldersWithShipFeature,
  hasShipFeature,
} from "~/adapters/claude-code/plan-file";
import { isLiveEntry } from "~/adapters/claude-code/status";
import {
  chatLocation,
  createTerminalActions,
  findTerminal,
} from "~/adapters/claude-code/terminals";
import {
  createTranscriptReader,
  resolveConfigDir,
} from "~/adapters/claude-code/transcripts";
import type { TranscriptReader } from "~/adapters/claude-code/transcripts";
import { isSamePath } from "~/core/paths";
import type { BackgroundMode } from "~/core/permission-modes";
import type {
  ActivityKind,
  AgentAdapter,
  AgentSession,
  BackgroundCheck,
  OpenCheck,
  PlanRun,
} from "~/core/types";
// User-level only: a cloned repository cannot choose the executable.
import { readClaudePath } from "~/settings";

type AdapterSettings = () => { historyEnabled: boolean; historyDays: number };

type AdapterHost = {
  extensionUri: vscode.Uri;
  /** This extension's global storage: holds the approvals hook script. */
  storageUri: vscode.Uri;
  /** This extension's global state: remembers a declined approvals offer. */
  state: vscode.Memento;
  log: (message: string) => void;
  /** Disposed when the extension deactivates. */
  subscriptions: { dispose: () => unknown }[];
};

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

/** The same handler without a session starts a new chat in this window's
 * folder. Resolves to whether Claude Code is there to handle it. */
const newChat = async (): Promise<boolean> => {
  if (vscode.extensions.getExtension(CLAUDE_EXTENSION_ID) === undefined) {
    void vscode.window.showWarningMessage(
      "The Claude Code extension is not installed in this window."
    );
    return false;
  }
  const uri = vscode.Uri.from({
    scheme: vscode.env.uriScheme,
    authority: CLAUDE_EXTENSION_ID,
    path: "/open",
  });
  return vscode.env.openExternal(uri);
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
 * `claude attach` in a terminal tab where chats open, reusing the one
 * already attached to this job while it is open; also reopens a stopped
 * background session.
 */
const attach = (session: AgentSession) => {
  const shellArgs = attachArgs(session.sessionId);
  const terminal =
    findTerminal(shellArgs) ??
    vscode.window.createTerminal({
      name: `Claude: ${session.title}`.slice(0, 60),
      cwd: session.projectPath,
      // The CLI itself, not a shell: nothing is quoted or interpreted.
      shellPath: readClaudePath(),
      shellArgs,
      location: chatLocation(),
    });
  terminal.show();
};

type BackgroundDeps = {
  configDir: string;
  transcripts: TranscriptReader;
  /** Transcript reading is allowed (`history.enabled`). */
  readsTranscripts: () => boolean;
  /** `/ship-feature` existed for this folder as of the last refresh. */
  hasShipCommand: (projectPath: string) => boolean;
};

/** The job's `--name`, also its title in the dashboard and in `claude agents`. */
const jobName = (session: AgentSession) =>
  `Ship: ${session.title}`.slice(0, 60);

/** A plan runs from any chat with a known folder and a plan of its own,
 * open or not, where the user has a `/ship-feature` command: it does not
 * come with Claude Code. */
const canRunPlan = (
  session: AgentSession,
  deps: BackgroundDeps
): BackgroundCheck => {
  if (session.background === true) {
    return { ok: false, reason: "Already a background session." };
  }
  if (session.projectPath === undefined) {
    return { ok: false, reason: "The project folder is unknown." };
  }
  if (!deps.readsTranscripts()) {
    return {
      ok: false,
      reason: "Finding the chat's plan needs transcript reading (history).",
    };
  }
  if (!deps.hasShipCommand(session.projectPath)) {
    return { ok: false, reason: "No /ship-feature command found." };
  }
  // Checked here, not only in `runPlan`: a click on a chat with no plan
  // would replace its row with a starting one, then put the chat back.
  if (session.planFile === undefined) {
    return {
      ok: false,
      reason: "No plan in this chat: make one in plan mode first.",
    };
  }
  return { ok: true };
};

/**
 * Finds the chat's plan (the path plan mode recorded, never its content),
 * checks it and `/ship-feature`, and starts a fresh background session that
 * ships it. A job already running under the same name is not started
 * again. A launch that fails or times out is checked against
 * `claude agents` first: it may have started anyway, and a retry would
 * start it twice. Resolves to `started`, `running` (a job of that name was
 * already live, so nothing started now) or `failed`.
 */
const runPlan = async (
  session: AgentSession,
  mode: BackgroundMode,
  deps: BackgroundDeps
): Promise<PlanRun> => {
  const { projectPath } = session;
  if (projectPath === undefined) {
    return "failed";
  }
  const file = await deps.transcripts.find(session.sessionId, projectPath);
  const meta =
    file === undefined
      ? undefined
      : await deps.transcripts.meta(file, { looks: 1 });
  if (meta?.planFile === undefined) {
    void vscode.window.showWarningMessage(
      "No plan found in this chat. Make one in plan mode first."
    );
    return "failed";
  }
  const planFile = await checkPlanFile(deps.configDir, meta.planFile);
  if (planFile === undefined) {
    void vscode.window.showErrorMessage(
      "The chat's plan is not a plain plan file in the Claude Code plans folder, so it was not run."
    );
    return "failed";
  }
  if (!(await hasShipFeature(deps.configDir, projectPath))) {
    void vscode.window.showErrorMessage(
      "No /ship-feature command found in ~/.claude/commands or the project's .claude/commands."
    );
    return "failed";
  }
  const name = jobName(session);
  const claudePath = readClaudePath();
  const before = await runAgentsCli(claudePath);
  const running = before.ok
    ? before.entries.find(
        (entry) =>
          entry.kind === "background" &&
          entry.name === name &&
          isLiveEntry(entry)
      )
    : undefined;
  if (running !== undefined) {
    void vscode.window.showInformationMessage(
      "This chat's plan is already running in the background. Click its row in the dashboard to attach."
    );
    return "running";
  }
  // `startedAt` is in milliseconds; a second of slack for clock rounding.
  const clickedAt = Date.now() - 1000;
  const result = await runPlanInBackground(
    claudePath,
    projectPath,
    planRunArgs(name, planFile, mode)
  );
  if (!result.ok) {
    const cli = await runAgentsCli(claudePath);
    const started =
      cli.ok &&
      cli.entries.some(
        (entry) =>
          entry.kind === "background" &&
          entry.name === name &&
          (entry.startedAt ?? 0) >= clickedAt
      );
    if (!started) {
      // The CLI refuses bypass as root, and a policy can turn it off.
      const hint =
        mode === "bypassPermissions" && !result.timedOut
          ? " Claude Code refuses bypass permissions as root or when a policy turns it off: set agentSituationRoom.background.permissionMode to auto."
          : "";
      void vscode.window.showErrorMessage(`${result.error}${hint}`);
      return "failed";
    }
  }
  const id =
    result.ok && result.shortId !== undefined ? ` (${result.shortId})` : "";
  void vscode.window.showInformationMessage(
    `The plan is shipping in the background${id}. Its row replaces this chat in the dashboard: click it to attach, and answer there when it asks.`
  );
  return "started";
};

/** `claude stop`: the job ends, its conversation is kept for `attach`.
 * Resolves to whether it stopped. */
const stop = async (session: AgentSession): Promise<boolean> => {
  const result = await runStop(readClaudePath(), stopArgs(session.sessionId));
  if (result.ok) {
    void vscode.window.showInformationMessage(
      "Stopped and moved to Done. Its conversation is kept: click its row to attach and resume."
    );
    return true;
  }
  void vscode.window.showErrorMessage(result.error);
  return false;
};

const createBackgroundActions = (deps: BackgroundDeps) => ({
  attach,
  canRunPlan: (session: AgentSession) => canRunPlan(session, deps),
  runPlan: (session: AgentSession, mode: BackgroundMode) =>
    runPlan(session, mode, deps),
  stop,
  sendMessage: sendJobMessage,
  jobTitle: jobName,
});

const watchFiles = (configDir: string, folder: string, glob: string) =>
  vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(join(configDir, folder)), glob)
  );

/**
 * Change events from Claude Code's own files let the dashboard refresh right
 * away. Nothing is read here: `claude agents --json` stays the only source of
 * status, so these are only triggers, and the regular poll still covers them.
 *
 * - Transcripts (`projects/<dir>/<id>.jsonl`) get a line when a reply
 *   finishes or a tool runs. A new transcript also drops the cached directory
 *   scan, so a new chat shows up without waiting for the rescan.
 * - Live state (`sessions/<pid>.json`) is rewritten the moment a session
 *   turns busy, idle or waiting, which the transcript misses: the tool call
 *   is written before its permission prompt shows, and the result only after
 *   the tool finishes. `*.json` leaves out the `*.key` files there.
 */
const watchActivity = (
  configDir: string,
  onActivity: (kind: ActivityKind) => void,
  onCreate: () => void
) => {
  const transcripts = watchFiles(configDir, "projects", "*/*.jsonl");
  const liveState = watchFiles(configDir, "sessions", "*.json");
  const onContent = () => {
    onActivity("content");
  };
  const onState = () => {
    onActivity("state");
  };
  const subscriptions = [
    transcripts,
    transcripts.onDidCreate(() => {
      onCreate();
      onContent();
    }),
    transcripts.onDidChange(onContent),
    transcripts.onDidDelete(onContent),
    liveState,
    liveState.onDidCreate(onState),
    liveState.onDidChange(onState),
    liveState.onDidDelete(onState),
  ];
  return {
    dispose: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    },
  };
};

const createClaudeCodeAdapter = (
  settings: AdapterSettings,
  host: AdapterHost
): AgentAdapter => {
  const configDir = resolveConfigDir();
  const transcripts = createTranscriptReader({ configDir });
  const approvals = createApprovals({
    configDir,
    extensionUri: host.extensionUri,
    storageUri: host.storageUri,
    state: host.state,
    log: host.log,
  });
  host.subscriptions.push(approvals);
  let shipFolders = new Set<string>();
  return {
    watch: (onActivity) =>
      watchActivity(configDir, onActivity, transcripts.invalidate),
    id: PROVIDER_ID,
    displayName: "Claude Code",
    listSessions: async (remembered) => {
      const { historyEnabled, historyDays } = settings();
      const readStart = Date.now();
      const snapshot = await collectClaudeSessions(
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
      shipFolders = await foldersWithShipFeature(
        configDir,
        snapshot.sessions.flatMap(({ projectPath }) => projectPath ?? [])
      );
      if (snapshot.error === undefined) {
        const live = new Map(
          snapshot.sessions
            .filter((session) => session.live)
            .map((session) => [session.sessionId, session.status])
        );
        approvals.prune((id) => live.get(id), readStart);
      }
      return snapshot;
    },
    canOpen,
    open,
    openFolder,
    newChat,
    terminal: createTerminalActions(host.subscriptions),
    background: createBackgroundActions({
      configDir,
      transcripts,
      readsTranscripts: () => settings().historyEnabled,
      hasShipCommand: (projectPath) => shipFolders.has(projectPath),
    }),
    approvals: approvals.approvals,
  };
};

export { createClaudeCodeAdapter };
