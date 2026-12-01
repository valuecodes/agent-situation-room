import type { Bucket, Section } from "~/core/sections";
import type { SessionStatus } from "~/core/types";
import type { SessionRow } from "~/view/messages";

type Filters = { project: string; bucket: string };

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

/** Recap tiles, in display order. */
const BUCKETS: { bucket: Bucket; label: string }[] = [
  { bucket: "attention", label: "Needs attention" },
  { bucket: "running", label: "Running" },
  { bucket: "snoozed", label: "Snoozed" },
  { bucket: "completed", label: "Done" },
];

type SectionInfo = {
  section: Section;
  label: string;
  hint: string;
  /** The recap tile it matches, for its color; Pinned mixes groups. */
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
 * The row's second line, part by part; the first part is the status. An
 * unknown status shows its detail instead (e.g. "Not running"), so the two
 * never say the same thing twice. The project shows only when rows from
 * several projects are listed.
 */
const rowMeta = (
  row: SessionRow,
  now: number,
  showProject: boolean
): string[] => {
  const detailIsStatus =
    row.status === "unknown" && row.statusDetail !== undefined;
  const parts = [
    detailIsStatus
      ? (row.statusDetail ?? STATUS_LABELS.unknown)
      : STATUS_LABELS[row.status],
    formatRelative(row.lastActivity, now),
  ];
  if (showProject) {
    parts.push(projectName(row.projectPath));
  }
  if (row.snoozedUntil !== undefined) {
    parts.push(`Snoozed ${formatUntil(row.snoozedUntil, now)}`);
  }
  if (row.statusDetail !== undefined && !detailIsStatus) {
    parts.push(row.statusDetail);
  }
  if (row.open === "none" && row.openReason !== undefined) {
    parts.push(row.openReason);
  }
  return parts;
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

const filterRows = (
  rows: SessionRow[],
  filters: Filters,
  currentProject: string | undefined
): SessionRow[] =>
  filterByProject(rows, filters.project, currentProject).filter(
    (row) => filters.bucket === ALL || row.bucket === filters.bucket
  );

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
 * `project`) is ignored so the new default, the current project, applies.
 */
const readViewState = (
  value: unknown
): { filters: Filters; collapsed: Section[] } => {
  const saved =
    typeof value === "object" && value !== null
      ? (value as {
          projectFilter?: unknown;
          bucket?: unknown;
          collapsed?: unknown;
        })
      : {};
  const bucket =
    typeof saved.bucket === "string" &&
    BUCKETS.some((tile) => tile.bucket === saved.bucket)
      ? saved.bucket
      : ALL;
  const collapsed = Array.isArray(saved.collapsed)
    ? SECTIONS.map((info) => info.section).filter((section) =>
        (saved.collapsed as unknown[]).includes(section)
      )
    : (["done"] satisfies Section[]);
  return {
    filters: {
      project:
        typeof saved.projectFilter === "string" ? saved.projectFilter : CURRENT,
      bucket,
    },
    collapsed,
  };
};

export type { Filters };
export {
  ALL,
  BUCKETS,
  CURRENT,
  filterByProject,
  filterRows,
  formatRelative,
  formatUntil,
  groupRows,
  projectName,
  projectOptions,
  readViewState,
  rowMeta,
  STATUS_LABELS,
};
