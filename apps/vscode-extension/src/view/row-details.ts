import type { AgentSession, ContextUse, SessionStatus } from "~/core/types";
import type { RowContext } from "~/view/messages";

/** Statuses a running session holds for a while: shown with how long. */
const TIMED = new Set<SessionStatus>([
  "permission",
  "question",
  "idle",
  "in-progress",
]);

/** Chats with a 1M window pass the configured window: assume 1M then. */
const LARGE_WINDOW = 1_000_000;

/** When a running session entered its status; nothing for anything else. */
const statusSinceOf = (
  session: AgentSession,
  since: ReadonlyMap<string, number>
): number | undefined =>
  session.live && TIMED.has(session.status)
    ? since.get(session.key)
    : undefined;

/** Context use with the window it is measured against. */
const rowContext = (
  context: ContextUse | undefined,
  window: number
): RowContext | undefined =>
  context === undefined
    ? undefined
    : {
        ...context,
        window:
          context.tokens > window ? Math.max(window, LARGE_WINDOW) : window,
      };

export { rowContext, statusSinceOf };
