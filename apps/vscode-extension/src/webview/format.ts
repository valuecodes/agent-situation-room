import { MODE_LABELS } from "~/core/permission-modes";
import type { PermissionMode } from "~/core/permission-modes";
import type { Bucket, Section } from "~/core/sections";
import type { SessionStatus } from "~/core/types";
import type { KeyedAction, SessionRow } from "~/view/messages";

type Filters = { project: string };

const ALL = "all";
const CURRENT = "current";
const NO_PROJECT = "none";

const STATUS_LABELS: Record<SessionStatus, string> = {
  permission: "Permission required",
  question: "Question asked",
  idle: "Ready for review",
  "in-progress": "In progress",
  unknown: "Unknown",
  completed: "Done",
};

const PLAN_LABEL = "Plan approval";

/** Waits for its plan to be approved (known from the dashboard's approval). */
const isPlanWait = (row: SessionRow) =>
  row.status === "permission" && row.approval?.kind === "plan";

/** The row's status as shown: a plan wait reads as one. */
const statusLabel = (row: SessionRow) =>
  isPlanWait(row) ? PLAN_LABEL : STATUS_LABELS[row.status];

type SectionInfo = {
  section: Section;
  label: string;
  hint: string;
  /** Its group, for the count badge's color; Pinned mixes groups. */
  bucket?: Bucket;
};

/** Sections, top to bottom. */
const SECTIONS: SectionInfo[] = [
  { section: "pinned", label: "Pinned", hint: "Kept on top" },
  // Holds both groups, so its header stays neutral like Pinned.
  {
    section: "active",
    label: "Active",
    hint: "Your conversations: waiting for you or working",
  },
  {
    section: "snoozed",
    label: "Snoozed",
    hint: "Postponed for now",
    bucket: "snoozed",
  },
  {
    section: "done",
    label: "Done",
    hint: "What you marked as done",
    bucket: "completed",
  },
];

const formatRelative = (ms: number | undefined, now: number): string => {
  if (ms === undefined) {
    return "no activity recorded";
  }
  const minutes = Math.floor(Math.max(0, now - ms) / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
};

/** How long a status has lasted: "<1m", "14m", "2h 5m", "3d 4h". */
const formatDuration = (since: number, now: number): string => {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) {
    return "<1m";
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  }
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
};

const clockTime = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The time part's tooltip: when the status began, then the last activity. */
const timeTooltip = (row: SessionRow, now: number): string => {
  const activity = `Last activity ${formatRelative(row.lastActivity, now)}`;
  return row.statusSince === undefined
    ? activity
    : `${statusLabel(row)} since ${clockTime(row.statusSince)}\n${activity}`;
};

/** Token counts the way Claude Code shows them: "850", "96k", "1.2M". */
const formatTokens = (tokens: number): string => {
  if (tokens < 1000) {
    return `${Math.round(tokens)}`;
  }
  if (tokens < 999_500) {
    return `${Math.round(tokens / 1000)}k`;
  }
  const millions = tokens / 1_000_000;
  return `${millions < 10 ? millions.toFixed(1).replace(/\.0$/, "") : Math.round(millions)}M`;
};

type ContextLevel = "ok" | "high" | "full";

/** Share of the window used, 0 to 1, and how close it is to full. */
const contextUse = (
  context: NonNullable<SessionRow["context"]>
): { share: number; level: ContextLevel } => {
  const share = Math.min(1, Math.max(0, context.tokens / context.window));
  if (share >= 0.9) {
    return { share, level: "full" };
  }
  return { share, level: share >= 0.7 ? "high" : "ok" };
};

/** "96,212 tokens of 200k context (48%) · claude-opus-5-5". */
const contextTooltip = (context: NonNullable<SessionRow["context"]>) => {
  const percent = Math.round(contextUse(context).share * 100);
  const used = `${context.tokens.toLocaleString("en-US")} tokens of ${formatTokens(context.window)} context (${percent}%)`;
  return context.model === undefined ? used : `${used} · ${context.model}`;
};

/** "Plan mode", for the meta line. */
const modeText = (mode: PermissionMode) => `${MODE_LABELS[mode]} mode`;

/** Says the mode is as of the last prompt (when one was recorded), and
 * how to change it. */
const modeTooltip = (row: SessionRow, mode: PermissionMode | undefined) => {
  const base =
    mode === undefined
      ? "Permission mode: not recorded."
      : `Permission mode: ${MODE_LABELS[mode]}, as of its last prompt.`;
  if (row.live && !row.background) {
    return `${base} Change it in the chat with Shift+Tab.`;
  }
  if (row.canResumeInMode) {
    return `${base} Pick a mode to resume it in a terminal tab here in that mode.`;
  }
  return base;
};

/** "until 14:00" today, otherwise "until Mon 09:00". */
const formatUntil = (until: number, now: number): string => {
  const date = new Date(until);
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return sameDay
    ? `until ${time}`
    : `until ${date.toLocaleDateString([], { weekday: "short" })} ${time}`;
};

const projectName = (path: string | undefined): string =>
  path === undefined
    ? "Unknown project"
    : (path.split(/[\\/]/).findLast((part) => part.length > 0) ?? path);

/**
 * The row's second line, part by part; the first part is the status and the
 * second its time: how long a running session has held its status, else its
 * last activity. An unknown status shows its detail instead (e.g. "Not
 * running"), so the two never say the same thing twice. The project shows
 * only when rows from several projects are listed.
 */
