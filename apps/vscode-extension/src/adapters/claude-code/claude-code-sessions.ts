import { basename } from "node:path";

import type { CliResult } from "~/adapters/claude-code/agents-cli";
import {
  isJobRunning,
  isLiveEntry,
  mapClaudeStatus,
} from "~/adapters/claude-code/status";
import type { TranscriptMeta } from "~/adapters/claude-code/transcript-lines";
import type { TranscriptReader } from "~/adapters/claude-code/transcripts";
import type {
  AdapterSnapshot,
  AgentSession,
  RememberedSession,
  SessionStatus,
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
// First looks at transcripts not seen before (about 5 MB at most each);
// appends to transcripts already seen are always read.
const FIRST_LOOKS_PER_POLL = 16;

const sessionKey = (sessionId: string) => `${PROVIDER_ID}:${sessionId}`;
const fallbackTitle = (sessionId: string) => `Session ${sessionId.slice(0, 8)}`;

/**
 * Whether a title is only a placeholder: ours, or Claude Code's default
 * display name (the folder name plus a short suffix, e.g. `my-app-3f`). A
 * name the user set with `/rename` or `claude -n` is kept as is.
 */
const isPlaceholderTitle = (session: AgentSession): boolean => {
  const { title, sessionId, projectPath } = session;
  if (title === fallbackTitle(sessionId)) {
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
  // Without a session ID there is no transcript yet: nothing to show or open.
  return cli.entries.flatMap((entry) => {
    const { sessionId } = entry;
    if (sessionId === undefined) {
      return [];
    }
    const mapped = mapClaudeStatus(entry);
    const live = isLiveEntry(entry);
    return [
      {
        key: sessionKey(sessionId),
        providerId: PROVIDER_ID,
        sessionId,
        title: entry.name ?? fallbackTitle(sessionId),
        projectPath: entry.cwd,
        lastActivity: entry.startedAt,
        status: mapped.status,
        statusDetail: mapped.detail,
        live,
        // Finds the terminal it runs in (see the adapter's `terminal`).
        ...(live && entry.pid !== undefined ? { pid: entry.pid } : {}),
        // `state` is reported for background sessions only.
        background: entry.kind === "background" || entry.state !== undefined,
        ...(isJobRunning(entry) ? { jobRunning: true as const } : {}),
      },
    ];
  });
};

/** How much a status needs you, for choosing among duplicate entries. */
const URGENCY: Record<SessionStatus, number> = {
  permission: 5,
  question: 4,
  "in-progress": 3,
  idle: 2,
  unknown: 1,
  completed: 0,
};

/**
 * One conversation can run in two processes at once (e.g. an older copy left
 * idle after it was resumed elsewhere), so `claude agents` lists it twice.
 * The live entry wins, then the one that most needs you, then the newest:
 * a question in one copy is never hidden behind the other's idle.
 */
const preferEntry = (a: AgentSession, b: AgentSession): AgentSession => {
  if (a.live !== b.live) {
    return a.live ? a : b;
  }
  if (URGENCY[a.status] !== URGENCY[b.status]) {
    return URGENCY[a.status] > URGENCY[b.status] ? a : b;
  }
  return (b.lastActivity ?? 0) > (a.lastActivity ?? 0) ? b : a;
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
  // Kept when live status fails, so it is never opened as a second copy.
  background: entry.background === true,
});

/** The best title a transcript offers, or `undefined`. */
const transcriptTitle = (meta: TranscriptMeta) =>
  meta.customTitle ?? meta.generatedTitle;

/** The preview, context size, permission mode and plan file a transcript
 * offers: the preview is what a blocked session waits on, else its last
 * reply. Shown only, never stored. */
const transcriptDetails = (
  meta: TranscriptMeta,
  status: SessionStatus
): Pick<
  AgentSession,
  "preview" | "questions" | "context" | "permissionMode" | "planFile"
> => {
  const waiting = status === "permission" || status === "question";
  const preview = (waiting ? meta.pending : undefined) ?? meta.lastText;
  // Only while it waits for an answer: a question it is no longer asking
  // stays in the chat.
  const questions = status === "question" ? meta.questions : undefined;
  return {
    ...(preview === undefined ? {} : { preview }),
    ...(questions === undefined ? {} : { questions }),
    ...(meta.context === undefined ? {} : { context: meta.context }),
    ...(meta.permissionMode === undefined
      ? {}
      : { permissionMode: meta.permissionMode }),
    ...(meta.planFile === undefined ? {} : { planFile: meta.planFile }),
  };
};

const addHistory = async (
  sessions: Map<string, AgentSession>,
  options: CollectOptions,
  budget: { looks: number }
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
        transcriptTitle(meta) ??
        meta.firstPrompt ??
        fallbackTitle(file.sessionId),
      projectPath: meta.cwd,
      lastActivity: file.mtimeMs,
      status: "unknown",
      statusDetail: "From transcript history",
      live: false,
      ...transcriptDetails(meta, "unknown"),
    });
  }
};

