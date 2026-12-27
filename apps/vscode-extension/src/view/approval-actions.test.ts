import { describe, expect, it } from "vitest";

import type {
  AgentAdapter,
  AgentSession,
  ApprovalDecision,
  PendingApproval,
} from "~/core/types";
import {
  answerApproval,
  answerQuestion,
  approvalOf,
  handOffPlan,
  openApprovalPlan,
  rowApprovalOf,
} from "~/view/approval-actions";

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
  kind: "tool",
  receivedAt: 0,
  ...overrides,
});

const question = (text: string) =>
  pending({
    toolName: "AskUserQuestion",
    kind: "question",
    questions: [
      {
        question: text,
        multiSelect: false,
        options: [{ label: "A" }, { label: "B" }],
      },
    ],
  });

/** An adapter with one pending prompt; records what it was asked to decide. */
const adapterWith = (approval: PendingApproval | undefined) => {
  const decided: [string, ApprovalDecision][] = [];
  const opened: string[] = [];
  const chats: string[] = [];
  const adapter = {
    canOpen: () => ({ kind: "chat" }),
    open: (target: AgentSession) => {
      chats.push(target.key);
      return Promise.resolve();
    },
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
      openPlan: (_session: AgentSession, id: string) => {
        opened.push(id);
        return Promise.resolve(true);
      },
    },
  } as unknown as AgentAdapter;
  return { adapter, decided, opened, chats };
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

  it("approves a plan and opens its chat, but never denies one", () => {
    const { adapter, decided, chats } = adapterWith(pending({ kind: "plan" }));
    expect(answerApproval(session("permission"), adapter, "p1", "deny")).toBe(
      false
    );
    expect(chats).toEqual([]);
    expect(answerApproval(session("permission"), adapter, "p1", "allow")).toBe(
      true
    );
    expect(decided).toEqual([["p1", "allow"]]);
    expect(chats).toEqual(["claude-code:s1"]);
  });

  it("does not open the chat for an allowed tool call", () => {
    const { adapter, chats } = adapterWith(pending());
    answerApproval(session("permission"), adapter, "p1", "allow");
    expect(chats).toEqual([]);
  });

  it("opens only the plan of the plan approval still shown", async () => {
    const plan = adapterWith(pending({ kind: "plan", planFile: "/p/a.md" }));
    expect(
      await openApprovalPlan(session("permission"), plan.adapter, "p1")
    ).toBe(true);
    expect(
      await openApprovalPlan(session("permission"), plan.adapter, "p2")
    ).toBe(false);
    expect(
      await openApprovalPlan(session("in-progress"), plan.adapter, "p1")
    ).toBe(false);
    expect(plan.opened).toEqual(["p1"]);

    const tool = adapterWith(pending());
    expect(
      await openApprovalPlan(session("permission"), tool.adapter, "p1")
    ).toBe(false);
    expect(tool.opened).toEqual([]);
  });

  it("hands off only the plan approval still shown, without opening the chat", () => {
    const plan = adapterWith(pending({ kind: "plan" }));
    expect(handOffPlan(session("permission"), plan.adapter, "p2")).toBe(false);
    expect(handOffPlan(session("in-progress"), plan.adapter, "p1")).toBe(false);
    expect(handOffPlan(session("permission"), plan.adapter, "p1")).toBe(true);
    expect(plan.decided).toEqual([["p1", "handoff"]]);
    expect(plan.chats).toEqual([]);

    const tool = adapterWith(pending());
    expect(handOffPlan(session("permission"), tool.adapter, "p1")).toBe(false);
    expect(tool.decided).toEqual([]);
  });

  it("answers only the question still shown, with picks that fit", () => {
    const { adapter, decided, chats } = adapterWith(question("Which one?"));
    const waiting = session("question");
    expect(answerQuestion(waiting, adapter, "p2", [[0]])).toBe(false);
    expect(answerQuestion(waiting, adapter, "p1", [[2]])).toBe(false);
    expect(answerQuestion(waiting, adapter, "p1", [[]])).toBe(false);
    expect(answerQuestion(session("permission"), adapter, "p1", [[0]])).toBe(
      false
    );
    expect(answerApproval(waiting, adapter, "p1", "allow")).toBe(false);
    expect(answerApproval(waiting, adapter, "p1", "deny")).toBe(false);
    expect(decided).toEqual([]);

    expect(answerQuestion(waiting, adapter, "p1", [[1]])).toBe(true);
    expect(decided).toEqual([["p1", { choices: [[1]] }]]);
    expect(chats).toEqual([]);

    const tool = adapterWith(pending());
    expect(
      answerQuestion(session("permission"), tool.adapter, "p1", [[0]])
    ).toBe(false);
    expect(tool.decided).toEqual([]);
  });

  it("hides a question once the transcript shows another", () => {
    const long = `Which  one,\n${"really ".repeat(40)}?`;
    const shown = (text: string): AgentSession => ({
      ...session("question"),
      questions: [
        { question: text, multiSelect: false, options: [], moreOptions: 0 },
      ],
    });
    const { adapter } = adapterWith(question(long));
    const cut = `Which one, ${"really ".repeat(10)}`.trimEnd();
    expect(rowApprovalOf(shown(`${cut}…`), adapter)?.questions).toHaveLength(1);
    expect(rowApprovalOf(shown("Something else?"), adapter)).toBeUndefined();
    expect(rowApprovalOf(session("question"), adapter)).toBeDefined();
  });

  it("names the subagent on the row", () => {
    const { adapter } = adapterWith(pending({ agentType: "general-purpose" }));
    expect(rowApprovalOf(session("permission"), adapter)?.agentType).toBe(
      "general-purpose"
    );
  });

  it("gives the row the plan kind, but never the plan file's path", () => {
    const { adapter } = adapterWith(
      pending({ kind: "plan", planFile: "/p/a.md" })
    );
    const row = rowApprovalOf(session("permission"), adapter);
    expect(row).toMatchObject({ kind: "plan" });
    expect(JSON.stringify(row)).not.toContain("/p/a.md");
  });
});
