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
  /** Opt-in transcript history: list transcripts modified since `sinceMs`. */
  history: { enabled: boolean; sinceMs: number };
};

const PROVIDER_ID = "claude-code";
const MAX_HISTORY_FILES = 200;
// 32 files x 2 chunks x 16 KB = at most 1 MB of new transcript reads a poll.
const READS_PER_POLL = 32;

const sessionKey = (sessionId: string) => `${PROVIDER_ID}:${sessionId}`;
const fallbackTitle = (sessionId: string) => `Session ${sessionId.slice(0, 8)}`;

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
        (sessionId === undefined ? "New session" : fallbackTitle(sessionId)),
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
  options: CollectOptions
) => {
  const budget = { reads: READS_PER_POLL };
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
      title: meta.title ?? fallbackTitle(file.sessionId),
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
 * Claude Code URI handler would start a fresh conversation instead.
 */
const withTranscript = async (
  session: AgentSession,
  transcripts: TranscriptReader
): Promise<AgentSession> => {
  if (session.sessionId === undefined || session.resumable) {
    return session;
  }
  const file = await transcripts.find(session.sessionId, session.projectPath);
  return file === undefined
    ? session
    : {
        ...session,
        resumable: true,
        lastActivity: Math.max(file.mtimeMs, session.lastActivity ?? 0),
      };
};

/** Merges live CLI entries, remembered sessions and opt-in history. */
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
  if (options.history.enabled) {
    await addHistory(sessions, options).catch(() => undefined);
  }
  const resolved = await Promise.all(
    [...sessions.values()].map((session) =>
      withTranscript(session, options.transcripts)
    )
  );
  return { sessions: resolved, error: cli.ok ? undefined : cli.error };
};

export { collectClaudeSessions, PROVIDER_ID };
