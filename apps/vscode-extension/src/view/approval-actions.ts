import type {
  AgentAdapter,
  AgentSession,
  ApprovalDecision,
} from "~/core/types";
import type { RowApproval } from "~/view/messages";

// Allow and Deny on a row waiting on a permission prompt. The row shows the
// call in full before either button can be used, so one click answers. The
// click names the prompt it was shown for, and only that prompt is answered.

/**
 * The prompt the dashboard can answer: only while the session itself reports
 * a permission wait, so a prompt already answered in the chat (whose hook may
 * still be running) never shows.
 */
const approvalOf = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
) =>
  session.status === "permission"
    ? adapter?.approvals?.pending(session)
    : undefined;

/**
 * Answers prompt `id` of the session. False, and nothing is answered, when
 * the row's prompt is no longer that one (answered elsewhere, or replaced by
 * another), for an allow of a call too long to show, or for a deny of a plan
 * (a plan is only approved or shipped here; anything else is said in the
 * chat). An approved plan also opens its chat, where the work now starts.
 * Shipping a plan goes through `handOffPlan` instead.
 */
const answerApproval = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string,
  decision: Exclude<ApprovalDecision, "handoff">
): boolean => {
  const approval = approvalOf(session, adapter);
  if (
    approval === undefined ||
    approval.id !== id ||
    (decision === "allow" && !approval.complete) ||
    (decision === "deny" && approval.kind === "plan")
  ) {
    return false;
  }
  if (adapter.approvals?.decide(session, id, decision) !== true) {
    return false;
  }
  // An approved plan starts the work: show it in the chat.
  if (approval.kind === "plan" && adapter.canOpen(session).kind === "chat") {
    // The plan is answered either way: a chat that fails to open is no error.
    adapter.open(session).catch(() => undefined);
  }
  return true;
};

/** Whether the row still shows plan approval `id`. */
const isPendingPlan = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string
): boolean => {
  const approval = approvalOf(session, adapter);
  return approval?.id === id && approval.kind === "plan";
};

/**
 * Answers plan approval `id` once its plan runs in a background job: the
 * chat is told so and stops, instead of implementing it too. False, and
 * nothing is answered, when the row no longer shows that plan.
 */
const handOffPlan = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string
): boolean =>
  isPendingPlan(session, adapter, id) &&
  adapter.approvals?.decide(session, id, "handoff") === true;

/**
 * Opens the plan of plan approval `id`, only while the row still shows that
 * very prompt. False when nothing was opened.
 */
const openApprovalPlan = async (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string
): Promise<boolean> => {
  if (!isPendingPlan(session, adapter, id)) {
    return false;
  }
  return (await adapter.approvals?.openPlan(session, id)) === true;
};

/** The prompt as its row shows it: never the plan file's path. */
const rowApprovalOf = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
): RowApproval | undefined => {
  const approval = approvalOf(session, adapter);
  return approval === undefined
    ? undefined
    : {
        id: approval.id,
        toolName: approval.toolName,
        agentType: approval.agentType,
        description: approval.description,
        detail: approval.detail,
        complete: approval.complete,
        kind: approval.kind,
      };
};

const planNotOpened = (session: AgentSession) =>
  `The plan in "${session.title}" could not be opened: it was already answered, or its file is not in the Claude Code plans folder.`;

export {
  answerApproval,
  approvalOf,
  handOffPlan,
  isPendingPlan,
  openApprovalPlan,
  planNotOpened,
  rowApprovalOf,
};
