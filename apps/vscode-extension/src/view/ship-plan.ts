import * as vscode from "vscode";

import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession, PlanRun } from "~/core/types";
import { handOffPlan, isPendingPlan } from "~/view/approval-actions";

// Shipping a chat's plan with /ship-feature in a new background job: the
// row's ▶ (Run in background), and Ship in Background on a plan approval,
// which also answers that plan prompt once the job has started.

/** A job being started for a chat, shown before `claude agents` lists it. */
type StartingJob = {
  title: string;
  provider: string;
  projectPath?: string;
  since: number;
};

type ShipDeps = {
  store: SessionStore;
  /** Chats whose plan is being started right now. */
  running: Set<string>;
  /** Source chat key -> its job, until the job's own row is listed. */
  starting: Map<string, StartingJob>;
  refresh: () => void;
};

const RUN_PLAN_CONFIRM = "Run in Background";

const SHIP_DETAIL =
  "Runs /ship-feature with the chat's plan in a new background session (auto permission mode). It makes its own worktree and branch.";
const HANDOFF_DETAIL = `${SHIP_DETAIL} Once it starts, this chat's plan prompt is answered and the chat stops, so it does not implement the plan too.`;

const planAnswered = (session: AgentSession) =>
  `The plan approval in "${session.title}" was already answered or has changed: check the row again.`;

/**
 * Ships the chat's plan with `/ship-feature` in a new background job (▶).
 * With `handoffId` (Ship in Background on a plan approval), that plan prompt
 * must still be pending, before and after the dialog, and is answered only
 * once a job has started: the chat is told and stops, so it does not
 * implement the plan too. A failed launch leaves the prompt as it was.
 */
const shipPlan = async (
  deps: ShipDeps,
  session: AgentSession,
  adapter: AgentAdapter,
  handoffId?: string
) => {
  const { store, running, starting } = deps;
  const background = adapter.background;
  if (
    running.has(session.key) ||
    store.snapshot().manual.has(session.key) ||
    background?.canRunPlan(session).ok !== true
  ) {
    return;
  }
  /** The session while it still shows plan approval `handoffId`. */
  const pendingSession = () => {
    const current = store.find(session.key);
    return current !== undefined &&
      handoffId !== undefined &&
      isPendingPlan(current, adapter, handoffId)
      ? current
      : undefined;
  };
  const stillPending = () =>
    handoffId === undefined || pendingSession() !== undefined;
  if (!stillPending()) {
    void vscode.window.showInformationMessage(planAnswered(session));
    return;
  }
  // Held from the dialog through the launch, so repeated clicks neither
  // stack dialogs nor start a second job.
  running.add(session.key);
  // A job edits code and pushes from a fresh worktree: never on one stray
  // click.
  const choice = await vscode.window.showWarningMessage(
    `Ship the plan from "${session.title}" in the background?`,
    {
      modal: true,
      detail: handoffId === undefined ? SHIP_DETAIL : HANDOFF_DETAIL,
    },
    RUN_PLAN_CONFIRM
  );
  // Marked done while the dialog was open: its plan is settled. A plan
  // answered in the chat meanwhile is not shipped from here.
  const confirmed = choice === RUN_PLAN_CONFIRM;
  const pending = stillPending();
  if (!confirmed || store.snapshot().manual.has(session.key) || !pending) {
    running.delete(session.key);
    if (confirmed && !pending) {
      void vscode.window.showInformationMessage(planAnswered(session));
    }
    return;
  }
  // Taken before marking it done: a done chat no longer reads as waiting on
  // the prompt, but the prompt itself still is.
  const waiting = pendingSession();
  // At once, before the launch: a starting row takes the chat's place (the
  // chat goes to Done; Reopen brings it back). Undone on failure.
  starting.set(session.key, {
    title: background.jobTitle(session),
    provider: adapter.displayName,
    projectPath: session.projectPath,
    since: Date.now(),
  });
  await store.markCompleted(session.key);
  let run: PlanRun = "failed";
  try {
    run = await background.runPlan(session);
  } finally {
    running.delete(session.key);
    // Only a job started now takes over this prompt's plan: one already
    // running under the same name may be another chat's, so the chat and
    // its prompt stay as they were.
    if (run === "failed" || (handoffId !== undefined && run !== "started")) {
      starting.delete(session.key);
      await store.reopen(session.key);
    }
  }
  if (
    handoffId !== undefined &&
    run === "started" &&
    (waiting === undefined || !handOffPlan(waiting, adapter, handoffId))
  ) {
    void vscode.window.showInformationMessage(
      `The job started, but the plan prompt in "${session.title}" was already answered: check the chat.`
    );
  }
  deps.refresh();
};

export type { StartingJob };
export { shipPlan };
