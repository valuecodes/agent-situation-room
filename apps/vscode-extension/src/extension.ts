import * as vscode from "vscode";

import { createClaudeCodeAdapter } from "~/adapters/claude-code/claude-code-adapter";
import { createPoller } from "~/core/poller";
import { createSessionStore } from "~/core/session-store";
import { readSettings, SECTION } from "~/settings";
import {
  createDashboardViewProvider,
  VIEW_ID,
} from "~/view/dashboard-view-provider";
import { addToWindowAndOpen, resumePendingOpen } from "~/view/open-handoff";

const HIDDEN_POLL_MS = 30_000;

const activate = (context: vscode.ExtensionContext) => {
  // Logs only counts and error kinds, never CLI output or transcript content.
  const output = vscode.window.createOutputChannel("Agent Situation Room", {
    log: true,
  });
  const log = (message: string) => {
    output.info(message);
  };
  const adapters = [createClaudeCodeAdapter(readSettings)];
  const store = createSessionStore({
    adapters,
    storage: context.globalState,
    historyDays: () => readSettings().historyDays,
    log: (message) => {
      output.debug(message);
    },
  });

  // Polls only once the view exists: on the interval while visible, and while
  // hidden only if `pollWhenHidden` is on (to keep the badge current). Showing
  // the view again refreshes immediately.
  const pollDelay = () => {
    if (!dashboard.exists()) {
      return undefined;
    }
    const settings = readSettings();
    if (dashboard.isVisible()) {
      return settings.pollSeconds * 1000;
    }
    return settings.pollWhenHidden ? HIDDEN_POLL_MS : undefined;
  };
  const poller = createPoller(() => store.refresh(), pollDelay);

  const dashboard = createDashboardViewProvider({
    extensionUri: context.extensionUri,
    store,
    adapters,
    onViewChange: () => {
      if (dashboard.isVisible()) {
        poller.kick();
      } else {
        poller.reschedule();
      }
    },
    refresh: () => {
      poller.kick();
    },
    addToWindow: (session) =>
      addToWindowAndOpen(context.globalState, session, log),
  });

  // A chat left by Add to Window: opened once its folder is in this window,
  // either right after the folders change or after the window reloads.
  const resumePending = () => {
    resumePendingOpen(context.globalState, adapters, log).catch(() => {
      output.warn("Could not open the chat after adding its folder.");
    });
  };
  resumePending();

  const storeListener = store.onChange(() => {
    dashboard.update();
  });

  // Agent activity refreshes within about two seconds (throttled), so the
  // regular interval is only a fallback. Hidden views follow `pollWhenHidden`.
  const onActivity = () => {
    if (
      dashboard.exists() &&
      (dashboard.isVisible() || readSettings().pollWhenHidden)
    ) {
      poller.soon();
    }
  };
  const watchers = adapters.flatMap((adapter) =>
    adapter.watch === undefined ? [] : [adapter.watch(onActivity)]
  );

  context.subscriptions.push(
    output,
    { dispose: () => poller.dispose() },
    { dispose: () => storeListener.dispose() },
    ...watchers,
    vscode.window.registerWebviewViewProvider(VIEW_ID, dashboard.provider),
    vscode.commands.registerCommand("agentSituationRoom.refresh", () => {
      poller.kick();
    }),
    vscode.commands.registerCommand("agentSituationRoom.show", () =>
      vscode.commands.executeCommand(`${VIEW_ID}.focus`)
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SECTION)) {
        poller.kick();
      }
    }),
    // Which sessions can be opened depends on the open folders and on the
    // Claude Code extension being installed.
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      dashboard.update();
      resumePending();
    }),
    vscode.extensions.onDidChange(() => {
      dashboard.update();
    })
  );
};

const deactivate = () => undefined;

export { activate, deactivate };
