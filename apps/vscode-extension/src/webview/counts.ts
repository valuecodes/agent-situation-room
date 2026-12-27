import type { SessionStatus } from "~/core/types";
import type { SessionRow } from "~/view/messages";
import { el } from "~/webview/dom";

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

export { activeCounts, countBadge };
