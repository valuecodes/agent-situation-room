import { PICKABLE_MODES } from "~/core/permission-modes";
import type { KeyedAction, SessionRow } from "~/view/messages";
import { renderApproval } from "~/webview/approval";
import { renderComposer } from "~/webview/composer";
import { el, option } from "~/webview/dom";
import {
  contextTooltip,
  contextUse,
  doneLabel,
  formatTokens,
  mainAction,
  modeText,
  modeTooltip,
  rowMeta,
  STATUS_LABELS,
  statusLabel,
  timeTooltip,
} from "~/webview/format";
import { renderQuestionForm } from "~/webview/question-form";
import { renderQuestions } from "~/webview/questions";

type RowOptions = {
  /** True when rows from several projects are listed. */
  showProject: boolean;
  /** Prompts whose long call the user expanded (by prompt id). */
  expandedApprovals: ReadonlySet<string>;
  /** The row whose message box is open, its text and why it can't be
   * sent (after a refused Send). */
  composer?: { key: string; draft: string; error?: string };
  /** Options picked for a question but not sent yet (by prompt id). */
  picks: ReadonlyMap<string, number[][]>;
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Line icons on a 16 x 16 grid, drawn in the text color. */
const ICONS = {
  check: ["M3 8.5l3 3 7-7"],
  reopen: ["M6 4L3 7l3 3", "M3 7h6.5a3.5 3.5 0 0 1 0 7H6"],
  clock: ["M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 1 1 0-11z", "M8 5v3.5l2 1.5"],
  bell: ["M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3z", "M6.5 14a1.5 1.5 0 0 0 3 0"],
  pin: [
    "M9.5 2.5l4 4-2 1-2.5 2.5-.5 2.5-5-5 2.5-.5L8.5 4.5z",
    "M5.5 10.5l-3 3",
  ],
  play: ["M5 3.5v9l7-4.5z"],
  stop: ["M4.5 4.5h7v7h-7z"],
  window: ["M2.5 3.5h11v9h-11z", "M2.5 6h11"],
  message: ["M2.5 3.5h11v7.5h-6.5l-3 2.5v-2.5h-1.5z"],
} satisfies Record<string, string[]>;

const icon = (name: keyof typeof ICONS, filled = false) => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  if (filled) {
    svg.classList.add("filled");
  }
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
};

const iconButton = (
  label: string,
  action: KeyedAction,
  row: SessionRow,
  glyph: SVGSVGElement
) => {
  const node = el("button", "icon-button");
  node.type = "button";
  node.dataset.action = action;
  node.dataset.key = row.key;
  node.title = label;
  node.setAttribute("aria-label", `${label}: ${row.title}`);
  node.append(glyph);
  return node;
};

/** Opens or closes the row's message box, here in the webview (main.ts):
 * nothing goes to the host until Send. */
const composeButton = (row: SessionRow) => {
  const label = "Send message: its next prompt, in the background";
  const node = el("button", "icon-button");
  node.type = "button";
  node.dataset.compose = row.key;
  node.title = label;
  node.setAttribute("aria-label", `${label}: ${row.title}`);
  node.append(icon("message"));
  return node;
};

/** Open project, Send message, Stop job, Run in
 * background, Done, Snooze and Pin, shown on hover or keyboard focus. */
const renderActions = (row: SessionRow) => {
  const actions = el("div", "row-actions");
  // Clicking resumes it in a terminal here; its own window stays one click
  // away. Not while it runs in a terminal here: that window would resume a
  // second copy in its chat panel.
  if (row.canResumeHere && row.open === "folder" && !row.live) {
    actions.append(
      iconButton(
        "Open project in a new window",
        "openFolder",
        row,
        icon("window")
      )
    );
  }
  if (row.canMessage) {
    actions.append(composeButton(row));
  }
  if (row.canStop) {
    actions.append(iconButton("Stop job", "stopJob", row, icon("stop")));
  }
  if (row.canRunPlan) {
    actions.append(
      iconButton(
        "Run in background: ships this chat's plan with /ship-feature",
        "runPlan",
        row,
        icon("play")
      )
    );
  }
  if (row.manuallyCompleted) {
    actions.append(iconButton("Reopen", "reopen", row, icon("reopen")));
  } else if (row.status !== "completed") {
    actions.append(
      iconButton(doneLabel(row), "markCompleted", row, icon("check"))
    );
  }
  if (row.snoozedUntil !== undefined) {
    actions.append(iconButton("Wake", "unsnooze", row, icon("bell")));
  } else if (row.bucket !== "completed") {
    actions.append(iconButton("Snooze…", "snooze", row, icon("clock")));
  }
  actions.append(
    row.pinnedAt === undefined
      ? iconButton("Pin", "pin", row, icon("pin"))
      : iconButton("Unpin", "unpin", row, icon("pin", true))
  );
  return actions;
};

const GAUGE_WIDTH = 24;

/**
 * Context use as a small bar plus the count, like Claude Code's own
 * indicator. Drawn in SVG: the webview's CSP allows no inline styles.
 */
