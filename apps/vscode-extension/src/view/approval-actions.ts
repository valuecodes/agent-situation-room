import { fitsQuestions, waitStatusOf } from "~/core/prompts";
import type {
  AgentAdapter,
  AgentSession,
  PendingApproval,
  PendingQuestion,
  PromptQuestion,
} from "~/core/types";
import type { RowApproval } from "~/view/messages";

// Allow and Deny on a row waiting on a permission prompt, and the options of
// one waiting on a question. The row shows the call in full before either
// button can be used, so one click answers. The click names the prompt it was
// shown for, and only that prompt is answered.

/**
 * Whether the transcript's own questions (on one line, long ones cut with an
 * ellipsis) are the ones this prompt asks.
 */
const asksThese = (questions: PromptQuestion[], shown: PendingQuestion[]) =>
  questions.length === shown.length &&
  questions.every(({ question }, index) => {
    const text = question.replaceAll(/\s+/g, " ").trim();
    const other = shown[index]?.question ?? "";
    return other.endsWith("…")
      ? text.startsWith(other.slice(0, -1).trimEnd())
      : text === other;
  });

/**
 * Whether the session waits on this very prompt. One question can follow
 * another without the status changing, so a question must also be the one the
 * transcript shows, when that is read.
 */
const isWaitingOn = (session: AgentSession, approval: PendingApproval) =>
  session.status === waitStatusOf(approval.kind) &&
  (approval.questions === undefined ||
    session.questions === undefined ||
    asksThese(approval.questions, session.questions));

/**
 * The prompt the dashboard can answer: only while the session itself reports
 * that it waits on it, so a prompt already answered in the chat (whose hook
 * may still be running) never shows.
 */
const approvalOf = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
) => {
  const approval = adapter?.approvals?.pending(session);
  return approval !== undefined && isWaitingOn(session, approval)
    ? approval
    : undefined;
};

/**
 * Answers prompt `id` of the session. False, and nothing is answered, when
 * the row's prompt is no longer that one (answered elsewhere, or replaced by
 * another), for an allow of a call too long to show, or for a deny of a plan
 * (a plan is only approved or shipped here; anything else is said in the
 * chat). An approved plan also opens its chat, where the work now starts.
 * Shipping a plan goes through `handOffPlan` instead, and answering a
 * question through `answerQuestion`.
 */
const answerApproval = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string,
  decision: "allow" | "deny"
): boolean => {
  const approval = approvalOf(session, adapter);
  if (
    approval === undefined ||
    approval.id !== id ||
    approval.kind === "question" ||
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

/**
 * Answers question prompt `id` with the picked option indexes. False, and
 * nothing is answered, when the row no longer shows that prompt or the picks
 * do not answer every question.
 */
const answerQuestion = (
  session: AgentSession,
  adapter: AgentAdapter,
  id: string,
  choices: number[][]
): boolean => {
  const approval = approvalOf(session, adapter);
  return (
    approval?.id === id &&
    approval.questions !== undefined &&
    fitsQuestions(approval.questions, choices) &&
    adapter.approvals?.decide(session, id, { choices }) === true
  );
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
        questions: approval.questions,
      };
};

const planNotOpened = (session: AgentSession) =>
  `The plan in "${session.title}" could not be opened: it was already answered, or its file is not in the Claude Code plans folder.`;

export {
  answerApproval,
  answerQuestion,
  approvalOf,
  handOffPlan,
  isPendingPlan,
  openApprovalPlan,
  planNotOpened,
  rowApprovalOf,
};
