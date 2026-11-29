import * as vscode from "vscode";

import { createClaudeCodeAdapter } from "~/adapters/claude-code/claude-code-adapter";
import { createPoller } from "~/core/poller";
import { createSessionStore } from "~/core/session-store";
import {
  createDashboardViewProvider,
  VIEW_ID,
} from "~/view/dashboard-view-provider";

const HIDDEN_POLL_MS = 30_000;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

const readSettings = () => {
  const config = vscode.workspace.getConfiguration("agentSituationRoom");
  return {
    historyEnabled: config.get<boolean>("history.enabled", false),
    historyDays: clamp(config.get<number>("historyDays", 7), 1, 90),
    pollSeconds: clamp(config.get<number>("pollIntervalSeconds", 5), 2, 300),
    pollWhenHidden: config.get<boolean>("pollWhenHidden", true),
  };
};

const activate = (context: vscode.ExtensionContext) => {
  // Logs only counts and error kinds, never CLI output or transcript content.
  const output = vscode.window.createOutputChannel("Agent Situation Room", {
    log: true,
  });
  const adapters = [createClaudeCodeAdapter(readSettings)];
  const store = createSessionStore({
    adapters,
    storage: context.globalState,
    historyDays: () => readSettings().historyDays,
    log: (message) => {
      output.debug(message);
    },
  });

  // Polls only once the view exists: fast while visible, slowly while hidden
  // (to keep the badge current) unless that is turned off.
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
  });

  const storeListener = store.onChange(() => {
    dashboard.update();
  });

  context.subscriptions.push(
    output,
    { dispose: () => poller.dispose() },
    { dispose: () => storeListener.dispose() },
    vscode.window.registerWebviewViewProvider(VIEW_ID, dashboard.provider),
    vscode.commands.registerCommand("agentSituationRoom.refresh", () => {
      poller.kick();
    }),
    vscode.commands.registerCommand("agentSituationRoom.show", () =>
      vscode.commands.executeCommand(`${VIEW_ID}.focus`)
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("agentSituationRoom")) {
        poller.kick();
      }
    }),
    // Which sessions can be opened depends on the open folders and on the
    // Claude Code extension being installed.
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      dashboard.update();
    }),
    vscode.extensions.onDidChange(() => {
      dashboard.update();
    })
  );
};

const deactivate = () => undefined;

export { activate, deactivate };
