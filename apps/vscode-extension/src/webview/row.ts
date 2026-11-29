import type { KeyedAction, SessionRow } from "~/view/messages";
import { el } from "~/webview/dom";
import {
  formatRelative,
  formatUntil,
  projectName,
  STATUS_LABELS,
} from "~/webview/format";

const button = (
  label: string,
  action: KeyedAction,
  row: SessionRow,
  secondary = false
) => {
  const node = el("button", secondary ? "secondary" : undefined, label);
  node.type = "button";
  node.dataset.action = action;
  node.dataset.key = row.key;
  return node;
};

const renderActions = (row: SessionRow) => {
  const actions = el("div", "actions");
  if (row.open === "chat") {
    actions.append(button("Open Chat", "open", row));
  } else if (row.open === "folder") {
    const node = button("Open Project", "openFolder", row);
    node.title = row.openReason ?? "";
    actions.append(node);
  } else if (row.openReason !== undefined) {
    // Nothing to open (e.g. no message sent yet): say why instead of
    // showing a button that does nothing.
    actions.append(el("span", "note", row.openReason));
  }
  if (row.manuallyCompleted) {
    actions.append(button("Reopen", "reopen", row, true));
  } else if (row.status !== "completed") {
    actions.append(button("Done", "markCompleted", row, true));
  }
  if (row.snoozedUntil !== undefined) {
    actions.append(button("Wake", "unsnooze", row, true));
  } else if (row.bucket !== "completed") {
    actions.append(button("Snooze", "snooze", row, true));
  }
  actions.append(
    row.pinnedAt === undefined
      ? button("Pin", "pin", row, true)
      : button("Unpin", "unpin", row, true)
  );
  return actions;
};

const renderRow = (row: SessionRow, now: number) => {
  // Colored by group, like its tile and section; the dot's shape shows
  // urgency by status (see dashboard.css).
  const item = el("li", `session group-${row.bucket} status-${row.status}`);
  const head = el("div", "head");
  const badge = el("span", "status", STATUS_LABELS[row.status]);
  badge.title = row.statusDetail ?? STATUS_LABELS[row.status];
  head.append(el("span", "dot"), badge);
  const title = el("div", "title", row.title);
  title.title = `${row.title} (${row.provider})`;
  const meta = el("div", "meta");
  const project = el("span", undefined, projectName(row.projectPath));
  project.title = row.projectPath ?? "Unknown project";
  meta.append(
    project,
    el("span", undefined, formatRelative(row.lastActivity, now))
  );
  if (row.snoozedUntil !== undefined) {
    meta.append(
      el("span", undefined, `Snoozed ${formatUntil(row.snoozedUntil, now)}`)
    );
  }
  if (row.statusDetail !== undefined) {
    meta.append(el("span", undefined, row.statusDetail));
  }
  item.append(head, title, meta, renderActions(row));
  return item;
};

export { renderRow };
