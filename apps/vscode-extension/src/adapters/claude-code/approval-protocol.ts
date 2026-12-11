import { createHmac, timingSafeEqual } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

// The wire format between the PermissionRequest hook script (one per pending
// prompt) and the VS Code windows that can answer it. Newline-delimited JSON
// over Unix sockets in a folder only this user can open. Plain Node: shared by
// the hook script bundle and the extension host.
//
// A window's reply is only `allow`, `deny` or `handoff`. For a tool call the
// hook sends just that (a `handoff` there gives no decision at all). A plan
// approval (`ExitPlanMode`) cannot be allowed without `updatedInput`: the
// hook echoes back its own copy of the call's input, unchanged, and switches
// that one session to accept-edits mode, the way the chat's own approve
// option does. A plan's `handoff` (its plan went to a background job) denies
// it with a fixed message and stops the chat, so it does not carry on by
// itself. Nothing a window sends ends up in any of these, so no reply can
// change a command or a plan, or add a lasting permission rule: the most a
// reply can do is answer the one prompt it was sent for. A reply counts only
// when signed with the key that turning approvals on created, so a socket that
// merely sits in the folder cannot answer.

type Decision = "allow" | "deny" | "handoff";

const isDecision = (value: unknown): value is Decision =>
  value === "allow" || value === "deny" || value === "handoff";

type ApprovalRequest = {
  type: "request";
  /** Random per prompt: a reply must name it. */
  id: string;
  sessionId: string;
  toolName: string;
  toolInput: unknown;
  /** Set when a subagent of the session asks (e.g. `general-purpose`):
   * shown on the row only. */
  agentType?: string;
};

/**
 * Short on purpose: a Unix socket path must stay under about 104 bytes. The
 * hook and every window derive it from the home folder alone, so a different
 * environment (e.g. `XDG_*` values) cannot split them.
 */
const approvalsDir = (home: string = homedir()): string =>
  join(home, ".cache", "agent-situation-room", "approvals");

/** The signing key, next to the hook script in the extension's storage. */
const KEY_FILE = "approval.key";
const KEY_BYTES = 32;

const MAX_SOCKET_PATH = 100;
/** Caps one JSON line; a larger prompt is not forwarded. */
const MAX_LINE_BYTES = 512 * 1024;
const MAX_ID_LENGTH = 100;
const MAX_TOOL_NAME_LENGTH = 200;
const MAX_AGENT_TYPE_LENGTH = 100;

/**
 * Prompts the hook never forwards: a question needs an answer that allow or
 * deny cannot give, and answering a question stays in the chat.
 */
const NEVER_FORWARDED = new Set(["AskUserQuestion"]);

/** The plan approval prompt. */
const PLAN_TOOL = "ExitPlanMode";
/** The permission mode an approved plan switches its session to. */
const MODE_AFTER_PLAN = "acceptEdits";

const DENY_MESSAGE = "Denied from the Agent Situation Room dashboard.";
const HANDOFF_MESSAGE =
  "The user handed this plan to a background /ship-feature job from the Agent Situation Room dashboard. Do not implement it here.";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A plan prompt carries the plan text; without it, it is not forwarded. */
const isPlanInput = (toolInput: unknown) =>
  isRecord(toolInput) && typeof toolInput.plan === "string";

const isShortString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

/** A subagent's type, when the field is a short string; else left out. */
const agentTypeOf = (value: unknown): { agentType?: string } =>
  isShortString(value, MAX_AGENT_TYPE_LENGTH) ? { agentType: value } : {};

/** The PermissionRequest hook's stdin, as a request for the windows. */
const requestFromHookInput = (
  input: unknown,
  id: string
): ApprovalRequest | undefined => {
  if (!isRecord(input) || input.hook_event_name !== "PermissionRequest") {
    return undefined;
  }
  const { session_id: sessionId, tool_name: toolName } = input;
  if (
    !isShortString(sessionId, MAX_ID_LENGTH) ||
    !isShortString(toolName, MAX_TOOL_NAME_LENGTH) ||
    NEVER_FORWARDED.has(toolName) ||
    (toolName === PLAN_TOOL && !isPlanInput(input.tool_input))
  ) {
    return undefined;
  }
  // A subagent's prompt carries the parent's session ID, so it is answered
  // on the parent's row; its type says who asks.
  return {
    type: "request",
    id,
    sessionId,
    toolName,
    toolInput: input.tool_input,
    ...agentTypeOf(input.agent_type),
  };
};

