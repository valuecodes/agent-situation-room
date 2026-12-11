import type { SessionRow, WebviewMessage } from "~/view/messages";
import { el } from "~/webview/dom";
import { isLongDetail } from "~/webview/format";

// A permission prompt on its row: the call in full, then Allow and Deny. One
// click answers, so the call must be on screen first: a long one is folded
// to a few lines and Allow waits until it is expanded. Each answer names the
// prompt it was shown for, so a prompt that changed meanwhile is not answered.
// A plan approval is compact instead: its title and a short excerpt, Approve
// (one click; the chat leaves plan mode in accept-edits mode, then the chat
// opens) and Open Plan to read it whole, in Claude Code's own plan tab when
// that is open. Ship in Background runs the plan with /ship-feature in a new
// background job instead, then stops the chat's plan prompt. Not approving a
// plan is done in the chat.

type Approval = NonNullable<SessionRow["approval"]>;

const answerButton = (
  label: string,
  decision: "allow" | "deny",
  row: SessionRow,
  approval: Approval
) => {
  const node = el("button", `text-button answer-${decision}`, label);
  node.type = "button";
  node.dataset.answer = decision;
  node.dataset.key = row.key;
  node.dataset.id = approval.id;
  return node;
};

const openPlanButton = (row: SessionRow, approval: Approval) => {
  const node = el("button", "text-button answer-deny", "Open Plan");
  node.type = "button";
  node.title = "Show the plan (Claude Code's plan tab when it is open)";
  node.dataset.openPlan = approval.id;
  node.dataset.key = row.key;
  return node;
};

const shipPlanButton = (row: SessionRow, approval: Approval) => {
  const node = el("button", "text-button answer-deny", "Ship in Background");
  node.type = "button";
  node.title =
    "Ship the plan with /ship-feature in a new background session (auto mode); this chat's plan prompt is then answered and the chat stops";
  node.dataset.shipPlan = approval.id;
  node.dataset.key = row.key;
  return node;
};

const renderPlan = (row: SessionRow, approval: Approval) => {
  const part = el("div", "approval plan");
  if (approval.description !== undefined) {
    part.append(el("div", "approval-plan-title", approval.description));
  }
  if (approval.detail.length > 0) {
    const excerpt = el("div", "approval-plan-excerpt", approval.detail);
    excerpt.title = approval.detail;
    part.append(excerpt);
  }
  const actions = el("div", "approval-actions");
  const approve = answerButton("Approve", "allow", row, approval);
  approve.title =
    "Approve the plan: the chat leaves plan mode in accept-edits mode";
  actions.append(approve);
  // Your other way to carry out a plan: /ship-feature, in a background job.
  if (row.canRunPlan) {
    actions.append(shipPlanButton(row, approval));
  }
  // Always offered: Claude Code's own plan tab may be open even when the
  // plan has no file the host can preview.
  actions.append(openPlanButton(row, approval));
  part.append(actions);
  return part;
};

const renderApproval = (
  row: SessionRow,
  approval: Approval,
  expanded: boolean
) => {
  if (approval.kind === "plan") {
    return renderPlan(row, approval);
  }
  const long = isLongDetail(approval.detail);
  const folded = long && !expanded;
  const part = el("div", "approval");
  if (approval.description !== undefined) {
    part.append(el("div", "approval-description", approval.description));
  }
  // Like the chat's own "Bash command · from the general-purpose agent".
  const tool =
    approval.agentType === undefined
      ? approval.toolName
      : `${approval.toolName} · from the ${approval.agentType} agent`;
  part.append(
    el("div", "approval-tool", tool),
    el(
      "pre",
      folded ? "approval-detail folded" : "approval-detail",
      approval.detail
    )
  );
  const actions = el("div", "approval-actions");
  if (long) {
    const toggle = el(
      "button",
      "link-button",
      expanded ? "Show less" : "Show all"
    );
    toggle.type = "button";
    toggle.dataset.toggleApproval = approval.id;
    actions.append(toggle);
  }
  if (approval.complete) {
    const allow = answerButton("Allow", "allow", row, approval);
    allow.disabled = folded;
    allow.title = folded
      ? "Show the whole call first"
      : "Allow this one call (no lasting permission)";
    actions.append(allow);
  } else {
    actions.append(
      el(
        "span",
        "approval-note",
        "Too long to show here: answer it in the chat."
      )
    );
  }
  const deny = answerButton("Deny", "deny", row, approval);
  deny.title = "Deny this one call";
  actions.append(deny);
  part.append(actions);
  return part;
};

type ApprovalClick =
  | { kind: "send"; message: WebviewMessage }
  | { kind: "toggle"; id: string };

/** What a click inside an approval box does, if anything. */
const approvalClick = (node: EventTarget | null): ApprovalClick | undefined => {
  if (!(node instanceof Element)) {
    return undefined;
  }
  const button = node.closest<HTMLButtonElement>("button");
  if (button === null || button.disabled) {
    return undefined;
  }
  const { answer, key, id, toggleApproval, openPlan, shipPlan } =
    button.dataset;
  if (toggleApproval !== undefined) {
    return { kind: "toggle", id: toggleApproval };
  }
  if (openPlan !== undefined && key !== undefined) {
    return { kind: "send", message: { type: "openPlan", key, id: openPlan } };
  }
  if (shipPlan !== undefined && key !== undefined) {
    return { kind: "send", message: { type: "shipPlan", key, id: shipPlan } };
  }
  if (
    (answer === "allow" || answer === "deny") &&
    key !== undefined &&
    id !== undefined
  ) {
    return {
      kind: "send",
      message: { type: "answerPermission", key, id, decision: answer },
    };
  }
  return undefined;
};

/** Inside an approval box: reading or selecting the call opens nothing. */
const isInApproval = (node: EventTarget | null) =>
  node instanceof Element && node.closest(".approval") !== null;

export { approvalClick, isInApproval, renderApproval };
