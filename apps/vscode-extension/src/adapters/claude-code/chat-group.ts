// Which editor group chats open in: the one that already holds a chat, so
// every chat is a tab in one group instead of a column of its own. Plain TS,
// so the choice is tested without VS Code.

type ChatTabLike = {
  /** A webview tab's view type (VS Code prefixes it); none for other tabs. */
  viewType?: string;
  /** A terminal in the editor area. */
  terminal: boolean;
};

type ChatGroupLike = {
  viewColumn: number;
  isActive: boolean;
  tabs: ChatTabLike[];
};

/** Claude Code's chat panel, when it opens as an editor tab. */
const CLAUDE_CHAT_VIEW = "claudeVSCodePanel";

/** A chat: Claude Code's chat tab, or a terminal in the editor area (chat
 * terminals open there; the panel's terminals have no tab). */
const isChatTab = (tab: ChatTabLike) =>
  tab.terminal || tab.viewType?.endsWith(CLAUDE_CHAT_VIEW) === true;

/**
 * The column of the group that holds a chat: the active group if it does,
 * else the first one. None when no group holds a chat.
 */
const chatGroupColumn = (groups: ChatGroupLike[]) => {
  const withChat = groups.filter((group) => group.tabs.some(isChatTab));
  return (withChat.find((group) => group.isActive) ?? withChat[0])?.viewColumn;
};

export type { ChatGroupLike };
export { chatGroupColumn };
