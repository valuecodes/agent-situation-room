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
const describeError = (error: {
  code?: string | number | null;
  killed?: boolean;
}) => {
  if (error.code === "ENOENT") {
    return "Claude CLI not found. Set `agentSituationRoom.claudePath` in your user settings.";
  }
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return "`claude agents --json` output was too large.";
  }
  if (error.killed === true) {
    return "`claude agents --json` timed out.";
  }
  return "`claude agents --json` failed. Is your Claude Code CLI up to date?";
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

export type { AgentsEntry, CliResult };
export { parseAgentsJson, runAgentsCli };
