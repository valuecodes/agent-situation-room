import type { AgentsEntry } from "~/adapters/claude-code/agents-cli";
import type { SessionStatus } from "~/core/types";

type MappedStatus = { status: SessionStatus; detail?: string };

// What the session waits for, from the documented `waitingFor` values
// (e.g. "permission prompt", "input needed"). Anything else is not guessed.
const fromWaitingFor = (
  waitingFor: string | undefined,
  fallback: MappedStatus
): MappedStatus => {
  if (waitingFor === undefined) {
    return fallback;
  }
  if (/permission/i.test(waitingFor)) {
    return { status: "permission", detail: waitingFor };
  }
  if (/input|question/i.test(waitingFor)) {
    return { status: "question", detail: waitingFor };
  }
  return { status: "unknown", detail: `Waiting for: ${waitingFor}` };
};

/** Maps one `claude agents --json` entry to the dashboard status. */
const mapClaudeStatus = (entry: AgentsEntry): MappedStatus => {
  switch (entry.status) {
    case "busy": {
      return { status: "in-progress" };
    }
    case "waiting": {
      return fromWaitingFor(entry.waitingFor, {
        status: "unknown",
        detail: "Waiting",
      });
    }
    case "idle": {
      return { status: "idle" };
    }
    case undefined:
    default: {
      break;
    }
  }
  switch (entry.state) {
    case "working": {
      return { status: "in-progress" };
    }
    case "blocked": {
      // Documented as blocked on the user; never hide it from attention.
      return fromWaitingFor(entry.waitingFor, {
        status: "question",
        detail: "Blocked: needs your input",
      });
    }
    case "done": {
      // Finished work waits for your review; only you settle it.
      return { status: "idle", detail: "Background task finished" };
    }
    case undefined: {
      return { status: "unknown" };
    }
    default: {
      return { status: "unknown", detail: `State: ${entry.state}` };
    }
  }
};

/** Whether the entry describes a running process (status is live-only). */
const isLiveEntry = (entry: AgentsEntry): boolean =>
  entry.status !== undefined ||
  entry.state === "working" ||
  entry.state === "blocked";

export { isLiveEntry, mapClaudeStatus };
