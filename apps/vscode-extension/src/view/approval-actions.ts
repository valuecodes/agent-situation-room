import type {
  AgentAdapter,
  AgentSession,
  ApprovalDecision,
} from "~/core/types";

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
 * another), or for an allow of a call too long to show.
 */
const answerApproval = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string,
  decision: ApprovalDecision
): boolean => {
  const approval = approvalOf(session, adapter);
  if (
    approval === undefined ||
    approval.id !== id ||
    (decision === "allow" && !approval.complete)
  ) {
    return false;
  }
  return adapter.approvals?.decide(session, id, decision) === true;
};

export { answerApproval, approvalOf };
