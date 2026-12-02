import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

import { bucketOf, recapOf, sectionOf } from "~/core/sections";
import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { answerApproval, approvalOf } from "~/view/approval-actions";
import { parseWebviewMessage } from "~/view/messages";
import type {
  DashboardState,
  HostMessage,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import { rowContext, statusSinceOf } from "~/view/row-details";
import { snoozeOptions } from "~/view/snooze-options";

type ProviderOptions = {
  extensionUri: vscode.Uri;
  store: SessionStore;
  adapters: AgentAdapter[];
  /** Called when the view appears, becomes visible/hidden or is disposed. */
  onViewChange: () => void;
  refresh: () => void;
  /** The context window size assumed, in tokens. */
  contextWindow: () => number;
  /** Leaves a note so the new window opens this chat once it starts. */
  beforeOpenFolder: (session: AgentSession) => Promise<void>;
};

const VIEW_ID = "agentSituationRoom.dashboard";

type RowMarks = {
  manual: ReadonlySet<string>;
  pins: ReadonlyMap<string, number>;
  snoozes: ReadonlyMap<string, number>;
  since: ReadonlyMap<string, number>;
  now: number;
  /** The context window assumed for every model. */
  contextWindow: number;
};

const RUN_PLAN_CONFIRM = "Run in Background";
const STOP_CONFIRM = "Stop Job";
/** Only a background job that is still working or blocked can be stopped. */
const canStop = (session: AgentSession, adapter: AgentAdapter | undefined) =>
  adapter?.background !== undefined &&
  session.background === true &&
  session.jobRunning === true;

const toRow = (
  session: AgentSession,
  adapter: AgentAdapter | undefined,
  marks: RowMarks
): SessionRow => {
  const check = adapter?.canOpen(session) ?? {
    kind: "none" as const,
    reason: "No adapter for this provider.",
  };
  const pinnedAt = marks.pins.get(session.key);
  const until = marks.snoozes.get(session.key);
  const snoozedUntil =
    until !== undefined && until > marks.now ? until : undefined;
  const bucket = bucketOf(session, snoozedUntil !== undefined);
  const approval = approvalOf(session, adapter);
  return {
    bucket,
    section: sectionOf(bucket, pinnedAt !== undefined),
    pinnedAt,
    snoozedUntil,
    key: session.key,
    provider: adapter?.displayName ?? session.providerId,
    title: session.title,
    projectPath: session.projectPath,
    lastActivity: session.lastActivity,
    status: session.status,
    statusDetail: session.statusDetail,
    live: session.live,
    background: session.background === true,
    // Marked done means its plan already went to a job (or the user settled it).
    canRunPlan:
      !marks.manual.has(session.key) &&
      adapter?.background?.canRunPlan(session).ok === true,
    canStop: canStop(session, adapter),
    manuallyCompleted: marks.manual.has(session.key),
    open: check.kind,
    openReason: check.kind === "chat" ? undefined : check.reason,
    statusSince: statusSinceOf(session, marks.since),
    preview: session.preview,
    context: rowContext(session.context, marks.contextWindow),
    approval:
      approval === undefined
        ? undefined
        : {
            id: approval.id,
            toolName: approval.toolName,
            description: approval.description,
            detail: approval.detail,
            complete: approval.complete,
          },
  };
};

/** A job being started for a chat, shown before `claude agents` lists it. */
type StartingJob = {
  title: string;
  provider: string;
  projectPath?: string;
  since: number;
};

/** How long a starting row waits for its job's own row before it goes. */
const STARTING_TTL_MS = 60_000;
const STARTING_NOTE = "Starting in the background…";

/** Shown at once in the chat's place, so the click feels instant. */
const startingRow = (sourceKey: string, job: StartingJob): SessionRow => ({
  key: `starting:${sourceKey}`,
  provider: job.provider,
  title: job.title,
  projectPath: job.projectPath,
  lastActivity: job.since,
  status: "in-progress",
  live: true,
  background: false,
  canRunPlan: false,
  canStop: false,
  manuallyCompleted: false,
  open: "none",
  openReason: STARTING_NOTE,
  bucket: "running",
  section: sectionOf("running", false),
  placeholder: true,
});

const renderHtml = (webview: vscode.Webview, extensionUri: vscode.Uri) => {
  const nonce = randomBytes(16).toString("base64");
  const script = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "dist", "webview.js")
  );
  const style = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "media", "dashboard.css")
  );
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join("; ");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="stylesheet" href="${style.toString()}" />
    <title>Agent Situation Room</title>
  </head>
  <body>
    <div id="app"></div>
    <script nonce="${nonce}" src="${script.toString()}"></script>
  </body>
