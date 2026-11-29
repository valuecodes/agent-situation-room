import { isKeyedAction } from "~/view/messages";
import type {
  DashboardState,
  KeyedAction,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import {
  ALL,
  ATTENTION,
  filterRows,
  formatRelative,
  projectName,
  projectOptions,
  readFilters,
  STATUS_LABELS,
  STATUSES,
} from "~/webview/format";
import type { Filters } from "~/webview/format";

type VsCodeApi = {
  postMessage: (message: WebviewMessage) => void;
  getState: () => unknown;
  setState: (state: Filters) => void;
};

declare const acquireVsCodeApi: () => VsCodeApi;

const api = acquireVsCodeApi();
let filters = readFilters(api.getState());
let state: DashboardState | undefined;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

const option = (value: string, label: string) => {
  const node = el("option", undefined, label);
  node.value = value;
  return node;
};

// Skeleton built once, so open dropdowns survive state updates.
const app = document.querySelector("#app") ?? document.body;
const projectSelect = el("select");
projectSelect.setAttribute("aria-label", "Filter by project");
const statusSelect = el("select");
statusSelect.setAttribute("aria-label", "Filter by status");
statusSelect.append(
  option(ALL, "All statuses"),
  option(ATTENTION, "Needs attention"),
  ...STATUSES.map((status) => option(status, STATUS_LABELS[status]))
);
const toolbar = el("div", "toolbar");
toolbar.append(projectSelect, statusSelect);
const errorBox = el("div", "errors");
const summary = el("div", "summary");
const list = el("ul", "sessions");
app.append(toolbar, errorBox, summary, list);

const button = (label: string, action: KeyedAction, row: SessionRow) => {
  const node = el("button", undefined, label);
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
    actions.append(button("Reopen", "reopen", row));
  } else if (row.status !== "completed") {
    const node = button("Complete", "markCompleted", row);
    node.classList.add("secondary");
    actions.append(node);
  }
  return actions;
};

const renderRow = (row: SessionRow, now: number) => {
  const item = el("li", `session status-${row.status}`);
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
  if (row.statusDetail !== undefined) {
    meta.append(el("span", undefined, row.statusDetail));
  }
  item.append(head, title, meta, renderActions(row));
  return item;
};

const syncProjectOptions = (rows: SessionRow[]) => {
  const options = projectOptions(rows);
  const wanted = JSON.stringify(options);
  if (projectSelect.dataset.options !== wanted) {
    projectSelect.replaceChildren(
      option(ALL, "All projects"),
      ...options.map(([value, label]) => option(value, label))
    );
    projectSelect.dataset.options = wanted;
  }
  // Keep a saved project selectable even when it has no sessions right now.
  if (
    filters.project !== ALL &&
    !options.some(([v]) => v === filters.project)
  ) {
    projectSelect.append(option(filters.project, projectName(filters.project)));
    projectSelect.dataset.options = "";
  }
  projectSelect.value = filters.project;
  statusSelect.value = filters.status;
};

const render = () => {
  if (state === undefined) {
    summary.textContent = "Loading conversations…";
    return;
  }
  const now = Date.now();
  syncProjectOptions(state.rows);
  errorBox.replaceChildren(
    ...state.errors.map((error) => el("div", "error", error))
  );
  const rows = filterRows(state.rows, filters);
  summary.textContent =
    rows.length === state.rows.length
      ? `${rows.length} conversations`
      : `${rows.length} of ${state.rows.length} conversations`;
  list.replaceChildren(...rows.map((row) => renderRow(row, now)));
  if (rows.length === 0) {
    list.append(el("li", "empty", "No conversations match."));
  }
};

const setFilters = (next: Filters) => {
  filters = next;
  api.setState(filters);
  render();
};

projectSelect.addEventListener("change", () => {
  setFilters({ ...filters, project: projectSelect.value });
});
statusSelect.addEventListener("change", () => {
  setFilters({ ...filters, status: statusSelect.value });
});

list.addEventListener("click", (event) => {
  const target =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-action]")
      : null;
  const action = target?.dataset.action;
  const key = target?.dataset.key;
  if (action === undefined || key === undefined || !isKeyedAction(action)) {
    return;
  }
  api.postMessage({ type: action, key });
});

// Redraw only when something visible changed, so keyboard focus and hover
// survive the regular polls.
let lastContent = "";

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const data = event.data as { type?: unknown; state?: DashboardState } | null;
  if (data?.type !== "state" || data.state === undefined) {
    return;
  }
  const next = data.state;
  state = next;
  const content = JSON.stringify([next.rows, next.errors]);
  if (content !== lastContent) {
    lastContent = content;
    render();
  }
});

// Keeps the relative times fresh between updates.
setInterval(render, 30_000);
render();
api.postMessage({ type: "ready" });
