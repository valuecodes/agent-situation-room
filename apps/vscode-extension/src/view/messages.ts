import { checkMessage } from "~/core/message-text";
import type { Place } from "~/core/order";
import { isPermissionMode } from "~/core/permission-modes";
import type { PermissionMode } from "~/core/permission-modes";
import { parseChoices } from "~/core/prompts";
import type { Bucket, Recap, Section } from "~/core/sections";
import type {
  PendingQuestion,
  PromptQuestion,
  SessionStatus,
} from "~/core/types";

// Messages between the extension host and the dashboard webview. The webview
// only ever sends a session key (and, to answer a prompt, that prompt's id
// and any picked option indexes); the host resolves them against its own
// lists. The one exception is a message typed into a row's message box: its
// text is checked here and again before sending, and goes to the CLI as one
// argument. Conversation content: never stored or logged.

type OpenAction = "chat" | "folder" | "none";

type SessionRow = {
  key: string;
  provider: string;
  title: string;
  projectPath?: string;
  lastActivity?: number;
  status: SessionStatus;
  statusDetail?: string;
  live: boolean;
  /** A background session: attach to it instead of opening it. */
  background: boolean;
  /** Its plan can be run in a fresh background session. */
  canRunPlan: boolean;
  /** A running background job that can be stopped. */
  canStop: boolean;
  /** Not openable as a chat here, but it resumes in a terminal in this
   * window (or shows the terminal it already runs in). */
  canResumeHere: boolean;
  /** Takes a message as its next prompt, run in the background: a
   * background session, or a chat no process runs (see `canMessage`). */
  canMessage: boolean;
  /** A message to it is being sent now. */
  sending: boolean;
  /** Not running, and it resumes in a terminal here in a mode picked
   * from its mode dropdown. */
  canResumeInMode: boolean;
  /** A job still starting: shown in its chat's place, with no actions. */
  placeholder?: boolean;
  /** Completed because the user marked it (so it can be reopened). */
  manuallyCompleted: boolean;
  /** What Done also ends: a running background job, or this window's
   * terminal the chat runs in. */
  doneStops?: "job" | "terminal";
  open: OpenAction;
  openReason?: string;
  bucket: Bucket;
  section: Section;
  /** When it was pinned (pinned rows only). */
  pinnedAt?: number;
  /** Until when it is snoozed (snoozed rows only). */
  snoozedUntil?: number;
  /** When a running session entered its current status. */
  statusSince?: number;
  /** One line of what it is doing (conversation content, shown only). */
  preview?: string;
  /** The questions it waits on you to answer in the chat, read only
   * (conversation content, shown only). */
  questions?: PendingQuestion[];
  /** Context window use as of its last reply. */
  context?: RowContext;
  /** The permission mode it ran in as of its last prompt. */
  permissionMode?: PermissionMode;
  /** A permission prompt the dashboard can answer (conversation content,
   * shown only). An answer names its `id`, so it applies only to the very
   * prompt shown. */
  approval?: RowApproval;
};

type RowApproval = {
  id: string;
  toolName: string;
  /** The subagent that asks, when not the chat itself. */
  agentType?: string;
  /** Claude's one-line description of the call, shown first. */
  description?: string;
  /** The call as shown on the row: command, file change, other input. */
  detail: string;
  /** Shown in full: it can be allowed here, not only denied. */
  complete: boolean;
  /** A plan approval (Approve in accept edits, and Open Plan), a question
   * (its options), or a tool call (Allow and Deny). */
  kind: "tool" | "plan" | "question";
  /** What a question prompt asks. */
  questions?: PromptQuestion[];
};

type RowContext = {
  tokens: number;
  /** The window size assumed (see `contextWindowTokens`). */
  window: number;
  model?: string;
};

type DashboardState = {
  rows: SessionRow[];
  /** Counts over all projects, for the view badge. */
  recap: Recap;
  /** This window's first folder, for the "Current project" filter. */
  currentProject?: string;
  errors: string[];
  updatedAt: number;
};

/** `messageSent`: the message typed for row `key` went out, so its box
 * empties and closes; after a failed send it keeps the text. */
type HostMessage =
  | { type: "state"; state: DashboardState }
  | { type: "messageSent"; key: string };

