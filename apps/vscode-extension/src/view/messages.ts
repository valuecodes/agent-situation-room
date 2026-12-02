import type { Place } from "~/core/order";
import type { Bucket, Recap, Section } from "~/core/sections";
import type { SessionStatus } from "~/core/types";

// Messages between the extension host and the dashboard webview. The webview
// only ever sends a session key; the host resolves it against its own list.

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
  /** A job still starting: shown in its chat's place, with no actions. */
  placeholder?: boolean;
  /** Completed because the user marked it (so it can be reopened). */
  manuallyCompleted: boolean;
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
  /** Context window use as of its last reply. */
  context?: RowContext;
  /** A permission prompt the dashboard can answer (conversation content,
   * shown only). The host answers the prompt pending when it is clicked. */
  approval?: RowApproval;
};

type RowApproval = {
  /** The tool and its main argument. */
  line: string;
  /** Shown in full: it can be allowed here, not only denied. */
  complete: boolean;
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

type HostMessage = { type: "state"; state: DashboardState };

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
  | "runPlan"
  | "stopJob"
  | "allowPermission"
  | "denyPermission";

type ReorderMessage = {
  type: "reorder";
  key: string;
  target: string;
  place: Place;
};

type WebviewMessage =
  | { type: KeyedAction; key: string }
  | ReorderMessage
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
  "runPlan",
  "stopJob",
  "allowPermission",
  "denyPermission",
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
  const { type, key, target, place } = value as {
    type?: unknown;
    key?: unknown;
    target?: unknown;
    place?: unknown;
  };
  if (type === "refresh" || type === "ready") {
    return { type };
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
  RowContext,
  SessionRow,
  WebviewMessage,
};
export { isKeyedAction, parseWebviewMessage };
