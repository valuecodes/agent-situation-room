// How Claude Code's chat editor tabs look to other extensions. None of this is
// a documented interface: VS Code tabs carry no session ID, only a webview
// type and a label. It is used only to close a chat tab on Done, and every
// mismatch means "do nothing".

/** The webview type of a Claude Code chat panel. */
const CHAT_VIEW_TYPE = "claudeVSCodePanel";

/** Claude Code's label for a chat without a title. */
const DEFAULT_LABEL = "Claude Code";
const MAX_LABEL_LENGTH = 25;

/** VS Code may report the type with a prefix (`mainThreadWebview-…`). */
const isChatViewType = (viewType: string): boolean =>
  viewType === CHAT_VIEW_TYPE || viewType.endsWith(`-${CHAT_VIEW_TYPE}`);

/**
 * The label Claude Code gives a chat tab for this title, or undefined when it
 * would be the shared default label (and so identifies nothing).
 */
const chatTabLabel = (title: string): string | undefined => {
  if (title.length === 0 || title === DEFAULT_LABEL) {
    return undefined;
  }
  return title.length > MAX_LABEL_LENGTH
    ? `${title.slice(0, MAX_LABEL_LENGTH - 1)}…`
    : title;
};

/** The one item with the expected label; none when zero or several match. */
const pickByLabel = <T extends { label: string }>(
  items: readonly T[],
  label: string | undefined
): T | undefined => {
  if (label === undefined) {
    return undefined;
  }
  const matches = items.filter((item) => item.label === label);
  return matches.length === 1 ? matches[0] : undefined;
};

export { chatTabLabel, isChatViewType, pickByLabel };
