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

const SVG_NS = "http://www.w3.org/2000/svg";

/** Six dots in two columns, the usual drag handle; follows the text color. */
const gripIcon = () => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 8 14");
  svg.setAttribute("width", "8");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  for (const cx of [2, 6]) {
    for (const cy of [2, 7, 12]) {
      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", String(cx));
      dot.setAttribute("cy", String(cy));
      dot.setAttribute("r", "1.25");
      svg.append(dot);
    }
  }
  return svg;
};

/** The drag handle; Alt+Up/Down moves the row from the keyboard. */
const renderGrip = (row: SessionRow) => {
  const grip = el("button", "grip");
  grip.append(gripIcon());
  grip.type = "button";
  grip.draggable = true;
  grip.dataset.key = row.key;
  grip.title = "Drag to reorder (Alt+↑/↓)";
  grip.setAttribute("aria-label", `Reorder "${row.title}" (Alt+Up or Down)`);
  return grip;
};

/** `reorderable` is false while a tile filter hides some rows. */
const renderRow = (row: SessionRow, now: number, reorderable: boolean) => {
  // Colored by its own status; tiles and section headers use the group
  // color (see dashboard.css).
  const item = el("li", `session status-${row.status}`);
  item.dataset.key = row.key;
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
  // The grip gets its own column on the left, centered on the whole row.
  const body = el("div", "body");
  body.append(head, title, meta, renderActions(row));
  if (reorderable) {
    item.append(renderGrip(row));
  }
  item.append(body);
  return item;
};

export { renderRow };