const parseRequest = (value: unknown): ApprovalRequest | undefined => {
  if (!isRecord(value) || value.type !== "request") {
    return undefined;
  }
  const { id, sessionId, toolName, toolInput } = value;
  if (
    !isShortString(id, MAX_ID_LENGTH) ||
    !isShortString(sessionId, MAX_ID_LENGTH) ||
    !isShortString(toolName, MAX_TOOL_NAME_LENGTH)
  ) {
    return undefined;
  }
  return {
    type: "request",
    id,
    sessionId,
    toolName,
    toolInput,
    ...agentTypeOf(value.agentType),
  };
};

const isKey = (key: Buffer) => key.length === KEY_BYTES;

const sign = (key: Buffer, id: string, decision: Decision) =>
  createHmac("sha256", key).update(`${id}:${decision}`).digest();

/** A window's signed reply, as one line. */
const replyLine = (key: Buffer, id: string, decision: Decision) =>
  `${JSON.stringify({
    type: "decision",
    id,
    decision,
    mac: sign(key, id, decision).toString("hex"),
  })}\n`;

/**
 * A window's reply, accepted only for the request it answers, with a known
 * decision and a valid signature.
 */
const parseReply = (
  value: unknown,
  id: string,
  key: Buffer
): Decision | undefined => {
  if (
    !isKey(key) ||
    !isRecord(value) ||
    value.type !== "decision" ||
    value.id !== id ||
    typeof value.mac !== "string"
  ) {
    return undefined;
  }
  const { decision } = value;
  if (!isDecision(decision)) {
    return undefined;
  }
  const expected = sign(key, id, decision);
  const given = Buffer.from(value.mac, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? decision
    : undefined;
};

/**
 * The documented decision: `behavior` alone (and a deny reason). Approving a
 * plan also echoes the hook's own `toolInput` unchanged and switches the
 * session (only) to accept-edits mode. A plan is denied only when handed
 * off: with a fixed message, and `interrupt` so the chat stops instead of
 * carrying on in plan mode. A `handoff` of anything else is no decision.
 */
const decisionFor = (
  decision: Decision,
  toolName: string,
  toolInput: unknown
) => {
  if (decision === "handoff") {
    return toolName === PLAN_TOOL
      ? { behavior: "deny", message: HANDOFF_MESSAGE, interrupt: true }
      : undefined;
  }
  if (decision === "deny") {
    return { behavior: "deny", message: DENY_MESSAGE };
  }
  return toolName === PLAN_TOOL
    ? {
        behavior: "allow",
        updatedInput: toolInput,
        updatedPermissions: [
          { type: "setMode", mode: MODE_AFTER_PLAN, destination: "session" },
        ],
      }
    : { behavior: "allow" };
};

/** What the hook prints for the prompt it read from its own stdin, or
 * `undefined` to print nothing (the prompt stays as Claude Code shows it). */
const hookOutput = (
  decision: Decision,
  toolName: string,
  toolInput: unknown
) => {
  const answer = decisionFor(decision, toolName, toolInput);
  return answer === undefined
    ? undefined
    : {
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision: answer,
        },
      };
};

/** Reads newline-delimited JSON; gives up on a line over the cap. */
const lineReader = (
  onValue: (value: unknown) => void,
  onOverflow: () => void
) => {
  let buffer = "";
  return (chunk: Buffer | string) => {
    buffer += chunk.toString();
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      try {
        onValue(JSON.parse(line) as unknown);
      } catch {
        // Not JSON: ignored, like any other unexpected message.
      }
      newline = buffer.indexOf("\n");
    }
    if (buffer.length > MAX_LINE_BYTES) {
      buffer = "";
      onOverflow();
    }
  };
};

