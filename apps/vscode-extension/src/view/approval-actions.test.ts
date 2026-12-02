import { describe, expect, it } from "vitest";

import type {
  AgentAdapter,
  AgentSession,
  ApprovalDecision,
  PendingApproval,
} from "~/core/types";
import { answerApproval, approvalOf } from "~/view/approval-actions";

const session = (status: AgentSession["status"]): AgentSession => ({
  key: "claude-code:s1",
  providerId: "claude-code",
  sessionId: "s1",
  title: "Fix login",
  status,
  live: true,
});

const pending = (
  overrides: Partial<PendingApproval> = {}
): PendingApproval => ({
  id: "p1",
  toolName: "Bash",
  line: "Bash: ls",
  detail: "ls",
  complete: true,
  receivedAt: 0,
  ...overrides,
});

/** An adapter with one pending prompt; records what it was asked to decide. */
const adapterWith = (approval: PendingApproval | undefined) => {
  const decided: [string, ApprovalDecision][] = [];
  const adapter = {
    approvals: {
      pending: () => approval,
      decide: (
        _session: AgentSession,
        id: string,
        decision: ApprovalDecision
      ) => {
        decided.push([id, decision]);
        return true;
      },
    },
  } as unknown as AgentAdapter;
  return { adapter, decided };
};

describe("approval actions", () => {
  it("shows a prompt only while the session waits on a permission", () => {
    const { adapter } = adapterWith(pending());
    expect(approvalOf(session("permission"), adapter)?.id).toBe("p1");
    expect(approvalOf(session("in-progress"), adapter)).toBeUndefined();
    expect(approvalOf(session("permission"), undefined)).toBeUndefined();
  });

  it("answers the prompt that was shown", () => {
    const { adapter, decided } = adapterWith(pending());
    expect(answerApproval(session("permission"), adapter, "p1", "allow")).toBe(
      true
    );
    expect(answerApproval(session("permission"), adapter, "p1", "deny")).toBe(
      true
    );
    expect(decided).toEqual([
      ["p1", "allow"],
      ["p1", "deny"],
    ]);
  });

  it("answers nothing when the prompt changed or went away", () => {
    const changed = adapterWith(pending({ id: "p2" }));
    expect(
      answerApproval(session("permission"), changed.adapter, "p1", "allow")
    ).toBe(false);
    expect(changed.decided).toEqual([]);

    const gone = adapterWith(pending());
    expect(
      answerApproval(session("in-progress"), gone.adapter, "p1", "deny")
    ).toBe(false);
    expect(gone.decided).toEqual([]);
  });

  it("never allows a call too long to show, but can deny it", () => {
    const { adapter, decided } = adapterWith(pending({ complete: false }));
    expect(answerApproval(session("permission"), adapter, "p1", "allow")).toBe(
      false
    );
    expect(answerApproval(session("permission"), adapter, "p1", "deny")).toBe(
      true
    );
    expect(decided).toEqual([["p1", "deny"]]);
  });
});
