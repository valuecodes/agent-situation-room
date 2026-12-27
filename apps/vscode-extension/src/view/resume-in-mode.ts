import type { AgentAdapter, AgentSession } from "~/core/types";

/**
 * A chat that is not running resumes in a terminal here in a mode you
 * pick, from any folder. A running one changes mode only in the chat, and a
 * background job keeps its saved mode. Only while live status is known
 * (`liveKnown`): when it fails, every chat reads as not running, and a
 * resume could start a second copy of one that is.
 */
const canResumeInMode = (
  session: AgentSession,
  adapter: AgentAdapter | undefined,
  liveKnown: boolean
) =>
  liveKnown &&
  !session.live &&
  session.background !== true &&
  adapter?.terminal?.canResume(session).ok === true;

export { canResumeInMode };