/**
 * Keeps a session only when its transcript exists: before the first message
 * there is nothing to open (the Claude Code URI handler would start a fresh
 * conversation instead) and no title. With `titles.read`
 * (`history.enabled`), it gets a preview and context size, and a placeholder
 * title is replaced by the conversation's own title, or until it has one by
 * its first prompt. The prompt is shown only: `rememberTitle` keeps the
 * placeholder for storage.
 */
const withTranscript = async (
  session: AgentSession,
  transcripts: TranscriptReader,
  titles: { read: boolean; budget: { looks: number } }
): Promise<AgentSession | undefined> => {
  const file = await transcripts.find(session.sessionId, session.projectPath);
  if (file === undefined) {
    return undefined;
  }
  const lastActivity = Math.max(file.mtimeMs, session.lastActivity ?? 0);
  if (!titles.read) {
    return { ...session, lastActivity };
  }
  const meta = await transcripts.meta(file, titles.budget);
  const read = {
    ...session,
    lastActivity,
    ...transcriptDetails(meta, session.status),
  };
  if (!isPlaceholderTitle(session)) {
    return read;
  }
  const title = transcriptTitle(meta);
  if (title !== undefined) {
    return { ...read, title };
  }
  if (meta.firstPrompt !== undefined) {
    return { ...read, title: meta.firstPrompt, rememberTitle: session.title };
  }
  return read;
};

/** Merges live CLI entries, remembered sessions and transcript history. */
const collectClaudeSessions = async (
  options: CollectOptions,
  remembered: RememberedSession[]
): Promise<AdapterSnapshot> => {
  const cli = await options.runCli();
  const sessions = new Map<string, AgentSession>();
  for (const session of fromCli(cli)) {
    const listed = sessions.get(session.key);
    sessions.set(
      session.key,
      listed === undefined ? session : preferEntry(listed, session)
    );
  }
  const staleDetail = cli.ok ? "Not running" : "Live status unavailable";
  for (const entry of remembered) {
    if (!sessions.has(entry.key)) {
      sessions.set(entry.key, fromRemembered(entry, staleDetail));
    }
  }
  // One budget per poll, shared by titles and history.
  const budget = { looks: FIRST_LOOKS_PER_POLL };
  const resolved = await Promise.all(
    [...sessions.values()].map((session) =>
      withTranscript(session, options.transcripts, {
        read: options.history.enabled,
        budget,
      })
    )
  );
  const merged = new Map(
    resolved
      .filter((session) => session !== undefined)
      .map((session) => [session.key, session])
  );
  if (options.history.enabled) {
    await addHistory(merged, options, budget).catch(() => undefined);
  }
  return {
    sessions: [...merged.values()],
    error: cli.ok ? undefined : cli.error,
  };
};

export { collectClaudeSessions, preferEntry, PROVIDER_ID, transcriptDetails };
