import type { Place } from "~/core/order";
import type { Section } from "~/core/sections";
import type { SessionStatus } from "~/core/types";
import { isKeyedAction } from "~/view/messages";
import type {
  DashboardState,
  ReorderMessage,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import { approvalClick, isInApproval } from "~/webview/approval";
import { createComposer } from "~/webview/compose";
import { el, option } from "~/webview/dom";
import {
  ALL,
  CURRENT,
  filterByProject,
  groupRows,
  projectName,
  projectOptions,
  readViewState,
} from "~/webview/format";
import type { Filters } from "~/webview/format";
import { renderRow } from "~/webview/row";

type SavedState = {
  projectFilter: string;
  collapsed: Section[];
};

type VsCodeApi = {
  postMessage: (message: WebviewMessage) => void;
  getState: () => unknown;
  setState: (state: SavedState) => void;
};

declare const acquireVsCodeApi: () => VsCodeApi;

const api = acquireVsCodeApi();
const saved = readViewState(api.getState());
let { filters } = saved;
const collapsed = new Set<Section>(saved.collapsed);
let state: DashboardState | undefined;
/** The row that gets focus back after the next render (Alt+Up/Down). */
let focusKey: string | undefined;
/** Permission prompts whose long call is shown whole (by prompt id). */
const expandedApprovals = new Set<string>();

const save = () => {
  api.setState({
    projectFilter: filters.project,
    collapsed: [...collapsed],
  });
};

// Skeleton built once, so open dropdowns survive state updates.
const app = document.querySelector("#app") ?? document.body;
const projectSelect = el("select");
projectSelect.setAttribute("aria-label", "Filter by project");
const toolbar = el("div", "toolbar");
toolbar.append(projectSelect);
const errorBox = el("div", "errors");
const sections = el("div", "sections");
app.append(toolbar, errorBox, sections);
const composer = createComposer({
  sections,
  rows: () => state?.rows,
  post: (message) => api.postMessage(message),
  render: () => requestRender(),
});

/** A section header's count badge; a color class gets its tint and dot. */
const countBadge = (text: string, colorClass?: string) =>
  el(
    "span",
    colorClass === undefined ? "section-count" : `section-count ${colorClass}`,
    text
  );

/**
 * Active's counts, most urgent first, each in its rows' status color.
 * Unknown rows are yours to review, like idle ones (see bucketOf).
 */
const ACTIVE_COUNTS: {
  label: string;
  colorClass: string;
  statuses: SessionStatus[];
}[] = [
  {
    label: "permission",
    colorClass: "status-permission",
    statuses: ["permission"],
  },
  { label: "question", colorClass: "status-question", statuses: ["question"] },
  { label: "review", colorClass: "status-idle", statuses: ["idle", "unknown"] },
  {
    label: "running",
    colorClass: "status-in-progress",
    statuses: ["in-progress"],
  },
];

/**
 * Active mixes urgent and calm rows, so it counts each status instead of
 * one total, hiding the ones at 0. Like every header, it counts only its
 * own rows: pinned rows show their status themselves, and the view badge
 * counts them.
 */
const activeCounts = (rows: SessionRow[]) =>
  ACTIVE_COUNTS.flatMap(({ label, colorClass, statuses }) => {
    const count = rows.filter((row) => statuses.includes(row.status)).length;
    return count > 0 ? [countBadge(`${count} ${label}`, colorClass)] : [];
  });

const syncProjectOptions = (
  rows: SessionRow[],
  currentProject: string | undefined
) => {
  const options = projectOptions(rows);
  const wanted = JSON.stringify([currentProject, options]);
  if (projectSelect.dataset.options !== wanted) {
    projectSelect.replaceChildren(
      ...(currentProject === undefined
        ? []
        : [
            option(CURRENT, `Current project (${projectName(currentProject)})`),
          ]),
      option(ALL, "All projects"),
      ...options.map(([value, label]) => option(value, label))
    );
    projectSelect.dataset.options = wanted;
  }
  // Without a folder in this window, "current" falls back to all projects.
  if (filters.project === CURRENT && currentProject === undefined) {
    projectSelect.value = ALL;
    return;
  }
  // Keep a saved project selectable even when it has no sessions right now.
  if (
    filters.project !== ALL &&
    filters.project !== CURRENT &&
    !options.some(([v]) => v === filters.project)
  ) {
    projectSelect.append(option(filters.project, projectName(filters.project)));
    projectSelect.dataset.options = "";
  }
  projectSelect.value = filters.project;
};

const renderSections = (rows: SessionRow[], now: number) => {
  const groups = groupRows(rows);
  sections.replaceChildren(
    ...groups.map((group) => {
      const details = el("details", `section section-${group.section}`);
      details.open = !collapsed.has(group.section);
      details.dataset.section = group.section;
      const summary = el("summary");
      summary.title = group.hint;
      summary.append(
        el("span", "section-label", group.label),
        ...(group.section === "active"
          ? activeCounts(group.rows)
          : [
              countBadge(
                String(group.rows.length),
                group.bucket === undefined ? undefined : `group-${group.bucket}`
              ),
            ])
      );
      const list = el("ul", "sessions");
      const options = {
        // "Current" falls back to all projects without a folder open.
        showProject:
          filters.project === ALL ||
          (filters.project === CURRENT && state?.currentProject === undefined),
        expandedApprovals,
        composer: composer.current(),
      };
      list.append(...group.rows.map((row) => renderRow(row, now, options)));
      details.append(summary, list);
      return details;
    })
  );
  if (groups.length === 0) {
    sections.append(el("p", "empty", "No conversations match."));
  }
};

const render = () => {
  if (state === undefined) {
    sections.replaceChildren(el("p", "empty", "Loading conversations…"));
    return;
  }
  syncProjectOptions(state.rows, state.currentProject);
  errorBox.replaceChildren(
    ...state.errors.map((error) => el("div", "error", error))
  );
  const restoreComposer = composer.beforeRender(state.rows);
  renderSections(
    filterByProject(state.rows, filters.project, state.currentProject),
    Date.now()
  );
  restoreComposer();
  // Keep the keyboard on the row just moved with Alt+Up/Down, unless focus
  // went somewhere else meanwhile (the rebuild leaves it on the body).
  if (focusKey !== undefined) {
    const item = [...sections.querySelectorAll<HTMLElement>("li.session")].find(
      (node) => node.dataset.key === focusKey
    );
    focusKey = undefined;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      // The title when it is a button, else the row's first action.
      item?.querySelector<HTMLElement>("button")?.focus();
    }
  }
};

