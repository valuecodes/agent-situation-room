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

/** The documented background `state` values. */
const fromState = (entry: AgentsEntry): MappedStatus => {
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

/** A job `claude agents` calls `done` while a turn runs in it. */
const isBusyDone = (entry: AgentsEntry): boolean =>
  entry.state === "done" && entry.status === "busy";

/** Whether a background job is still at work: working, blocked on you, or
 * running a turn after it was woken again (see `isBusyDone`). */
const isJobRunning = (entry: AgentsEntry): boolean =>
  entry.state === "working" || entry.state === "blocked" || isBusyDone(entry);

/** Maps one `claude agents --json` entry to the dashboard status. */
const mapClaudeStatus = (entry: AgentsEntry): MappedStatus => {
  // A background job's `state` is its lifecycle; `status` only tells whether
  // a turn is running, so it reads idle while the job waits between turns
  // (e.g. for CI). Only a wait on the user beats the state, and a running
  // turn beats `done`: a job woken again keeps `done` while it works.
  if (
    entry.kind === "background" &&
    entry.state !== undefined &&
    entry.status !== "waiting" &&
    !isBusyDone(entry)
  ) {
    return fromState(entry);
  }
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
  return fromState(entry);
};

/** Whether the entry describes a running process (status is live-only). */
const isLiveEntry = (entry: AgentsEntry): boolean =>
  entry.status !== undefined ||
  entry.state === "working" ||
  entry.state === "blocked";

export { isJobRunning, isLiveEntry, mapClaudeStatus };