const renderContext = (context: NonNullable<SessionRow["context"]>) => {
  const { share, level } = contextUse(context);
  const part = el("span", `context ctx-${level}`);
  part.title = contextTooltip(context);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${GAUGE_WIDTH} 6`);
  svg.setAttribute("width", `${GAUGE_WIDTH}`);
  svg.setAttribute("height", "6");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("gauge");
  const bar = (className: string, width: number) => {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("class", className);
    rect.setAttribute("width", `${width}`);
    rect.setAttribute("height", "6");
    rect.setAttribute("rx", "2");
    return rect;
  };
  svg.append(
    bar("gauge-track", GAUGE_WIDTH),
    bar("gauge-fill", Math.max(1, share * GAUGE_WIDTH))
  );
  part.append(svg, formatTokens(context.tokens));
  return part;
};

/**
 * The permission mode on the meta line. A chat that is not running gets a
 * dropdown: picking a mode resumes it in a terminal tab here in that mode
 * at once (main.ts), with no confirm, bypass included: it is marked with a
 * warning sign and tinted red. Otherwise the mode is plain text: a running
 * chat changes mode only in the chat itself.
 */
const renderMode = (row: SessionRow) => {
  const mode = row.permissionMode;
  if (!row.canResumeInMode) {
    if (mode === undefined) {
      return undefined;
    }
    const part = el("span", `mode mode-${mode}`, modeText(mode));
    part.title = modeTooltip(row, mode);
    return part;
  }
  const part = el("span", `mode mode-${mode ?? "unknown"}`);
  const select = el("select", "mode-select");
  select.dataset.modeKey = row.key;
  select.title = modeTooltip(row, mode);
  select.setAttribute("aria-label", `Permission mode: ${row.title}`);
  if (mode === undefined) {
    const placeholder = option("", "Mode…");
    placeholder.disabled = true;
    select.append(placeholder);
  }
  select.append(
    ...PICKABLE_MODES.map((value) =>
      option(
        value,
        value === "bypassPermissions" ? `⚠ ${modeText(value)}` : modeText(value)
      )
    )
  );
  select.value = mode ?? "";
  part.append(select);
  return part;
};

const REORDER_HINT = "Drag to reorder (Alt+↑/↓)";

const TITLE_HINT: Partial<Record<KeyedAction, string>> = {
  open: "Open chat",
  attach: "Attach in a terminal",
  resumeTerminal: "Resume in a terminal tab here",
};

/**
 * The title is the row's main action (see `mainAction`), so it is a button;
 * clicking elsewhere on the row triggers it too (see main.ts). With nothing
 * to open it is plain text and the meta line says why.
 */
const renderTitle = (row: SessionRow, reorderable: boolean) => {
  const action = mainAction(row);
  const hint = reorderable ? `\n${REORDER_HINT}` : "";
  if (action === undefined) {
    const title = el("span", "title", row.title);
    title.title = `${row.title} (${row.provider})${hint}`;
    return title;
  }
  const title = el("button", "title", row.title);
  title.type = "button";
  title.dataset.action = action;
  title.dataset.key = row.key;
  const label = TITLE_HINT[action];
  title.title =
    (label === undefined
      ? (row.openReason ?? `Open project: ${row.title}`)
      : `${label}: ${row.title} (${row.provider})`) + hint;
  return title;
};

/**
 * Two lines: the status dot and title (with the actions over its end on
 * hover), then the status, time and other details. The whole row drags to
 * reorder; a plain click still opens it (see main.ts).
 */
const renderRow = (row: SessionRow, now: number, options: RowOptions) => {
  // Colored by its own status; section header counts use the group color
  // (see dashboard.css).
  const item = el("li", `session status-${row.status}`);
  // Background jobs (and one still starting) get an open ring for a dot,
  // spinning while the job works (see dashboard.css).
  if (row.background || row.placeholder === true) {
    item.classList.add("is-background");
  }
  item.dataset.key = row.key;
  // A job still starting is not a session yet: nothing to move or act on.
  const placeholder = row.placeholder === true;
  const composer =
    options.composer?.key === row.key && row.canMessage && !placeholder
      ? options.composer
      : undefined;
  // Chromium blocks mouse selection in a text box inside a draggable
  // element: the row does not drag while its message box is open.
  item.draggable = !placeholder && composer === undefined;
  const line = el("div", "line");
  line.append(el("span", "dot"), renderTitle(row, item.draggable));
  if (!placeholder) {
    line.append(renderActions(row));
  }
  const meta = el("div", "meta");
  const [status, time, ...rest] = rowMeta(row, now, options.showProject);
  const statusPart = el("span", "status", status);
  statusPart.title =
    row.approval?.kind === "plan"
      ? statusLabel(row)
      : (row.statusDetail ?? STATUS_LABELS[row.status]);
  const timePart = el("span", "time", time);
  timePart.title = timeTooltip(row, now);
  meta.append(
    statusPart,
    timePart,
    ...rest.map((part) => el("span", undefined, part))
  );
  const mode = renderMode(row);
  if (mode !== undefined) {
    meta.append(mode);
  }
  if (row.context !== undefined) {
    meta.append(renderContext(row.context));
  }
  const body = el("div", "body");
  body.append(line, meta);
  if (row.approval?.questions !== undefined) {
    body.append(
      renderQuestionForm(
        row,
        row.approval,
        row.approval.questions,
        options.picks
      )
    );
  } else if (row.approval !== undefined) {
    body.append(
      renderApproval(
        row,
        row.approval,
        options.expandedApprovals.has(row.approval.id)
      )
    );
  } else if (row.questions !== undefined && row.questions.length > 0) {
    body.append(renderQuestions(row.questions));
  } else if (row.preview !== undefined) {
    const preview = el("div", "preview", row.preview);
    preview.title = row.preview;
    body.append(preview);
  }
  if (composer !== undefined) {
    body.append(renderComposer(row, composer.draft, composer.error));
  }
  item.append(body);
  return item;
};

export { renderRow };
