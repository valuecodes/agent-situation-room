import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

import { bucketOf, recapOf, sectionOf } from "~/core/sections";
import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { parseWebviewMessage } from "~/view/messages";
import type {
  DashboardState,
  HostMessage,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import { snoozeOptions } from "~/view/snooze-options";

type ProviderOptions = {
  extensionUri: vscode.Uri;
  store: SessionStore;
  adapters: AgentAdapter[];
  /** Called when the view appears, becomes visible/hidden or is disposed. */
  onViewChange: () => void;
  refresh: () => void;
  /** Leaves a note so the new window opens this chat once it starts. */
  beforeOpenFolder: (session: AgentSession) => Promise<void>;
  /** Whether Done also closes the conversation's chat tab. */
  closeChatOnDone: () => boolean;
  log: (message: string) => void;
};

const VIEW_ID = "agentSituationRoom.dashboard";

type RowMarks = {
  manual: ReadonlySet<string>;
  pins: ReadonlyMap<string, number>;
  snoozes: ReadonlyMap<string, number>;
  now: number;
};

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
    manuallyCompleted: marks.manual.has(session.key),
    open: check.kind,
    openReason: check.kind === "chat" ? undefined : check.reason,
  };
};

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

  const adapterFor = (session: AgentSession) =>
    adapters.find((adapter) => adapter.id === session.providerId);

  const buildState = (): DashboardState => {
    const snapshot = store.snapshot();
    const marks = { ...snapshot, now: Date.now() };
    const rows = snapshot.sessions.map((session) =>
      toRow(session, adapterFor(session), marks)
    );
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
        if (adapter.closeChat === undefined || !options.closeChatOnDone()) {
          await store.markCompleted(session.key);
          return;
        }
        // Closing a running chat would stop its turn, so read the live status
        // again first, before the Done mark hides it behind "completed". When
        // it cannot be read, leave the chat open.
        await store.refresh();
        const fresh = store.find(session.key);
        const { sessions, errors } = store.snapshot();
        await store.markCompleted(session.key);
        if (fresh === undefined || fresh.status === "in-progress") {
          options.log("Done: chat is running or gone, left open.");
        } else if (errors.length > 0) {
          options.log("Done: live status unavailable, left the chat open.");
        } else {
          const result = await adapter.closeChat(fresh, sessions);
          options.log(
            result === "none"
              ? "Done: no chat tab identified, left open."
              : `Done: closed the chat tab (${result === "tracked" ? "opened from the dashboard" : "matched by title"}).`
          );
        }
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