const rowMeta = (
  row: SessionRow,
  now: number,
  showProject: boolean
): string[] => {
  const detailIsStatus =
    row.status === "unknown" && row.statusDetail !== undefined;
  const plan = isPlanWait(row);
  const parts = [
    detailIsStatus
      ? (row.statusDetail ?? STATUS_LABELS.unknown)
      : statusLabel(row),
    row.statusSince === undefined
      ? formatRelative(row.lastActivity, now)
      : formatDuration(row.statusSince, now),
  ];
  if (showProject) {
    parts.push(projectName(row.projectPath));
  }
  if (row.snoozedUntil !== undefined) {
    parts.push(`Snoozed ${formatUntil(row.snoozedUntil, now)}`);
  }
  // A plan wait's "permission prompt" detail would only repeat the label.
  if (row.statusDetail !== undefined && !detailIsStatus && !plan) {
    parts.push(row.statusDetail);
  }
  // A row that resumes in a terminal can be opened, so no reason it cannot.
  if (
    row.open === "none" &&
    row.openReason !== undefined &&
    !row.canResumeHere
  ) {
    parts.push(row.openReason);
  }
  return parts;
};

/**
 * What clicking the row does: attach to a background job, open the chat in
 * the Claude Code panel, resume it in a terminal here, or open its project
 * in a new window. Nothing when none of them is possible.
 */
const mainAction = (row: SessionRow): KeyedAction | undefined => {
  if (row.background) {
    return "attach";
  }
  if (row.open === "chat") {
    return "open";
  }
  if (row.canResumeHere) {
    return "resumeTerminal";
  }
  return row.open === "folder" ? "openFolder" : undefined;
};

/** What sending a message does to the row's chat, in one line (its message
 * box asks nothing more, so it says when a job's turn is stopped). */
const composerHint = (row: SessionRow): string => {
  if (row.canStop) {
    return "Stops its current turn first, then continues it in the background with this message.";
  }
  if (row.background) {
    return "Continues the job in the background with this message.";
  }
  return "Continues this chat in the background with this message: it becomes a background job.";
};

/** The Done button's label: it says when Done also ends the chat. */
const doneLabel = (row: SessionRow): string => {
  switch (row.doneStops) {
    case "job": {
      return "Done: stops the job";
    }
    case "terminal": {
      return "Done: closes its terminal";
    }
    case undefined:
    default: {
      return "Done";
    }
  }
};

/** Distinct projects as `[value, label]`, sorted by label. */
const projectOptions = (rows: SessionRow[]): [string, string][] => {
  const byValue = new Map<string, string>();
  for (const row of rows) {
    byValue.set(row.projectPath ?? NO_PROJECT, projectName(row.projectPath));
  }
  return [...byValue].toSorted((a, b) => a[1].localeCompare(b[1]));
};

const withoutTrailingSlash = (path: string) => path.replace(/[\\/]+$/, "");

/**
 * Rows of the chosen project. `current` means this window's first folder;
 * without one it falls back to all projects.
 */
const filterByProject = (
  rows: SessionRow[],
  project: string,
  currentProject: string | undefined
): SessionRow[] => {
  const wanted = project === CURRENT ? currentProject : project;
  if (project === ALL || wanted === undefined) {
    return rows;
  }
  return rows.filter((row) =>
    wanted === NO_PROJECT
      ? row.projectPath === undefined
      : row.projectPath !== undefined &&
        withoutTrailingSlash(row.projectPath) === withoutTrailingSlash(wanted)
  );
};

/**
 * Rows per section, in section order, skipping empty ones. Rows arrive in
 * the user's order (new ones on top, then where they were dragged), so a
 * status change never moves a row.
 */
const groupRows = (
  rows: SessionRow[]
): (SectionInfo & { rows: SessionRow[] })[] =>
  SECTIONS.map((info) => {
    const inSection = rows.filter((row) => row.section === info.section);
    return { ...info, rows: inSection };
  }).filter((group) => group.rows.length > 0);

/**
 * Restores saved view state, falling back to defaults for anything invalid.
 * The project choice is saved as `projectFilter`; older saved state (with
 * `project`) is ignored so the new default, the current project, applies,
 * and so is the `bucket` filter older versions saved from the recap tiles.
 */
const readViewState = (
  value: unknown
): { filters: Filters; collapsed: Section[] } => {
  const saved =
    typeof value === "object" && value !== null
      ? (value as {
          projectFilter?: unknown;
          collapsed?: unknown;
        })
      : {};
  const collapsed = Array.isArray(saved.collapsed)
    ? SECTIONS.map((info) => info.section).filter((section) =>
        (saved.collapsed as unknown[]).includes(section)
      )
    : (["done"] satisfies Section[]);
  return {
    filters: {
      project:
        typeof saved.projectFilter === "string" ? saved.projectFilter : CURRENT,
    },
    collapsed,
  };
};

/** A permission prompt's call folded on its row: more than this is long. */
const FOLDED_LINES = 8;
const FOLDED_CHARS = 600;

/** Too long to show whole on the row: folded until the user expands it. */
const isLongDetail = (detail: string) =>
  detail.length > FOLDED_CHARS || detail.split("\n").length > FOLDED_LINES;

export type { Filters };
export {
  composerHint,
  ALL,
  contextTooltip,
  contextUse,
  CURRENT,
  doneLabel,
  filterByProject,
  formatDuration,
  formatRelative,
  formatTokens,
  formatUntil,
  groupRows,
  isLongDetail,
  mainAction,
  modeText,
  modeTooltip,
  projectName,
  projectOptions,
  readViewState,
  rowMeta,
  STATUS_LABELS,
  statusLabel,
  timeTooltip,
};
