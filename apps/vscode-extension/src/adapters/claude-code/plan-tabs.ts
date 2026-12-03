import { basename } from "node:path";
import * as vscode from "vscode";

import {
  isPlanPreviewTab,
  onlyClaudePlanTab,
} from "~/adapters/claude-code/plan-tab-match";
import type { TabLike } from "~/adapters/claude-code/plan-tab-match";
import type { PendingApproval } from "~/core/types";

// The editor tabs of a plan waiting for approval: bring Claude Code's own plan
// tab to the front for Open Plan (or open a Markdown preview of the plan), and
// close the plan's tabs once it is approved from the dashboard.
//
// Claude Code's tab is known only by its title, so it is used only when no
// other waiting plan has the same title (`titleShared`): another chat's plan
// is never shown or closed in its place.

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

/** Claude Code's own tab for the plan, when it can only be this plan's. */
const claudePlanTab = (approval: PendingApproval, titleShared: boolean) =>
  approval.planTabTitle === undefined || titleShared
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
const revealClaudePlanTab = async (
  approval: PendingApproval,
  titleShared: boolean
) => {
  const tab = claudePlanTab(approval, titleShared)?.tab;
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

/** The preview the dashboard opened for an approval: its label and column. */
type OpenedPreview = { label: string; column: vscode.ViewColumn };

/** Previews opened by Open Plan, by approval id. Only these are closed. */
const openedPreviews = new Map<string, OpenedPreview>();
/** More than any real use; the oldest is forgotten beyond it. */
const MAX_TRACKED = 20;

/**
 * Opens a Markdown preview of the (already checked) plan file and remembers
 * the tab it opened for approval `id`, so approving closes that tab only.
 */
const openPlanPreview = async (id: string, file: string) => {
  const uri = vscode.Uri.file(file);
  try {
    await vscode.commands.executeCommand("markdown.showPreview", uri);
  } catch {
    await vscode.commands.executeCommand("vscode.open", uri);
    return;
  }
  const group = vscode.window.tabGroups.activeTabGroup;
  const active = group.activeTab;
  const opened = allTabs().find((found) => found.tab === active);
  if (opened !== undefined && isPlanPreviewTab(opened, basename(file))) {
    openedPreviews.delete(id);
    openedPreviews.set(id, { label: opened.label, column: group.viewColumn });
    if (openedPreviews.size > MAX_TRACKED) {
      const [oldest] = openedPreviews.keys();
      if (oldest !== undefined) {
        openedPreviews.delete(oldest);
      }
    }
  }
};

/** The preview Open Plan opened for this approval, if still open. */
const ownPreviewTab = (approval: PendingApproval) => {
  const opened = openedPreviews.get(approval.id);
  openedPreviews.delete(approval.id);
  const { planFile } = approval;
  if (opened === undefined || planFile === undefined) {
    return undefined;
  }
  return allTabs().find(
    (found) =>
      found.tab.group.viewColumn === opened.column &&
      found.label === opened.label &&
      isPlanPreviewTab(found, basename(planFile))
  );
};

/**
 * Closes the approved plan's tabs: Claude Code's own (when it can only be
 * this plan's) and the preview Open Plan opened for it.
 */
const closePlanTabs = async (
  approval: PendingApproval,
  titleShared: boolean
) => {
  const tabs = [claudePlanTab(approval, titleShared), ownPreviewTab(approval)]
    .filter((found) => found !== undefined)
    .map((found) => found.tab);
  if (tabs.length > 0) {
    await vscode.window.tabGroups.close(tabs).then(
      () => undefined,
      () => undefined
    );
  }
};

export { closePlanTabs, openPlanPreview, revealClaudePlanTab };
