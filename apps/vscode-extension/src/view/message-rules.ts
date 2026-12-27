import type { AgentAdapter, AgentSession } from "~/core/types";

/**
 * Which rows get a message box. A background session takes one whether it
 * runs or not (it is stopped first). Any other chat takes one only while no
 * process runs it: it then continues in the background with the message.
 * A running chat (open in the chat panel, a terminal or another window)
 * cannot be typed into from outside, and resuming it would start a copy.
 */
const canMessage = (
  session: AgentSession,
  adapter: AgentAdapter | undefined
): boolean => {
  if (adapter?.background === undefined) {
    return false;
  }
  if (session.background === true) {
    return true;
  }
  return !session.live && session.projectPath !== undefined;
};

export { canMessage };
