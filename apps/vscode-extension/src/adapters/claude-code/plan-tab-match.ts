// Which editor tabs show a given plan: Claude Code's own plan tab (a webview
// it opens next to the chat while a plan waits, titled by the plan's heading)
// and the Markdown preview the dashboard's Open Plan opens. Plain TS, so the
// matching is tested without VS Code.

type TabLike = {
  /** A webview tab's view type (VS Code prefixes it); none for other tabs. */
  viewType?: string;
  label: string;
};

const CLAUDE_PLAN_VIEW = "claudePlanPreview";
const MARKDOWN_PREVIEW_VIEW = "markdown.preview";

const isClaudePlanTab = (tab: TabLike, title: string) =>
  tab.viewType?.endsWith(CLAUDE_PLAN_VIEW) === true && tab.label === title;

/** The Markdown preview of the plan file named `fileName`. */
const isPlanPreviewTab = (tab: TabLike, fileName: string) =>
  tab.viewType?.endsWith(MARKDOWN_PREVIEW_VIEW) === true &&
  tab.label === `Preview ${fileName}`;

/**
 * The one Claude Code plan tab with this title. Two chats can wait on plans
 * with the same title (or the default one): then none is picked, so another
 * chat's plan is never shown or closed in its place.
 */
const onlyClaudePlanTab = <T extends TabLike>(tabs: T[], title: string) => {
  const found = tabs.filter((tab) => isClaudePlanTab(tab, title));
  return found.length === 1 ? found[0] : undefined;
};

export type { TabLike };
export { isPlanPreviewTab, onlyClaudePlanTab };