</html>`;
};

const createDashboardViewProvider = (options: ProviderOptions) => {
  const { store, adapters } = options;
  let view: vscode.WebviewView | undefined;
  /** Chats whose plan is being started right now. */
  const running = new Set<string>();
  /** Jobs with a Stop dialog or `claude stop` in flight. */
  const stopping = new Set<string>();
  /** Source chat key -> its job, until the job's own row is listed. */
  const starting = new Map<string, StartingJob>();

  const adapterFor = (session: AgentSession) =>
    adapters.find((adapter) => adapter.id === session.providerId);

  const buildState = (): DashboardState => {
    const snapshot = store.snapshot();
    const marks = {
      ...snapshot,
      now: Date.now(),
      contextWindow: options.contextWindow(),
    };
    for (const [key, job] of starting) {
      const listed = snapshot.sessions.some(
        (session) => session.background === true && session.title === job.title
      );
      if (listed || marks.now - job.since > STARTING_TTL_MS) {
        starting.delete(key);
      }
    }
    const rows = [
      ...[...starting].map(([key, job]) => startingRow(key, job)),
      ...snapshot.sessions.map((session) =>
        toRow(session, adapterFor(session), marks)
      ),
    ];
    return {
      rows,
      recap: recapOf(rows.map((row) => row.bucket)),
      currentProject: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      errors: snapshot.errors,
      updatedAt: snapshot.updatedAt,
    };
  };

  /** Posts the latest state and updates the badge, if the view exists. */
  const update = () => {
    if (view === undefined) {
      return;
    }
    const state = buildState();
    const { attention } = state.recap;
    view.badge =
      attention > 0
        ? { value: attention, tooltip: `${attention} need your attention` }
        : undefined;
    const message: HostMessage = { type: "state", state };
    void view.webview.postMessage(message);
  };

  const handle = async (message: WebviewMessage) => {
    if (message.type === "ready") {
      update();
      return;
    }
    if (message.type === "refresh") {
      options.refresh();
      return;
    }
    if (message.type === "reorder") {
      // Both keys must be ones the host itself listed.
      const moved = store.find(message.key);
      const target = store.find(message.target);
      if (moved !== undefined && target !== undefined) {
        await store.reorder(moved.key, target.key, message.place);
      }
      return;
    }
    // Only keys the host itself listed are acted on.
    const session = store.find(message.key);
    const adapter = session === undefined ? undefined : adapterFor(session);
    if (session === undefined || adapter === undefined) {
      return;
    }
    switch (message.type) {
      case "open": {
        if (adapter.canOpen(session).kind === "chat") {
          await adapter.open(session);
        }
        return;
      }
      case "openFolder": {
        if (adapter.canOpen(session).kind === "folder") {
          await options.beforeOpenFolder(session);
          await adapter.openFolder(session);
        }
        return;
      }
      case "markCompleted": {
        await store.markCompleted(session.key);
        return;
      }
      case "reopen": {
        await store.reopen(session.key);
        return;
      }
      case "pin": {
        await store.pin(session.key);
        return;
      }
      case "unpin": {
        await store.unpin(session.key);
        return;
      }
      case "snooze": {
        const choice = await vscode.window.showQuickPick(
          snoozeOptions(Date.now()),
          { title: `Snooze "${session.title}"`, placeHolder: "Snooze until…" }
        );
        if (choice !== undefined) {
          await store.snooze(session.key, choice.until);
        }
        return;
      }
      case "unsnooze": {
        await store.unsnooze(session.key);
        return;
      }
      case "runPlan": {
        const background = adapter.background;
        if (
          running.has(session.key) ||
          store.snapshot().manual.has(session.key) ||
          background?.canRunPlan(session).ok !== true
        ) {
          return;
        }
        // Held from the dialog through the launch, so repeated clicks
        // neither stack dialogs nor start a second job.
        running.add(session.key);
        // A job edits code and pushes from a fresh worktree: never on one
        // stray click.
        const choice = await vscode.window.showWarningMessage(
          `Ship the plan from "${session.title}" in the background?`,
          {
            modal: true,
            detail:
              "Runs /ship-feature with the chat's plan in a new background session (auto permission mode). It makes its own worktree and branch.",
          },
          RUN_PLAN_CONFIRM
        );
        // Marked done while the dialog was open: its plan is settled.
        if (
          choice !== RUN_PLAN_CONFIRM ||
          store.snapshot().manual.has(session.key)
        ) {
          running.delete(session.key);
          return;
        }
        // At once, before the launch: a starting row takes the chat's place
        // (the chat goes to Done; Reopen brings it back). Undone on failure.
        starting.set(session.key, {
          title: background.jobTitle(session),
          provider: adapter.displayName,
          projectPath: session.projectPath,
          since: Date.now(),
        });
        await store.markCompleted(session.key);
        let started = false;
        try {
          started = await background.runPlan(session);
        } finally {
          running.delete(session.key);
          if (!started) {
            starting.delete(session.key);
            await store.reopen(session.key);
          }
        }
        options.refresh();
        return;
      }
      case "attach": {
        if (session.background === true) {
          adapter.background?.attach(session);
        }
        return;
      }
      case "stopJob": {
        const background = adapter.background;
        if (
          background === undefined ||
          !canStop(session, adapter) ||
          stopping.has(session.key)
        ) {
          return;
        }
        stopping.add(session.key);
        try {
          const choice = await vscode.window.showWarningMessage(
            `Stop the background job "${session.title}"?`,
            {
              modal: true,
              detail: "Its conversation is kept: attach to resume it later.",
            },
            STOP_CONFIRM
          );
          // It may have finished while the dialog was open.
          const current = store.find(session.key);
          if (
            choice !== STOP_CONFIRM ||
            current === undefined ||
            !canStop(current, adapter)
          ) {
            return;
          }
          // Stopping it from here settles it, like Done: Reopen undoes it.
          if (await background.stop(current)) {
            await store.markCompleted(current.key);
          }
        } finally {
          stopping.delete(session.key);
        }
        options.refresh();
        return;
      }
      case "answerPermission": {
        // The row showed this very prompt; anything else is left alone.
        if (!answerApproval(session, adapter, message.id, message.decision)) {
          void vscode.window.showInformationMessage(
            `The permission prompt in "${session.title}" was already answered or has changed: check the row again.`
          );
        }
        return;
      }
      default: {
        message satisfies never;
      }
    }
  };

  const provider: vscode.WebviewViewProvider = {
    resolveWebviewView: (webviewView) => {
      view = webviewView;
      const { webview } = webviewView;
      webview.options = {
        enableScripts: true,
        localResourceRoots: [
          vscode.Uri.joinPath(options.extensionUri, "dist"),
          vscode.Uri.joinPath(options.extensionUri, "media"),
        ],
      };
      webview.html = renderHtml(webview, options.extensionUri);
      webview.onDidReceiveMessage((raw: unknown) => {
        const message = parseWebviewMessage(raw);
        if (message !== undefined) {
          handle(message).catch(() => undefined);
        }
      });
      webviewView.onDidChangeVisibility(() => {
        options.onViewChange();
      });
      webviewView.onDidDispose(() => {
        if (view === webviewView) {
          view = undefined;
        }
        options.onViewChange();
      });
      options.onViewChange();
    },
  };

  return {
    provider,
    update,
    /** False before the view is first shown and after it is disposed. */
    isVisible: () => view?.visible === true,
    exists: () => view !== undefined,
  };
};

export { createDashboardViewProvider, VIEW_ID };
