import { hasNewWork } from "~/core/completion-flags";
import type { AgentSession } from "~/core/types";

/** Session key -> when it was snoozed and until when (Unix ms). */
type Snoozes = Record<string, { at: number; until: number }>;

const parseSnoozes = (value: unknown): Snoozes => {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const result: Snoozes = {};
  for (const [key, raw] of Object.entries(value)) {
    const entry = raw as { at?: unknown; until?: unknown } | null;
    if (typeof entry?.at === "number" && typeof entry.until === "number") {
      result[key] = { at: entry.at, until: entry.until };
    }
  }
  return result;
};

/**
 * Keeps only snoozes that still apply: not expired, still listed, and with
 * no new work since snoozing (a session that asks for you again wakes up).
 */
const activeSnoozes = (
  snoozes: Snoozes,
  sessions: AgentSession[],
  now: number
): Snoozes => {
  const byKey = new Map(sessions.map((session) => [session.key, session]));
  return Object.fromEntries(
    Object.entries(snoozes).filter(([key, { at, until }]) => {
      const session = byKey.get(key);
      return until > now && session !== undefined && !hasNewWork(session, at);
    })
  );
};

export type { Snoozes };
export { activeSnoozes, parseSnoozes };
