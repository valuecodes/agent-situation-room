import { basename } from "node:path";

import type { CliResult } from "~/adapters/claude-code/agents-cli";
import { isLiveEntry, mapClaudeStatus } from "~/adapters/claude-code/status";
import type { TranscriptReader } from "~/adapters/claude-code/transcripts";
import type {
  AdapterSnapshot,
  AgentSession,
  RememberedSession,
} from "~/core/types";

type CollectOptions = {
  runCli: () => Promise<CliResult>;
  transcripts: TranscriptReader;
  /** Transcript titles and history (`history.enabled`): when on, read
   * titles and list transcripts modified since `sinceMs`. */
  history: { enabled: boolean; sinceMs: number };
};

const PROVIDER_ID = "claude-code";
const MAX_HISTORY_FILES = 200;
// 32 files x 2 chunks x 16 KB = at most 1 MB of new transcript reads a poll.
const READS_PER_POLL = 32;

const NEW_SESSION_TITLE = "New session";

const sessionKey = (sessionId: string) => `${PROVIDER_ID}:${sessionId}`;
const fallbackTitle = (sessionId: string) => `Session ${sessionId.slice(0, 8)}`;

/**
 * Whether a title is only a placeholder: ours, or Claude Code's default
 * display name (the folder name plus a short suffix, e.g. `my-app-3f`). A
 * name the user set with `/rename` or `claude -n` is kept as is.
 */
const isPlaceholderTitle = (session: AgentSession): boolean => {
  const { title, sessionId, projectPath } = session;
  if (
    title === NEW_SESSION_TITLE ||
    (sessionId !== undefined && title === fallbackTitle(sessionId))
  ) {
    return true;
  }
  const folder = basename(projectPath ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-");
  return (
    folder.length > 0 &&
    title.toLowerCase().startsWith(`${folder}-`) &&
    /^[0-9a-z]{2,4}$/.test(title.slice(folder.length + 1).toLowerCase())
  );
};

const fromCli = (cli: CliResult): AgentSession[] => {
  if (!cli.ok) {
    return [];
  }
  return cli.entries.map((entry) => {
    const mapped = mapClaudeStatus(entry);
    const { sessionId } = entry;
    return {
      key:
        sessionId === undefined
          ? `${PROVIDER_ID}:pid:${entry.pid ?? entry.cwd}`
          : sessionKey(sessionId),
      providerId: PROVIDER_ID,
      sessionId,
      title:
        entry.name ??
        (sessionId === undefined
          ? NEW_SESSION_TITLE
          : fallbackTitle(sessionId)),
      projectPath: entry.cwd,
      lastActivity: entry.startedAt,
      status: mapped.status,
      statusDetail:
        sessionId === undefined
          ? (mapped.detail ?? "No session ID reported yet")
          : mapped.detail,
      live: isLiveEntry(entry),
      resumable: false,
    };
  });
};

const fromRemembered = (
  entry: RememberedSession,
  detail: string
): AgentSession => ({
  key: entry.key,
  providerId: PROVIDER_ID,
  sessionId: entry.sessionId,
  title: entry.title,
  projectPath: entry.projectPath,
  lastActivity: entry.lastSeen,
  status: "unknown",
  statusDetail: detail,
  live: false,
  resumable: false,
});

const addHistory = async (
  sessions: Map<string, AgentSession>,
  options: CollectOptions,
  budget: { reads: number }
) => {
  const files = await options.transcripts.listRecent(
    options.history.sinceMs,
    MAX_HISTORY_FILES
  );
  for (const file of files) {
    const key = sessionKey(file.sessionId);
    if (sessions.has(key)) {
      continue;
    }
    const meta = await options.transcripts.meta(file, budget);
    sessions.set(key, {
      key,
      providerId: PROVIDER_ID,
      sessionId: file.sessionId,
      title:
        meta.customTitle ??
        meta.generatedTitle ??
        fallbackTitle(file.sessionId),
      projectPath: meta.cwd,
      lastActivity: file.mtimeMs,
      status: "unknown",
      statusDetail: "From transcript history",
      live: false,
      resumable: true,
    });
  }
};

/**
 * A session can be resumed only when its transcript exists: otherwise the
 * Claude Code URI handler would start a fresh conversation instead. With
 * `titles.read` (`history.enabled`), a placeholder title is replaced by
 * the conversation's own title from the transcript.
 */
const withTranscript = async (
  session: AgentSession,
  transcripts: TranscriptReader,
  titles: { read: boolean; budget: { reads: number } }
): Promise<AgentSession> => {
  if (session.sessionId === undefined || session.resumable) {
    return session;
  }
  const file = await transcripts.find(session.sessionId, session.projectPath);
  if (file === undefined) {
    return session;
  }
  let { title } = session;
  if (titles.read && isPlaceholderTitle(session)) {
    const meta = await transcripts.meta(file, titles.budget);
    title = meta.customTitle ?? meta.generatedTitle ?? title;
  }
  return {
    ...session,
    title,
    resumable: true,
    lastActivity: Math.max(file.mtimeMs, session.lastActivity ?? 0),
  };
};

/** Merges live CLI entries, remembered sessions and transcript history. */
const collectClaudeSessions = async (
  options: CollectOptions,
  remembered: RememberedSession[]
): Promise<AdapterSnapshot> => {
  const cli = await options.runCli();
  const sessions = new Map<string, AgentSession>();
  for (const session of fromCli(cli)) {
    if (!sessions.has(session.key)) {
      sessions.set(session.key, session);
    }
  }
  const staleDetail = cli.ok ? "Not running" : "Live status unavailable";
  for (const entry of remembered) {
    if (!sessions.has(entry.key)) {
      sessions.set(entry.key, fromRemembered(entry, staleDetail));
    }
  }
  // One read budget per poll, shared by titles and history.
  const budget = { reads: READS_PER_POLL };
  const resolved = await Promise.all(
    [...sessions.values()].map((session) =>
      withTranscript(session, options.transcripts, {
        read: options.history.enabled,
        budget,
      })
    )
  );
  const merged = new Map(resolved.map((session) => [session.key, session]));
  if (options.history.enabled) {
    await addHistory(merged, options, budget).catch(() => undefined);
  }
  return {
    sessions: [...merged.values()],
    error: cli.ok ? undefined : cli.error,
  };
};

export { collectClaudeSessions, PROVIDER_ID };
