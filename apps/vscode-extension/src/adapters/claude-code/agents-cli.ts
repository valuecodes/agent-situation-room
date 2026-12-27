import { execFile } from "node:child_process";

import type { BackgroundMode, PermissionMode } from "~/core/permission-modes";

/**
 * One entry of `claude agents --json` (documented at
 * code.claude.com/docs/en/agent-view). Only the fields this extension uses
 * are kept; everything else in the output is dropped.
 */
type AgentsEntry = {
  pid?: number;
  cwd: string;
  kind?: string;
  startedAt?: number;
  sessionId?: string;
  name?: string;
  /** `busy` | `waiting` | `idle`, present while the process is alive. */
  status?: string;
  waitingFor?: string;
  /** Background sessions: `working` | `blocked` | `done` | `failed` | `stopped`. */
  state?: string;
};

type CliResult =
  | { ok: true; entries: AgentsEntry[] }
  | { ok: false; error: string };

const TIMEOUT_MS = 10_000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 500;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cappedString = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length > 0
    ? value.slice(0, max)
    : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const parseEntry = (value: unknown): AgentsEntry | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const cwd = typeof record.cwd === "string" ? record.cwd : undefined;
  // A path longer than this is not a real working directory; drop the entry
  // rather than show a truncated (wrong) path.
  if (cwd === undefined || cwd.length === 0 || cwd.length > 4096) {
    return undefined;
  }
  const sessionId =
    typeof record.sessionId === "string" && UUID_PATTERN.test(record.sessionId)
      ? record.sessionId.toLowerCase()
      : undefined;
  return {
    pid: finiteNumber(record.pid),
    cwd,
    kind: cappedString(record.kind, 32),
    startedAt: finiteNumber(record.startedAt),
    sessionId,
    name: cappedString(record.name, 200),
    status: cappedString(record.status, 32),
    waitingFor: cappedString(record.waitingFor, 100),
    state: cappedString(record.state, 32),
  };
};

const parseAgentsJson = (text: string): CliResult => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "`claude agents --json` returned invalid JSON.",
    };
  }
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: "`claude agents --json` returned an unexpected shape.",
    };
  }
  const entries = value
    .slice(0, MAX_ENTRIES)
    .map(parseEntry)
    .filter((entry): entry is AgentsEntry => entry !== undefined);
  return { ok: true, entries };
};

// Error text never includes CLI output: only the failure kind.
const describeError = (
  error: {
    code?: string | number | null;
    killed?: boolean;
  },
  command = "`claude agents --json`"
) => {
  if (error.code === "ENOENT") {
    return "Claude CLI not found. Set `agentSituationRoom.claudePath` in your user settings.";
  }
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return `${command} output was too large.`;
  }
  if (error.killed === true) {
    return `${command} timed out.`;
  }
  return `${command} failed. Is your Claude Code CLI up to date?`;
};

/** Runs `claude agents --json --all` without a shell. */
const runAgentsCli = (claudePath: string): Promise<CliResult> =>
  new Promise((resolve) => {
    execFile(
      claudePath,
      ["agents", "--json", "--all"],
      {
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout) => {
        resolve(
          error === null
            ? parseAgentsJson(stdout)
            : { ok: false, error: describeError(error) }
        );
      }
    );
  });

// Starting the background service can take a few seconds the first time.
const BACKGROUND_TIMEOUT_MS = 30_000;
// `--bg` refuses to run in a folder the user has not trusted yet.
const UNTRUSTED_PATTERN = /workspace not trusted/i;
const UNTRUSTED_ERROR =
  "Claude Code does not trust this folder yet: run `claude` there once and accept the trust prompt.";

/** `claude attach` takes the short id: the session ID's first 8 characters. */
const attachArgs = (sessionId: string): string[] => [
  "attach",
  sessionId.slice(0, 8),
];

/** Shaped like a Claude Code session ID (a UUID), so safe to pass on. */
const isSessionId = (value: string): boolean => UUID_PATTERN.test(value);

/** `claude --resume` takes the full session ID; it resumes the chat in the
 * folder the CLI starts in, so run it from the chat's own folder. */
const resumeArgs = (sessionId: string): string[] => ["--resume", sessionId];

/** Starts or resumes an interactive chat in `mode`. A background job keeps
 * its saved options instead: there the flag would start a copy. */
const modeArgs = (mode: PermissionMode | undefined): string[] =>
  mode === undefined ? [] : ["--permission-mode", mode];

/** Whether a terminal's `args` start with `prefix` (more may follow, such as
 * a permission mode). An empty prefix matches nothing. */
const startsWithArgs = (args: unknown, prefix: readonly string[]): boolean =>
  Array.isArray(args) &&
  prefix.length > 0 &&
  prefix.every((arg, index) => args[index] === arg);

/** `claude stop` takes the same short id; the conversation is kept. */
const stopArgs = (sessionId: string): string[] => [
  "stop",
  sessionId.slice(0, 8),
];

type StopResult = { ok: true } | { ok: false; error: string };

/** Stops a background session, without a shell. */
const runStop = (claudePath: string, args: string[]): Promise<StopResult> =>
  new Promise((resolve) => {
    execFile(
      claudePath,
      args,
      {
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
      },
      (error) => {
        resolve(
          error === null
            ? { ok: true }
            : { ok: false, error: describeError(error, "`claude stop`") }
        );
      }
    );
  });

