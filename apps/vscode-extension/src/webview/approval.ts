import type { SessionRow, WebviewMessage } from "~/view/messages";
import { el } from "~/webview/dom";
import { isLongDetail } from "~/webview/format";

// A permission prompt on its row: the call in full, then Allow and Deny. One
// click answers, so the call must be on screen first: a long one is folded
// to a few lines and Allow waits until it is expanded. Each answer names the
// prompt it was shown for, so a prompt that changed meanwhile is not answered.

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

const renderApproval = (
  row: SessionRow,
  approval: Approval,
  expanded: boolean
) => {
  const long = isLongDetail(approval.detail);
  const folded = long && !expanded;
  const part = el("div", "approval");
  if (approval.description !== undefined) {
    part.append(el("div", "approval-description", approval.description));
  }
  part.append(
    el("div", "approval-tool", approval.toolName),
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
  | { kind: "answer"; message: WebviewMessage }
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
  const { answer, key, id, toggleApproval } = button.dataset;
  if (toggleApproval !== undefined) {
    return { kind: "toggle", id: toggleApproval };
  }
  if (
    (answer === "allow" || answer === "deny") &&
    key !== undefined &&
    id !== undefined
  ) {
    return {
      kind: "answer",
      message: { type: "answerPermission", key, id, decision: answer },
    };
  }
  return undefined;
};

/** Inside an approval box: reading or selecting the call opens nothing. */
const isInApproval = (node: EventTarget | null) =>
  node instanceof Element && node.closest(".approval") !== null;

export { approvalClick, isInApproval, renderApproval };
