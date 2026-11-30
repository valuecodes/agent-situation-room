import { recapOf } from "~/core/sections";
import type { Section } from "~/core/sections";
import { isKeyedAction } from "~/view/messages";
import type {
  DashboardState,
  SessionRow,
  WebviewMessage,
} from "~/view/messages";
import { el, option } from "~/webview/dom";
import {
  ALL,
  BUCKETS,
  CURRENT,
  filterByProject,
  filterRows,
  groupRows,
  projectName,
  projectOptions,
  readViewState,
} from "~/webview/format";
import type { Filters } from "~/webview/format";
import { renderRow } from "~/webview/row";

type SavedState = {
  projectFilter: string;
  bucket: string;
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

const save = () => {
  api.setState({
    projectFilter: filters.project,
    bucket: filters.bucket,
    collapsed: [...collapsed],
  });
};

// Skeleton built once, so open dropdowns survive state updates.
const app = document.querySelector("#app") ?? document.body;
const recap = el("div", "recap");
const projectSelect = el("select");
projectSelect.setAttribute("aria-label", "Filter by project");
const toolbar = el("div", "toolbar");
toolbar.append(projectSelect);
const errorBox = el("div", "errors");
const sections = el("div", "sections");
app.append(recap, toolbar, errorBox, sections);

const tiles = BUCKETS.map(({ bucket, label }) => {
  const tile = el("button", `tile group-${bucket}`);
  tile.type = "button";
  tile.dataset.bucket = bucket;
  const count = el("span", "count", "–");
  tile.append(count, el("span", "label", label));
  recap.append(tile);
  return { bucket, tile, count };
});

// Tiles count the chosen project(s), so they match the list below.
const renderRecap = (current: DashboardState) => {
  const counts = recapOf(
    filterByProject(current.rows, filters.project, current.currentProject).map(
      (row) => row.bucket
    )
  );
  for (const { bucket, tile, count } of tiles) {
    count.textContent = String(counts[bucket]);
    const pressed = filters.bucket === bucket;
    tile.setAttribute("aria-pressed", String(pressed));
    tile.title = pressed ? "Show all" : "Show only these";
  }
};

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
      // The header takes its group's color, like the matching tile.
      const summary = el(
        "summary",
        group.bucket === undefined ? undefined : `group-${group.bucket}`
      );
      summary.title = group.hint;
      summary.append(
        el("span", "section-label", group.label),
        el("span", "section-count", String(group.rows.length))
      );
      const list = el("ul", "sessions");
      list.append(...group.rows.map((row) => renderRow(row, now)));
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
  renderRecap(state);
  errorBox.replaceChildren(
    ...state.errors.map((error) => el("div", "error", error))
  );
  renderSections(
    filterRows(state.rows, filters, state.currentProject),
    Date.now()
  );
};

const setFilters = (next: Filters) => {
  filters = next;
  save();
  render();
};

projectSelect.addEventListener("change", () => {
  setFilters({ ...filters, project: projectSelect.value });
});

recap.addEventListener("click", (event) => {
  const tile =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-bucket]")
      : null;
  const bucket = tile?.dataset.bucket;
  if (bucket !== undefined) {
    setFilters({
      ...filters,
      bucket: filters.bucket === bucket ? ALL : bucket,
    });
  }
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

sections.addEventListener("click", (event) => {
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
  const content = JSON.stringify([next.rows, next.currentProject, next.errors]);
  if (content !== lastContent) {
    lastContent = content;
    render();
  }
});

// Keeps the relative times fresh between updates.
setInterval(render, 30_000);
render();
api.postMessage({ type: "ready" });
