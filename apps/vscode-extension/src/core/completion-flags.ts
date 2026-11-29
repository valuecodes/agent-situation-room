import type { AgentSession, SessionStatus } from "~/core/types";

/** Session key -> Unix ms when the user marked it completed. */
type CompletionFlags = Record<string, number>;

const ACTIVE_STATUSES = new Set<SessionStatus>([
  "in-progress",
  "question",
  "permission",
]);

const markCompleted = (
  flags: CompletionFlags,
  key: string,
  now: number
): CompletionFlags => ({ ...flags, [key]: now });

const reopen = (flags: CompletionFlags, key: string): CompletionFlags =>
  Object.fromEntries(Object.entries(flags).filter(([k]) => k !== key));

/**
 * Applies the manual flags. A flagged session that is live, active again and
 * shows activity after it was marked is reopened automatically. Without a
 * known activity time it stays completed rather than guessing.
 */
const applyCompletionFlags = (
  sessions: AgentSession[],
  flags: CompletionFlags
): {
  sessions: AgentSession[];
  flags: CompletionFlags;
  manual: Set<string>;
} => {
  let next = flags;
  const manual = new Set<string>();
  const result = sessions.map((session) => {
    const completedAt = flags[session.key];
    if (completedAt === undefined) {
      return session;
    }
    const resumedWork =
      session.live &&
      ACTIVE_STATUSES.has(session.status) &&
      session.lastActivity !== undefined &&
      session.lastActivity > completedAt;
    if (resumedWork) {
      next = reopen(next, session.key);
      return session;
    }
    manual.add(session.key);
    return { ...session, status: "completed" as const };
  });
  return { sessions: result, flags: next, manual };
};

/** Drops flags older than `cutoff` whose session is no longer listed. */
const pruneCompletionFlags = (
  flags: CompletionFlags,
  listedKeys: ReadonlySet<string>,
  cutoff: number
): CompletionFlags =>
  Object.fromEntries(
    Object.entries(flags).filter(
      ([key, at]) => listedKeys.has(key) || at >= cutoff
    )
  );

export type { CompletionFlags };
export { applyCompletionFlags, markCompleted, pruneCompletionFlags, reopen };
