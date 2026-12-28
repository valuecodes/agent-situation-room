import type { AgentAdapter, AgentSession, SessionStatus } from "~/core/types";

/** What Done stops besides marking it: a running background `job`, or the
 * `terminal` of this window a chat runs in. */
type DoneStop = "job" | "terminal";

/** Only a background job that is still working or blocked can be stopped. */
const canStop = (session: AgentSession, adapter: AgentAdapter | undefined) =>
  adapter?.background !== undefined &&
  session.background === true &&
  session.jobRunning === true;

/**
 * Done ends what this window can end cleanly: a running job (`claude stop`
 * keeps its conversation) or a chat in a terminal of this window. A chat in
 * another terminal, window or the chat panel is only marked.
 */
const doneStopOf = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
): DoneStop | undefined => {
  if (canStop(session, adapter)) {
    return "job";
  }
  return adapter?.terminal?.canClose(session) === true ? "terminal" : undefined;
};

/** A turn is running right now: stopping would cut it off, so Done asks. */
const turnRunning = (status: SessionStatus) =>
  status === "in-progress" || status === "permission" || status === "question";

export type { DoneStop };
export { canStop, doneStopOf, turnRunning };