/** One line of the prompt for the dashboard, and the full text to confirm. */
type ApprovalSummary = {
  /** The tool and its main argument, for the row. */
  line: string;
  /** What the confirmation shows. */
  detail: string;
  /** False when `detail` had to be cut: then it is answered in the chat. */
  complete: boolean;
  /** Claude's one-line description of the call, when the tool has one. */
  description?: string;
  /** A plan approval rather than a tool call. */
  kind: "tool" | "plan";
  /** The plan's file, as Claude Code named it (checked before opening). */
  planFile?: string;
  /** The title Claude Code gives its own plan tab for this plan. */
  planTabTitle?: string;
};

const MAX_DETAIL = 4000;
const MAX_LINE = 300;

const oneLine = (text: string) => {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  return flat.length > MAX_LINE ? `${flat.slice(0, MAX_LINE - 1)}…` : flat;
};

const stringField = (input: unknown, key: string): string | undefined => {
  if (!isRecord(input)) {
    return undefined;
  }
  const value = input[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

/** Like `stringField`, but an empty string counts (e.g. deleted text). */
const textField = (input: unknown, key: string): string => {
  const value = isRecord(input) ? input[key] : undefined;
  return typeof value === "string" ? value : "";
};

const asJson = (value: unknown): string => {
  try {
    // `undefined` for a value JSON cannot hold (e.g. no input at all).
    const json = JSON.stringify(value, null, 2) as string | undefined;
    return json ?? "";
  } catch {
    return "";
  }
};

const summary = (
  toolName: string,
  main: string,
  detail: string = main
): ApprovalSummary => {
  const complete = detail.length <= MAX_DETAIL;
  return {
    line: `${toolName}: ${oneLine(main)}`,
    detail: complete ? detail : `${detail.slice(0, MAX_DETAIL)}…`,
    complete,
    kind: "tool",
  };
};

/** The plan's title: its first heading, or else its first line. */
const planTitle = (plan: string) => {
  const lines = plan.split("\n").map((line) => line.trim());
  const heading = lines.find((line) => /^#+\s/.test(line));
  const title = (heading ?? lines.find((line) => line.length > 0) ?? "")
    .replace(/^#+\s*/, "")
    .replace(/^Plan:\s*/i, "");
  return title.length > 0 ? title : "(untitled)";
};

/** Claude Code's plan tab title when the plan has no usable `# heading`. */
const DEFAULT_PLAN_TAB_TITLE = "Claude’s Plan";

/**
 * The title Claude Code's VS Code extension gives its plan tab: the plan's
 * first line when it is a level-one heading, else its default title. Mirrors
 * that extension's own rule, so the dashboard can find the tab.
 */
const claudePlanTabTitle = (plan: string) => {
  const first = plan
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const title = /^#(?!#)\s+(.+?)(?:\s+#+)?\s*$/.exec(first ?? "")?.[1]?.trim();
  return title === undefined ||
    title.length === 0 ||
    /^#+$/.test(title) ||
    title.length > 200
    ? DEFAULT_PLAN_TAB_TITLE
    : title;
};

const EXCERPT_LINES = 3;

/**
 * The plan's first few lines of text, without headings or Markdown list and
 * quote markers: a glance at it, not the plan (that is what Open Plan is for).
 */
const planExcerpt = (plan: string) =>
  oneLine(
    plan
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !/^#+\s/.test(line))
      .slice(0, EXCERPT_LINES)
      .map((line) => line.replace(/^(?:[-*+>]|\d+[.)])\s+/, ""))
      .join(" ")
  );

/**
 * A plan approval: its title (shown first) and a short excerpt, and its file
 * to open. Approving it does not wait for it to be shown whole: the plan is
 * read in the chat or with Open Plan.
 */
const summarizePlan = (toolInput: unknown): ApprovalSummary => {
  const plan = textField(toolInput, "plan");
  const planFile = stringField(toolInput, "planFilePath");
  const title = oneLine(planTitle(plan));
  return {
    line: `Plan: ${title}`,
    detail: planExcerpt(plan),
    complete: true,
    description: title,
    kind: "plan",
    planTabTitle: claudePlanTabTitle(plan),
    ...(planFile === undefined ? {} : { planFile }),
  };
};

const editText = (edit: unknown) => {
  const every = isRecord(edit) && edit.replace_all === true;
  return `${every ? "Replace every occurrence of" : "Replace"}:\n${textField(edit, "old_string")}\n\nWith:\n${textField(edit, "new_string")}`;
};

/** The input fields each kind of detail shows itself. */
const BASH_FIELDS = ["command"];
const URL_FIELDS = ["url"];
const FILE_TOOL_FIELDS: Record<string, string[]> = {
  Edit: ["file_path", "old_string", "new_string", "replace_all"],
  MultiEdit: ["file_path", "edits"],
  Write: ["file_path", "content"],
  NotebookEdit: ["notebook_path", "new_source"],
};

/**
 * Adds every input field the detail does not show yet, so nothing that
 * changes what the call does (a cell, an edit mode, a timeout) is hidden.
 */
const withOtherInput = (
  detail: string,
  toolInput: unknown,
  shown: string[]
) => {
  if (!isRecord(toolInput)) {
    return detail;
  }
  const rest = Object.entries(toolInput).filter(
    ([field]) => !shown.includes(field)
  );
  return rest.length === 0
    ? detail
    : `${detail}\n\nOther input:\n${asJson(Object.fromEntries(rest))}`;
};

/** The change a file tool makes, as the confirmation shows it. */
const fileChange = (
  toolName: string,
  toolInput: unknown
): string | undefined => {
  switch (toolName) {
    case "Edit": {
      return editText(toolInput);
    }
    case "MultiEdit": {
      const edits = isRecord(toolInput) ? toolInput.edits : undefined;
      return Array.isArray(edits)
        ? edits.map((edit) => editText(edit)).join("\n\n")
        : undefined;
    }
    case "Write": {
      return `New content:\n${textField(toolInput, "content")}`;
    }
    case "NotebookEdit": {
      return `New cell source:\n${textField(toolInput, "new_source")}`;
    }
    default: {
      return undefined;
    }
  }
};

/**
 * Shows what the prompt decides: a Bash command in full, the file a file tool
 * changes together with the change itself, a URL, or the whole input for any
 * other tool, and in each case every other input field. Too long to show in
 * full means it can only be answered in the chat.
 */
const summarizeCall = (
  toolName: string,
  toolInput: unknown
): ApprovalSummary => {
  const command = stringField(toolInput, "command");
  if (toolName === "Bash" && command !== undefined) {
    return summary(
      toolName,
      command,
      withOtherInput(command, toolInput, BASH_FIELDS)
    );
  }
  const path =
    stringField(toolInput, "file_path") ??
    stringField(toolInput, "notebook_path");
  const change = fileChange(toolName, toolInput);
  const shown = FILE_TOOL_FIELDS[toolName];
  if (path !== undefined && change !== undefined && shown !== undefined) {
    return summary(
      toolName,
      path,
      withOtherInput(`${path}\n\n${change}`, toolInput, shown)
    );
  }
  const url = stringField(toolInput, "url");
  if (url !== undefined) {
    return summary(toolName, url, withOtherInput(url, toolInput, URL_FIELDS));
  }
  return summary(toolName, asJson(toolInput));
};

/**
 * The call as `summarizeCall` shows it, with Claude's own one-line
 * `description` of it (when the tool has one) taken out, to be shown above.
 * The description is Claude's wording: the call itself is still shown whole.
 */
const summarizeRequest = (
  toolName: string,
  toolInput: unknown
): ApprovalSummary => {
  if (toolName === PLAN_TOOL) {
    return summarizePlan(toolInput);
  }
  const description = stringField(toolInput, "description");
  if (description === undefined || !isRecord(toolInput)) {
    return summarizeCall(toolName, toolInput);
  }
  const { description: _shownAbove, ...call } = toolInput;
  return {
    ...summarizeCall(toolName, call),
    description: oneLine(description),
  };
};

export type { ApprovalRequest, Decision };
export {
  approvalsDir,
  hookOutput,
  KEY_BYTES,
  KEY_FILE,
  lineReader,
  MAX_SOCKET_PATH,
  parseReply,
  parseRequest,
  replyLine,
  requestFromHookInput,
  summarizeRequest,
};