// Section rebuilds wait while the pointer is down on the list or a row is
// being dragged: replacing the rows then would swallow the click or cancel
// the drag. They run once the interaction ends.
let pointerDown = false;
let dragging: { key: string; item: HTMLElement } | undefined;
let drop: { target: string; place: Place } | undefined;
let pending = false;

const isBusy = () => pointerDown || dragging !== undefined || composer.busy();

const requestRender = () => {
  if (isBusy()) {
    pending = true;
    return;
  }
  render();
};

// Deferred a tick, so a click (after pointerup) or a dragstart (around
// pointercancel) still sees the rows it started on.
const release = () => {
  setTimeout(() => {
    if (pending && !isBusy()) {
      pending = false;
      render();
    }
  }, 0);
};

const reorder = (key: string, target: string, place: Place) => {
  const message: ReorderMessage = { type: "reorder", key, target, place };
  api.postMessage(message);
};

const setFilters = (next: Filters) => {
  filters = next;
  save();
  render();
};

projectSelect.addEventListener("change", () => {
  setFilters({ ...filters, project: projectSelect.value });
});

// `toggle` does not bubble, so listen in the capture phase.
sections.addEventListener(
  "toggle",
  (event) => {
    const details = event.target;
    if (!(details instanceof HTMLDetailsElement)) {
      return;
    }
    const section = details.dataset.section as Section | undefined;
    if (section !== undefined) {
      if (details.open) {
        collapsed.delete(section);
      } else {
        collapsed.add(section);
      }
      save();
    }
  },
  true
);

// A click on a row outside its buttons runs the row's main action (its title
// button), unless it ended a text selection.
const actionTarget = (node: EventTarget | null): HTMLElement | null => {
  if (!(node instanceof Element)) {
    return null;
  }
  const button = node.closest<HTMLElement>("button");
  if (button !== null) {
    return button.dataset.action === undefined ? null : button;
  }
  if (globalThis.getSelection()?.isCollapsed === false || isInApproval(node)) {
    return null;
  }
  return rowOf(node)?.querySelector<HTMLElement>(".title[data-action]") ?? null;
};