type PlanRunResult =
  | { ok: true; shortId?: string }
  | { ok: false; error: string; timedOut: boolean };

const PLAN_COMMAND = "`claude --bg`";
// The line `--bg` prints: `backgrounded · <short id> · <name>`.
const BACKGROUNDED_PATTERN = /backgrounded · ([0-9a-f]{8})\b/;

/**
 * `claude --bg` running `/ship-feature <plan file>` in a fresh session:
 * the job sees only the plan. `/ship-feature` makes its own git worktree,
 * so no `--worktree` here. The command is one argv entry starting with `/`.
 */
const planRunArgs = (
  name: string,
  planFile: string,
  mode: BackgroundMode
): string[] => [
  "--bg",
  "--name",
  name,
  "--permission-mode",
  mode,
  `/ship-feature ${planFile}`,
];

const parseBackgrounded = (stdout: string): string | undefined =>
  BACKGROUNDED_PATTERN.exec(stdout)?.[1];

/** Starts the plan job in `cwd`, without a shell. */
const runPlanInBackground = (
  claudePath: string,
  cwd: string,
  args: string[]
): Promise<PlanRunResult> =>
  new Promise((resolve) => {
    execFile(
      claudePath,
      args,
      {
        cwd,
        timeout: BACKGROUND_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        // Checked on both streams and any exit code: the CLI does not
        // document where it prints this.
        if (UNTRUSTED_PATTERN.test(`${stdout}\n${stderr}`)) {
          resolve({ ok: false, error: UNTRUSTED_ERROR, timedOut: false });
        } else if (error === null) {
          resolve({ ok: true, shortId: parseBackgrounded(stdout) });
        } else {
          resolve({
            ok: false,
            error: describeError(error, PLAN_COMMAND),
            timedOut: error.killed === true,
          });
        }
      }
    );
  });

/**
 * Continues a stopped background session with `text` as its next prompt,
 * in the background under the same id. Only the FULL session ID does that:
 * a short id starts a broken copy. `--` keeps a message that starts with
 * `-` from being read as a flag; the message is one argv entry.
 */
const messageArgs = (sessionId: string, text: string): string[] => [
  "--bg",
  "--resume",
  sessionId,
  "--",
  text,
];

/** How `--bg --resume` went: it `woke` the session itself, or it started
 * a `copy` (the session was still running), or the output is unknown. */
type MessageOutcome =
  | { kind: "woke" }
  | { kind: "copy"; id?: string }
  | { kind: "unknown" };

// `note: woke session <id> with its saved options (…)`, then
// `backgrounded · <id> · <name>`.
const WOKE_PATTERN = /woke session ([0-9a-f]{8})\b/;
// `… so this started a copy as <id>.` or `started a copy of that
// conversation as <id>.`
const COPY_PATTERN = /started a copy\b[^\n]*?\bas ([0-9a-f]{8})\b/;

/** Reads the CLI's output for session `shortId` (its first 8 characters). */
const parseMessageOutcome = (
  output: string,
  shortId: string
): MessageOutcome => {
  // The note line first: a job name in the `backgrounded` line could
  // contain any text.
  if (WOKE_PATTERN.exec(output)?.[1] === shortId) {
    return { kind: "woke" };
  }
  const copy = COPY_PATTERN.exec(output);
  if (copy !== null) {
    return { kind: "copy", id: copy[1] };
  }
  if (/started a copy\b/.test(output)) {
    return { kind: "copy" };
  }
  const started = parseBackgrounded(output);
  if (started === undefined) {
    return { kind: "unknown" };
  }
  // Another id started means a copy, whatever the note said.
  return started === shortId ? { kind: "woke" } : { kind: "copy", id: started };
};

type MessageResult =
  | { ok: true; outcome: MessageOutcome }
  | { ok: false; error: string };

const MESSAGE_COMMAND = "`claude --bg --resume`";

/** Sends the message, without a shell. Output that shows the session woke
 * counts even when the CLI exits with an error or times out. */
const runMessage = (
  claudePath: string,
  cwd: string | undefined,
  sessionId: string,
  args: string[]
): Promise<MessageResult> =>
  new Promise((resolve) => {
    execFile(
      claudePath,
      args,
      {
        cwd,
        timeout: BACKGROUND_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        const output = `${stdout}\n${stderr}`;
        if (UNTRUSTED_PATTERN.test(output)) {
          resolve({ ok: false, error: UNTRUSTED_ERROR });
          return;
        }
        const outcome = parseMessageOutcome(output, sessionId.slice(0, 8));
        if (error === null || outcome.kind !== "unknown") {
          resolve({ ok: true, outcome });
        } else {
          resolve({ ok: false, error: describeError(error, MESSAGE_COMMAND) });
        }
      }
    );
  });

export type { AgentsEntry, CliResult };
export {
  attachArgs,
  isSessionId,
  messageArgs,
  modeArgs,
  parseAgentsJson,
  parseBackgrounded,
  parseMessageOutcome,
  planRunArgs,
  resumeArgs,
  runAgentsCli,
  runMessage,
  runPlanInBackground,
  runStop,
  startsWithArgs,
  stopArgs,
};