type KeyedAction =
  | "open"
  | "openFolder"
  | "markCompleted"
  | "reopen"
  | "pin"
  | "unpin"
  | "snooze"
  | "unsnooze"
  | "attach"
  | "resumeTerminal"
  | "runPlan"
  | "stopJob";

type ReorderMessage = {
  type: "reorder";
  key: string;
  target: string;
  place: Place;
};

/** Allow or deny the one permission prompt `id` shown on row `key`. */
type AnswerMessage = {
  type: "answerPermission";
  key: string;
  id: string;
  decision: "allow" | "deny";
};

/** Answer the question prompt `id` shown on row `key` with the picked option
 * indexes of each question. */
type AnswerQuestionMessage = {
  type: "answerQuestion";
  key: string;
  id: string;
  choices: number[][];
};

/** Open the plan of the plan approval `id` shown on row `key`. */
type OpenPlanMessage = { type: "openPlan"; key: string; id: string };

/** Ship the plan of the plan approval `id` shown on row `key` in a
 * background job, and stop that plan prompt. */
type ShipPlanMessage = { type: "shipPlan"; key: string; id: string };

/** Resume row `key`, which is not running, in a terminal tab here in
 * `mode`, picked from its mode dropdown. */
type SetModeMessage = { type: "setMode"; key: string; mode: PermissionMode };

/** Send `text`, typed into row `key`'s message box, as its next prompt. */
type SendMessage = { type: "sendMessage"; key: string; text: string };

type WebviewMessage =
  | { type: KeyedAction; key: string }
  | SendMessage
  | SetModeMessage
  | ReorderMessage
  | AnswerMessage
  | AnswerQuestionMessage
  | OpenPlanMessage
  | ShipPlanMessage
  | { type: "refresh" }
  | { type: "ready" };

const KEYED_ACTIONS = new Set<string>([
  "open",
  "openFolder",
  "markCompleted",
  "reopen",
  "pin",
  "unpin",
  "snooze",
  "unsnooze",
  "attach",
  "resumeTerminal",
  "runPlan",
  "stopJob",
]);
const MAX_KEY_LENGTH = 200;

const isKeyedAction = (value: string): value is KeyedAction =>
  KEYED_ACTIONS.has(value);

const isKey = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_KEY_LENGTH;

/** Validates an inbound webview message; anything unexpected is dropped. */
const parseWebviewMessage = (value: unknown): WebviewMessage | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { type, key, target, place, id, decision, text, ...rest } = value as {
    type?: unknown;
    key?: unknown;
    target?: unknown;
    place?: unknown;
    id?: unknown;
    decision?: unknown;
    text?: unknown;
    choices?: unknown;
    mode?: unknown;
  };
  if (type === "refresh" || type === "ready") {
    return { type };
  }
  if (
    type === "sendMessage" &&
    isKey(key) &&
    typeof text === "string" &&
    checkMessage(text) === undefined
  ) {
    return { type, key, text };
  }
  if (type === "setMode" && isKey(key) && isPermissionMode(rest.mode)) {
    return { type, key, mode: rest.mode };
  }
  if (
    type === "answerPermission" &&
    isKey(key) &&
    isKey(id) &&
    (decision === "allow" || decision === "deny")
  ) {
    return { type, key, id, decision };
  }
  if (type === "answerQuestion" && isKey(key) && isKey(id)) {
    const choices = parseChoices(rest.choices);
    return choices === undefined ? undefined : { type, key, id, choices };
  }
  if ((type === "openPlan" || type === "shipPlan") && isKey(key) && isKey(id)) {
    return { type, key, id };
  }
  if (
    type === "reorder" &&
    isKey(key) &&
    isKey(target) &&
    (place === "before" || place === "after")
  ) {
    return { type, key, target, place };
  }
  if (typeof type === "string" && isKeyedAction(type) && isKey(key)) {
    return { type, key };
  }
  return undefined;
};

export type {
  DashboardState,
  HostMessage,
  KeyedAction,
  ReorderMessage,
  RowApproval,
  RowContext,
  SessionRow,
  WebviewMessage,
};
export { isKeyedAction, parseWebviewMessage };