sections.addEventListener("click", (event) => {
  if (composer.click(event.target)) {
    return;
  }
  const approval = approvalClick(event.target);
  if (approval?.kind === "toggle") {
    if (!expandedApprovals.delete(approval.id)) {
      expandedApprovals.add(approval.id);
    }
    render();
    return;
  }
  if (approval?.kind === "send") {
    api.postMessage(approval.message);
    return;
  }
  const target = actionTarget(event.target);
  const action = target?.dataset.action;
  const key = target?.dataset.key;
  if (action === undefined || key === undefined || !isKeyedAction(action)) {
    return;
  }
  api.postMessage({ type: action, key });
});

sections.addEventListener("pointerdown", () => {
  pointerDown = true;
});

const pointerReleased = () => {
  if (pointerDown) {
    pointerDown = false;
    release();
  }
};
globalThis.addEventListener("pointerup", pointerReleased);
globalThis.addEventListener("pointercancel", pointerReleased);
// A release outside the view never reaches it.
globalThis.addEventListener("blur", pointerReleased);

const rowOf = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("li.session") : null;

const clearDropMarks = () => {
  for (const node of sections.querySelectorAll(".drop-before, .drop-after")) {
    node.classList.remove("drop-before", "drop-after");
  }
};

// The whole row drags (the browser starts a drag only once the pointer has
// moved, so a plain click still opens it), and drops only within its own
// section.
sections.addEventListener("dragstart", (event) => {
  const item = rowOf(event.target);
  const key = item?.dataset.key;
  if (
    item === null ||
    !item.draggable ||
    key === undefined ||
    event.dataTransfer === null
  ) {
    return;
  }
  dragging = { key, item };
  drop = undefined;
  event.dataTransfer.effectAllowed = "move";
  // A private type, so dropping into an editor inserts nothing.
  event.dataTransfer.setData("application/x-agent-situation-room-row", key);
  // Hold the row where it was grabbed, not by its corner.
  const box = item.getBoundingClientRect();
  event.dataTransfer.setDragImage(
    item,
    event.clientX - box.left,
    event.clientY - box.top
  );
  item.classList.add("dragging");
});

sections.addEventListener("dragover", (event) => {
  if (dragging === undefined) {
    return;
  }
  clearDropMarks();
  // Anywhere but a row of the same section is no target: forget the last one.
  drop = undefined;
  const item = rowOf(event.target);
  const key = item?.dataset.key;
  if (
    item === null ||
    key === undefined ||
    item.parentElement !== dragging.item.parentElement
  ) {
    return;
  }
  event.preventDefault();
  if (event.dataTransfer !== null) {
    event.dataTransfer.dropEffect = "move";
  }
  if (key === dragging.key) {
    return;
  }
  const box = item.getBoundingClientRect();
  const place: Place =
    event.clientY < box.top + box.height / 2 ? "before" : "after";
  item.classList.add(`drop-${place}`);
  drop = { target: key, place };
});

sections.addEventListener("drop", (event) => {
  if (dragging === undefined) {
    return;
  }
  event.preventDefault();
  // Only onto the row the last dragover marked.
  if (drop !== undefined && rowOf(event.target)?.dataset.key === drop.target) {
    reorder(dragging.key, drop.target, drop.place);
  }
});

sections.addEventListener("dragend", () => {
  clearDropMarks();
  dragging?.item.classList.remove("dragging");
  dragging = undefined;
  drop = undefined;
  release();
});

// Alt+Up/Down on anything focused in a row (its title or an action) moves
// the row past its neighbour in the section.
sections.addEventListener("keydown", (event) => {
  if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) {
    return;
  }
  const item = rowOf(event.target);
  const key = item?.dataset.key;
  if (item === null || !item.draggable || key === undefined) {
    return;
  }
  event.preventDefault();
  const up = event.key === "ArrowUp";
  const sibling = up ? item.previousElementSibling : item.nextElementSibling;
  const target =
    sibling instanceof HTMLElement ? sibling.dataset.key : undefined;
  if (target !== undefined) {
    focusKey = key;
    reorder(key, target, up ? "before" : "after");
  }
});

// Redraw only when something visible changed, so keyboard focus and hover
// survive the regular polls.
let lastContent = "";

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (composer.received(event.data)) {
    requestRender();
    return;
  }
  const data = event.data as { type?: unknown; state?: DashboardState } | null;
  if (data?.type !== "state" || data.state === undefined) {
    return;
  }
  const next = data.state;
  state = next;
  const content = JSON.stringify([next.rows, next.currentProject, next.errors]);
  if (content !== lastContent) {
    lastContent = content;
    requestRender();
  }
});

// Keeps the relative times fresh between updates.
setInterval(requestRender, 30_000);
render();
api.postMessage({ type: "ready" });
