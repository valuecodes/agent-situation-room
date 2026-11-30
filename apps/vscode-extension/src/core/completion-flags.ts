import type { AgentSession, SessionStatus } from "~/core/types";

/**
 * Session key -> Unix ms when the user set a mark on it. Used for manual
 * completion and for pins.
 */
type Marks = Record<string, number>;

const ACTIVE_STATUSES = new Set<SessionStatus>([
  "in-progress",
  "question",
  "permission",
]);

const setMark = (marks: Marks, key: string, now: number): Marks => ({
  ...marks,
  [key]: now,
});

const clearMark = (marks: Marks, key: string): Marks =>
  Object.fromEntries(Object.entries(marks).filter(([k]) => k !== key));

/**
 * Whether a session is live, active again and shows activity after `since`.
 * Without a known activity time this is false rather than a guess.
 */
const hasNewWork = (session: AgentSession, since: number): boolean =>
  session.live &&
  ACTIVE_STATUSES.has(session.status) &&
  session.lastActivity !== undefined &&
  session.lastActivity > since;

/**
 * Applies the manual completion flags. A flagged session with new work after
 * it was marked is reopened automatically.
 */
const applyCompletionFlags = (
  sessions: AgentSession[],
  flags: Marks
): {
  sessions: AgentSession[];
  flags: Marks;
  manual: Set<string>;
} => {
  let next = flags;
  const manual = new Set<string>();
  const result = sessions.map((session) => {
    const completedAt = flags[session.key];
    if (completedAt === undefined) {
      return session;
    }
    if (hasNewWork(session, completedAt)) {
      next = clearMark(next, session.key);
      return session;
    }
    manual.add(session.key);
    return { ...session, status: "completed" as const };
  });
  return { sessions: result, flags: next, manual };
};

/** Drops marks older than `cutoff` whose session is no longer listed. */
const pruneMarks = (
  marks: Marks,
  listedKeys: ReadonlySet<string>,
  cutoff: number
): Marks =>
  Object.fromEntries(
    Object.entries(marks).filter(
      ([key, at]) => listedKeys.has(key) || at >= cutoff
    )
  );

export type { Marks };
export { applyCompletionFlags, clearMark, hasNewWork, pruneMarks, setMark };
