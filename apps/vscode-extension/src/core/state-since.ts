import type { AgentSession, SessionStatus } from "~/core/types";

// When each session entered its current status, for "Question asked · 14m".
// Kept in memory only: providers report no state-change time, so it is what
// this window observed, seeded from the transcript's last write.

type Since = { status: SessionStatus; since: number };

/** Statuses that write nothing to the transcript while they last: the last
 * activity is when they began, which also survives a window reload. */
const QUIET = new Set<SessionStatus>(["permission", "question", "idle"]);

/**
 * Carries over the start of each session's status while it stays the same.
 * A quiet status starts at the session's last activity (seen late, e.g. after
 * a reload or a hidden view, it still counts from when it began), unless that
 * predates the previous status. Anything else starts now. Sessions no longer
 * listed are dropped. Only live statuses are shown with this start.
 *
 * `statusFailed` means live status could not be read this time.
 */
const trackSince = (
  previous: ReadonlyMap<string, Since>,
  sessions: readonly AgentSession[],
  now: number,
  statusFailed = false
): Map<string, Since> => {
  const next = new Map<string, Since>();
  for (const session of sessions) {
    const prior = previous.get(session.key);
    // An unknown status from a failed check, or from a live session with an
    // unrecognised reason, says nothing: a chat still blocked after it keeps
    // counting from when it began. A session seen stopped starts over.
    const unknownSaysNothing =
      session.status === "unknown" && (session.live || statusFailed);
    if (
      prior !== undefined &&
      (prior.status === session.status || unknownSaysNothing)
    ) {
      next.set(session.key, prior);
      continue;
    }
    const { lastActivity } = session;
    const since =
      QUIET.has(session.status) &&
      lastActivity !== undefined &&
      lastActivity >= (prior?.since ?? Number.NEGATIVE_INFINITY)
        ? Math.min(lastActivity, now)
        : now;
    next.set(session.key, { status: session.status, since });
  }
  return next;
};

export type { Since };
export { trackSince };
