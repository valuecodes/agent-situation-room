import * as vscode from "vscode";

import {
  chatTabLabel,
  isChatViewType,
  pickByLabel,
} from "~/adapters/claude-code/chat-tabs";
import { createTabTracker } from "~/core/tab-tracker";
import type { AgentSession, CloseChatResult } from "~/core/types";

// Closes a conversation's Claude Code chat tab on Done. Claude Code offers no
// close interface and its tabs carry no session ID, so a tab is identified
// by VS Code's tab API: the tab with the chat's label that appeared or gained
// focus right after the dashboard opened that chat (it stays identified after
// a rename), or else the only chat tab with that label, when no other listed
// conversation would carry the same label.

const isChatTab = (tab: vscode.Tab): boolean =>
  tab.input instanceof vscode.TabInputWebview &&
  isChatViewType(tab.input.viewType);

const chatTabs = (): vscode.Tab[] =>
  vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(isChatTab);

const focusedTab = (): vscode.Tab | undefined =>
  vscode.window.tabGroups.activeTabGroup.activeTab;

/** False when the tab was already gone or VS Code refused to close it. */
const closeTab = async (tab: vscode.Tab): Promise<boolean> => {
  try {
    return await vscode.window.tabGroups.close(tab, true);
  } catch {
    return false;
  }
};

const createChatTabCloser = () => {
  const tracker = createTabTracker<vscode.Tab>();
  let lastFocused = focusedTab();

  // A chat tab that gains focus is the one just opened; one opened in the
  // background counts too.
  const onTabsChange = (opened: readonly vscode.Tab[]) => {
    const tab = focusedTab();
    const focusMoved = tab !== lastFocused;
    lastFocused = tab;
    if (tab !== undefined && focusMoved && isChatTab(tab)) {
      tracker.observe(tab);
      return;
    }
    const openedChat = opened.find(isChatTab);
    if (openedChat !== undefined) {
      tracker.observe(openedChat);
    }
  };

  const subscriptions = [
    vscode.window.tabGroups.onDidChangeTabs(({ opened, closed }) => {
      for (const tab of closed) {
        tracker.forget(tab);
      }
      onTabsChange(opened);
    }),
    // Focusing a tab in another group changes only the active group.
    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      onTabsChange([]);
    }),
  ];

  /** Called just before the dashboard opens this session's chat. */
  const willOpen = (session: AgentSession) => {
    const label = chatTabLabel(session.title);
    if (label === undefined) {
      return;
    }
    // A focused chat tab with this label may be this chat (opening it moves
    // nothing) or another with the same title: neither can be told apart, so
    // leave it to the title match on Done.
    const tab = focusedTab();
    if (tab !== undefined && isChatTab(tab) && tab.label === label) {
      return;
    }
    tracker.expect(session.key, (candidate) => candidate.label === label);
  };

  /** `sessions` are all listed conversations, to rule out shared labels. */
  const closeChat = async (
    session: AgentSession,
    sessions: readonly AgentSession[]
  ): Promise<CloseChatResult> => {
    const tabs = chatTabs();
    const tracked = tracker.get(session.key);
    if (tracked !== undefined && tabs.includes(tracked)) {
      return (await closeTab(tracked)) ? "tracked" : "none";
    }
    // A label shared with another listed conversation identifies nothing.
    const label = chatTabLabel(session.title);
    const shared = sessions.some(
      (other) =>
        other.key !== session.key && chatTabLabel(other.title) === label
    );
    if (shared) {
      return "none";
    }
    // Tabs known to show another conversation are never matched by title.
    const candidates = tabs.filter((tab) => {
      const key = tracker.keyOf(tab);
      return key === undefined || key === session.key;
    });
    const match = pickByLabel(candidates, label);
    if (match === undefined) {
      return "none";
    }
    return (await closeTab(match)) ? "title" : "none";
  };

  return {
    willOpen,
    closeChat,
    dispose: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    },
  };
};

export { createChatTabCloser };
