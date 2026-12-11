import * as vscode from "vscode";

import { createClaudeCodeAdapter } from "~/adapters/claude-code/claude-code-adapter";
import { createPoller } from "~/core/poller";
import { createSessionStore } from "~/core/session-store";
import type { ActivityKind } from "~/core/types";
import { readSettings, SECTION } from "~/settings";
import {
  createDashboardViewProvider,
  VIEW_ID,
} from "~/view/dashboard-view-provider";
import { startNewChat } from "~/view/new-chat-picker";
import {
  leavePendingOpen,
  resumePendingOpen,
  watchPendingOpen,
} from "~/view/open-handoff";

const HIDDEN_POLL_MS = 30_000;
// Gap after the last refresh for a session state change (a permission prompt,
// a question, busy or idle). About one `claude agents` run, so a burst costs
// one follow-up refresh. Other activity (transcript writes, near constant
// while agents work) keeps the poller's default 2 s gap to save CPU.
const STATE_GAP_MS = 750;

const activate = (context: vscode.ExtensionContext) => {
  // Logs only counts and error kinds, never CLI output or transcript content.
  const output = vscode.window.createOutputChannel("Agent Situation Room", {
    log: true,
  });
  const log = (message: string) => {
    output.info(message);
  };
  const adapters = [
    createClaudeCodeAdapter(readSettings, {
      extensionUri: context.extensionUri,
      storageUri: context.globalStorageUri,
      state: context.globalState,
      log,
      subscriptions: context.subscriptions,
    }),
  ];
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

  // Prompts are taken only by a window that keeps statuses current, so a
  // prompt answered in the chat is let go of within about a second.
  const updateListening = () => {
    const listening =
      dashboard.isVisible() ||
      (dashboard.exists() && readSettings().pollWhenHidden);
    for (const adapter of adapters) {
      adapter.approvals?.setListening(listening);
    }
  };

  const dashboard = createDashboardViewProvider({
    extensionUri: context.extensionUri,
    store,
    adapters,
    onViewChange: () => {
      updateListening();
      // Off until the user agrees: offered once, when the dashboard first
      // opens (it may not report itself visible yet at that moment).
      if (dashboard.exists()) {
        for (const adapter of adapters) {
          void adapter.approvals?.offer();
        }
      }
      if (dashboard.isVisible()) {
        poller.kick();
      } else {
        poller.reschedule();
      }
    },
    refresh: () => {
      poller.kick();
    },
    contextWindow: () => readSettings().contextWindow,
    beforeOpenFolder: (session) =>
      leavePendingOpen(context.globalStorageUri, session, log),
  });

  // A chat left for this window by Open Project in another one: checked at
  // startup (a new window), when a note appears and when this window gains
  // focus (an already open window). One check at a time.
  let resuming = false;
  const resumePending = () => {
    if (resuming) {
      return;
    }
    resuming = true;
    resumePendingOpen(context.globalStorageUri, adapters, log)
      .catch(() => {
        output.warn("Open Project: could not open the chat in this window.");
      })
      .finally(() => {
        resuming = false;
      });
  };
  resumePending();
  const noteWatcher = watchPendingOpen(context.globalStorageUri, resumePending);

  const storeListener = store.onChange(() => {
    dashboard.update();
  });

  // A session state change usually refreshes within about a second (at most
  // one state gap plus one CLI run), other agent activity within about two.
  // The regular interval is only a fallback. Hidden views follow
  // `pollWhenHidden`.
  const onActivity = (kind: ActivityKind) => {
    if (
      dashboard.exists() &&
      (dashboard.isVisible() || readSettings().pollWhenHidden)
    ) {
      poller.soon(kind === "state" ? STATE_GAP_MS : undefined);
    }
  };
  const watchers = adapters.flatMap((adapter) =>
    adapter.watch === undefined ? [] : [adapter.watch(onActivity)]
  );
  // A prompt arriving or going shows at once; the refresh brings its status.
  const approvalListeners = adapters.flatMap((adapter) =>
    adapter.approvals === undefined
      ? []
      : [
          adapter.approvals.onChange(() => {
            dashboard.update();
            onActivity("state");
          }),
        ]
  );
  const withApprovals = () =>
    adapters.find((adapter) => adapter.approvals !== undefined)?.approvals;

  context.subscriptions.push(
    output,
    { dispose: () => poller.dispose() },
    { dispose: () => storeListener.dispose() },
    ...watchers,
    ...approvalListeners,
    noteWatcher,
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        resumePending();
      }
    }),
    vscode.window.registerWebviewViewProvider(VIEW_ID, dashboard.provider),
    vscode.commands.registerCommand("agentSituationRoom.refresh", () => {
      poller.kick();
    }),
    vscode.commands.registerCommand("agentSituationRoom.show", () =>
      vscode.commands.executeCommand(`${VIEW_ID}.focus`)
    ),
    // A new chat is listed once its first message creates a transcript; the
    // transcript watcher picks that up.
    vscode.commands.registerCommand("agentSituationRoom.newChat", async () => {
      const adapter = adapters.find(
        (candidate) =>
          candidate.newChat !== undefined || candidate.terminal !== undefined
      );
      if (adapter !== undefined) {
        await startNewChat(adapter, store.snapshot().sessions);
      }
    }),
    vscode.commands.registerCommand(
      "agentSituationRoom.enableApprovals",
      async () => {
        await withApprovals()?.enable();
      }
    ),
    vscode.commands.registerCommand(
      "agentSituationRoom.disableApprovals",
      async () => {
        await withApprovals()?.disable();
      }
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SECTION)) {
        updateListening();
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
