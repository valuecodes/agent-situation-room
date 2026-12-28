import * as vscode from "vscode";

import type { SessionStore } from "~/core/session-store";
import type { AgentAdapter, AgentSession } from "~/core/types";
import { doneStopOf, turnRunning } from "~/view/done-stop";
import type { DoneStop } from "~/view/done-stop";

type DoneDeps = {
  store: SessionStore;
  /** Rows with a stop in flight (Done or Stop Job): one at a time. */
  stopping: Set<string>;
  /** Rows with a message being sent, which stops and wakes a job itself. */
  sending: ReadonlySet<string>;
  refresh: () => void;
};

const CONFIRM: Record<DoneStop, string> = {
  job: "Stop and Mark Done",
  terminal: "Close and Mark Done",
};

const question = (stop: DoneStop, title: string) =>
  stop === "job"
    ? `Stop the background job "${title}" and mark it done?`
    : `Close the terminal of "${title}" and mark it done?`;

const detail = (stop: DoneStop) =>
  stop === "job"
    ? "It is working right now: stopping ends its current turn. Its conversation is kept: attach to resume it."
    : "It is working right now: closing its terminal ends the chat and its current turn. Its conversation is kept: resume it later.";

/**
 * Done: marks it done and ends what this window can end (see `doneStopOf`).
 * Asks first only while a turn runs. The row is checked again after the
 * dialog: it may have finished, stopped or started a turn meanwhile. A job
 * that fails to stop is not marked (the stop shows why), like Stop Job.
 */
const markDone = async (
  deps: DoneDeps,
  session: AgentSession,
  adapter: AgentAdapter
) => {
  const { store, stopping } = deps;
  const stop = doneStopOf(session, adapter);
  if (stop === undefined) {
    await store.markCompleted(session.key);
    return;
  }
  if (stopping.has(session.key) || deps.sending.has(session.key)) {
    return;
  }
  stopping.add(session.key);
  try {
    if (turnRunning(session.status)) {
      const choice = await vscode.window.showWarningMessage(
        question(stop, session.title),
        { modal: true, detail: detail(stop) },
        CONFIRM[stop]
      );
      if (choice !== CONFIRM[stop]) {
        return;
      }
    }
    const current = store.find(session.key);
    if (current === undefined) {
      return;
    }
    const now = doneStopOf(current, adapter);
    const background = adapter.background;
    if (now === "job") {
      if (background === undefined || !(await background.stop(current))) {
        return;
      }
    } else if (now === "terminal") {
      await adapter.terminal?.close(current);
    }
    await store.markCompleted(current.key);
  } finally {
    stopping.delete(session.key);
  }
  deps.refresh();
};

export { markDone };
