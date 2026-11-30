import type { AgentSession, RememberedSession } from "~/core/types";

/** Session key -> metadata of a session seen live. Never holds content. */
type RememberedSessions = Record<string, RememberedSession>;

// `lastSeen` only needs minute precision; this keeps storage writes rare.
const LAST_SEEN_RESOLUTION_MS = 60_000;

/** Records every live session. A title that is conversation content (see
 * `rememberTitle`) is never stored. */
const rememberLive = (
  previous: RememberedSessions,
  sessions: AgentSession[],
  now: number
): RememberedSessions => {
  const next: RememberedSessions = { ...previous };
  for (const session of sessions) {
    if (!session.live) {
      continue;
    }
    const title = session.rememberTitle ?? session.title;
    const background = session.background === true ? true : undefined;
    const prior = previous[session.key];
    if (
      prior !== undefined &&
      prior.title === title &&
      prior.projectPath === session.projectPath &&
      prior.background === background &&
      now - prior.lastSeen < LAST_SEEN_RESOLUTION_MS
    ) {
      continue;
    }
    next[session.key] = {
      key: session.key,
      providerId: session.providerId,
      sessionId: session.sessionId,
      title,
      projectPath: session.projectPath,
      lastSeen: now,
      ...(background === undefined ? {} : { background }),
    };
  }
  return next;
};

const pruneRemembered = (
  remembered: RememberedSessions,
  cutoff: number
): RememberedSessions =>
  Object.fromEntries(
    Object.entries(remembered).filter(([, entry]) => entry.lastSeen >= cutoff)
  );

/** Reads stored data defensively: anything malformed is dropped. */
const parseRemembered = (value: unknown): RememberedSessions => {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const result: RememberedSessions = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const entry = raw as Partial<Record<keyof RememberedSession, unknown>>;
    if (
      typeof entry.providerId === "string" &&
      typeof entry.sessionId === "string" &&
      typeof entry.title === "string" &&
      typeof entry.lastSeen === "number"
    ) {
      result[key] = {
        key,
        providerId: entry.providerId,
        sessionId: entry.sessionId,
        title: entry.title,
        projectPath:
          typeof entry.projectPath === "string" ? entry.projectPath : undefined,
        lastSeen: entry.lastSeen,
        ...(entry.background === true ? { background: true as const } : {}),
      };
    }
  }
  return result;
};

const parseFlags = (value: unknown): Record<string, number> => {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number"
    )
  );
};

export { parseFlags, parseRemembered, pruneRemembered, rememberLive };
