import type { SessionStatus } from "~/core/types";
import type { SessionRow } from "~/view/messages";

type Filters = { project: string; status: string };

const ALL = "all";
const ATTENTION = "attention";
const NO_PROJECT = "none";

const STATUS_LABELS: Record<SessionStatus, string> = {
  permission: "Permission required",
  question: "Question asked",
  idle: "Idle / ready for review",
  "in-progress": "In progress",
  unknown: "Unknown",
  completed: "Completed",
};

const STATUSES = Object.keys(STATUS_LABELS) as SessionStatus[];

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

const projectName = (path: string | undefined): string =>
  path === undefined
    ? "Unknown project"
    : (path.split(/[\\/]/).findLast((part) => part.length > 0) ?? path);

/** Distinct projects as `[value, label]`, sorted by label. */
const projectOptions = (rows: SessionRow[]): [string, string][] => {
  const byValue = new Map<string, string>();
  for (const row of rows) {
    byValue.set(row.projectPath ?? NO_PROJECT, projectName(row.projectPath));
  }
  return [...byValue].toSorted((a, b) => a[1].localeCompare(b[1]));
};

const matchesStatus = (row: SessionRow, status: string): boolean => {
  if (status === ALL) {
    return true;
  }
  if (status === ATTENTION) {
    return row.status === "permission" || row.status === "question";
  }
  return row.status === status;
};

const filterRows = (rows: SessionRow[], filters: Filters): SessionRow[] =>
  rows.filter(
    (row) =>
      (filters.project === ALL ||
        (row.projectPath ?? NO_PROJECT) === filters.project) &&
      matchesStatus(row, filters.status)
  );

/** Restores saved filters, falling back to "all" for anything invalid. */
const readFilters = (value: unknown): Filters => {
  const saved =
    typeof value === "object" && value !== null
      ? (value as Partial<Record<keyof Filters, unknown>>)
      : {};
  const status =
    typeof saved.status === "string" &&
    (saved.status === ATTENTION ||
      STATUSES.some((known) => known === saved.status))
      ? saved.status
      : ALL;
  return {
    project: typeof saved.project === "string" ? saved.project : ALL,
    status,
  };
};

export type { Filters };
export {
  ALL,
  ATTENTION,
  filterRows,
  formatRelative,
  projectName,
  projectOptions,
  readFilters,
  STATUS_LABELS,
  STATUSES,
};
