import {
  answeredInput,
  QUESTION_TOOL,
} from "~/adapters/claude-code/question-prompt";
import type { ApprovalDecision } from "~/core/types";

// What the hook prints for a window's decision, built only from the hook's
// own copy of the prompt (see approval-protocol.ts for what a reply can do).

/** The plan approval prompt. */
const PLAN_TOOL = "ExitPlanMode";
/** The permission mode an approved plan switches its session to. */
const MODE_AFTER_PLAN = "acceptEdits";

const DENY_MESSAGE = "Denied from the Agent Situation Room dashboard.";
const HANDOFF_MESSAGE =
  "The user handed this plan to a background /ship-feature job from the Agent Situation Room dashboard. Do not implement it here.";

/**
 * The documented decision: `behavior` alone (and a deny reason). Approving a
 * plan also echoes the hook's own `toolInput` unchanged and switches the
 * session (only) to accept-edits mode. A plan is denied only when handed
 * off: with a fixed message, and `interrupt` so the chat stops instead of
 * carrying on in plan mode. A `handoff` of anything else is no decision. A
 * question is only answered, with options it offers, and nothing else is.
 */
const decisionFor = (
  decision: ApprovalDecision,
  toolName: string,
  toolInput: unknown
) => {
  if (typeof decision !== "string") {
    const updatedInput =
      toolName === QUESTION_TOOL
        ? answeredInput(toolInput, decision.choices)
        : undefined;
    return updatedInput === undefined
      ? undefined
      : { behavior: "allow", updatedInput };
  }
  if (toolName === QUESTION_TOOL) {
    return undefined;
  }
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
  decision: ApprovalDecision,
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

export { hookOutput, PLAN_TOOL };
