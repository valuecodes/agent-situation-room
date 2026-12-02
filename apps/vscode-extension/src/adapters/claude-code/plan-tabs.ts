import { basename } from "node:path";
import * as vscode from "vscode";

import {
  isPlanPreviewTab,
  onlyClaudePlanTab,
} from "~/adapters/claude-code/plan-tab-match";
import type { TabLike } from "~/adapters/claude-code/plan-tab-match";
import type { PendingApproval } from "~/core/types";

// The editor tabs of a plan waiting for approval: bring Claude Code's own plan
// tab to the front for Open Plan, and close the plan's tabs once it is
// approved from the dashboard.

type PlanTab = TabLike & { tab: vscode.Tab };

const allTabs = (): PlanTab[] =>
  vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .map((tab) => ({
      tab,
      label: tab.label,
      viewType:
        tab.input instanceof vscode.TabInputWebview
          ? tab.input.viewType
          : undefined,
    }));

/** Claude Code's own tab for the plan, when exactly one matches. */
const claudePlanTab = (approval: PendingApproval) =>
  approval.planTabTitle === undefined
    ? undefined
    : onlyClaudePlanTab(allTabs(), approval.planTabTitle);

const GROUPS = [
  "First",
  "Second",
  "Third",
  "Fourth",
  "Fifth",
  "Sixth",
  "Seventh",
  "Eighth",
];
/** `workbench.action.openEditorAtIndex1` to `8` (9 is "last editor"). */
const MAX_INDEX_COMMAND = 8;

/**
 * Brings Claude Code's own plan tab to the front: VS Code has no API to
 * activate another extension's tab, so it focuses its editor group and opens
 * the editor at its position. False when there is no such tab or it is out
 * of the commands' reach.
 */
const revealClaudePlanTab = async (approval: PendingApproval) => {
  const tab = claudePlanTab(approval)?.tab;
  if (tab === undefined) {
    return false;
  }
  const group = GROUPS[tab.group.viewColumn - 1];
  const index = tab.group.tabs.indexOf(tab) + 1;
  if (group === undefined || index < 1 || index > MAX_INDEX_COMMAND) {
    return false;
  }
  try {
    await vscode.commands.executeCommand(
      `workbench.action.focus${group}EditorGroup`
    );
    await vscode.commands.executeCommand(
      `workbench.action.openEditorAtIndex${index}`
    );
    return true;
  } catch {
    return false;
  }
};

/** Closes Claude Code's plan tab and the dashboard's preview of the plan. */
const closePlanTabs = async (approval: PendingApproval) => {
  const claude = claudePlanTab(approval);
  const { planFile } = approval;
  const previews =
    planFile === undefined
      ? []
      : allTabs().filter((tab) => isPlanPreviewTab(tab, basename(planFile)));
  const tabs = (claude === undefined ? previews : [claude, ...previews]).map(
    (found) => found.tab
  );
  if (tabs.length > 0) {
    await vscode.window.tabGroups.close(tabs).then(
      () => undefined,
      () => undefined
    );
  }
};

export { closePlanTabs, revealClaudePlanTab };
