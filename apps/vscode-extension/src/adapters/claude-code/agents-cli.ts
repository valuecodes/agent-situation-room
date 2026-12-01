import { execFile } from "node:child_process";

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

type BackgroundResult =
  | { ok: true; copyId?: string }
  | { ok: false; error: string };

// Starting the background service can take a few seconds the first time.
const BACKGROUND_TIMEOUT_MS = 30_000;
const BACKGROUND_COMMAND = "`claude --resume --bg`";
// Printed when the session is still open in another Claude Code process.
const COPY_PATTERN = /started a copy as ([0-9a-f]{8})\b/i;
// `--bg` refuses to run in a folder the user has not trusted yet.
const UNTRUSTED_PATTERN = /workspace not trusted/i;
const UNTRUSTED_ERROR =
  "Claude Code does not trust this folder yet: run `claude` there once and accept the trust prompt.";

/** A prompt starting with `-` would be read as a CLI option. */
const isSafePrompt = (prompt: string) => !prompt.trimStart().startsWith("-");

/** `claude --resume <id> --bg [prompt]`: continues it under the same ID. */
const backgroundArgs = (sessionId: string, prompt?: string): string[] => {
  const text = prompt?.trim() ?? "";
  return text.length > 0 && isSafePrompt(text)
    ? ["--resume", sessionId, "--bg", text]
    : ["--resume", sessionId, "--bg"];
};

/** `claude attach` takes the short id: the session ID's first 8 characters. */
const attachArgs = (sessionId: string): string[] => [
  "attach",
  sessionId.slice(0, 8),
];

/** Reads `--bg` output only for the documented "started a copy" note. */
const parseBackgroundOutput = (stdout: string): BackgroundResult => {
  const copyId = COPY_PATTERN.exec(stdout)?.[1];
  return copyId === undefined
    ? { ok: true }
    : { ok: true, copyId: copyId.toLowerCase() };
};

/** Runs `claude --resume <id> --bg` in the session's folder, without a shell. */
const runBackground = (
  claudePath: string,
  sessionId: string,
  cwd: string,
  prompt?: string
): Promise<BackgroundResult> =>
  new Promise((resolve) => {
    execFile(
      claudePath,
      backgroundArgs(sessionId, prompt),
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
          resolve({ ok: false, error: UNTRUSTED_ERROR });
        } else if (error === null) {
          resolve(parseBackgroundOutput(stdout));
        } else {
          resolve({
            ok: false,
            error: describeError(error, BACKGROUND_COMMAND),
          });
        }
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
const planRunArgs = (name: string, planFile: string): string[] => [
  "--bg",
  "--name",
  name,
  "--permission-mode",
  "auto",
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

export type { AgentsEntry, CliResult };
export {
  attachArgs,
  backgroundArgs,
  isSafePrompt,
  parseAgentsJson,
  parseBackgrounded,
  parseBackgroundOutput,
  planRunArgs,
  runAgentsCli,
  runBackground,
  runPlanInBackground,
};
