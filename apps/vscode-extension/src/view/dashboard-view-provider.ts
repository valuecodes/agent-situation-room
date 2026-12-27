import * as vscode from "vscode";

import { bucketOf, recapOf, sectionOf } from "~/core/sections";
import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import {
  answerApproval,
  openApprovalPlan,
  planNotOpened,
  rowApprovalOf,
} from "~/view/approval-actions";
import { renderHtml } from "~/view/dashboard-html";
import { canMessage } from "~/view/message-rules";
import { parseWebviewMessage } from "~/view/messages";
import type {
  DashboardState,
  HostMessage,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import { modeOf, pickMode } from "~/view/mode-picker";
import { rowContext, statusSinceOf } from "~/view/row-details";
import { sendRowMessage } from "~/view/send-message";
import { shipPlan } from "~/view/ship-plan";
import type { StartingJob } from "~/view/ship-plan";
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
  /** Rows with a message being sent. */
  sending: ReadonlySet<string>;
};

const STOP_CONFIRM = "Stop Job";
/** Only a background job that is still working or blocked can be stopped. */
const canStop = (session: AgentSession, adapter: AgentAdapter | undefined) =>
  adapter?.background !== undefined &&
  session.background === true &&
  session.jobRunning === true;

/** A chat this window cannot open in the chat panel (another folder, or no
 * Claude Code extension) resumes in a terminal here instead. */
const canResumeHere = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
) =>
  adapter !== undefined &&
  adapter.canOpen(session).kind !== "chat" &&
  adapter.terminal?.canResume(session).ok === true;

/** A chat that is not running resumes in a terminal here in a mode you
 * pick, from any folder. A running one changes mode only in the chat, and a
 * background job keeps its saved mode. */
const canResumeInMode = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
) =>
  !session.live &&
  session.background !== true &&
  adapter?.terminal?.canResume(session).ok === true;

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
    canResumeHere: canResumeHere(session, adapter),
    canMessage: canMessage(session, adapter),
    sending: marks.sending.has(session.key),
    canResumeInMode: canResumeInMode(session, adapter),
    manuallyCompleted: marks.manual.has(session.key),
    open: check.kind,
    openReason: check.kind === "chat" ? undefined : check.reason,
    statusSince: statusSinceOf(session, marks.since),
    preview: session.preview,
    questions: session.questions,
    context: rowContext(session.context, marks.contextWindow),
    permissionMode: session.permissionMode,
    approval: rowApprovalOf(session, adapter),
  };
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
  canResumeHere: false,
  canMessage: false,
  sending: false,
  canResumeInMode: false,
  manuallyCompleted: false,
  open: "none",
  openReason: STARTING_NOTE,
  bucket: "running",
  section: sectionOf("running", false),
  placeholder: true,
});

const createDashboardViewProvider = (options: ProviderOptions) => {
  const { store, adapters } = options;
  let view: vscode.WebviewView | undefined;
  /** Chats whose plan is being started right now. */
  const running = new Set<string>();
  /** Jobs with a Stop dialog or `claude stop` in flight. */
  const stopping = new Set<string>();
  /** Rows with a message being sent. */
  const sending = new Set<string>();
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
      sending,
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

  const shipDeps = { store, running, starting, refresh: options.refresh };
  const sendDeps = {
    store,
    sending,
    stopping,
    show: update,
    sent: (key: string) => {
      const message: HostMessage = { type: "messageSent", key };
      void view?.webview.postMessage(message);
    },
    refresh: options.refresh,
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
      case "resumeTerminal": {
        if (canResumeHere(session, adapter)) {
          adapter.terminal?.resume(session);
        }
        return;
      }
      case "resumeInMode": {
        if (!canResumeInMode(session, adapter)) {
          return;
        }
        const choice = await pickMode({
          title: `Resume "${session.title}" in a terminal tab`,
          keepLabel: "Keep its mode",
          keepDetail: "The mode it last ran in",
          current: session.permissionMode,
        });
        // Read again: it may have started running while the picker was open.
        const current = store.find(session.key);
        if (choice !== undefined && current !== undefined) {
          if (canResumeInMode(current, adapter)) {
            adapter.terminal?.resume(current, modeOf(choice));
          } else {
            void vscode.window.showInformationMessage(
              `"${current.title}" started running, so it was not resumed. Change its mode in the chat with Shift+Tab.`
            );
          }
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
        await shipPlan(shipDeps, session, adapter);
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
          stopping.has(session.key) ||
          sending.has(session.key)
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
      case "sendMessage": {
        await sendRowMessage(sendDeps, session, adapter, message.text);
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
      case "openPlan": {
        if (!(await openApprovalPlan(session, adapter, message.id))) {
          void vscode.window.showInformationMessage(planNotOpened(session));
        }
        return;
      }
      case "shipPlan": {
        await shipPlan(shipDeps, session, adapter, message.id);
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
