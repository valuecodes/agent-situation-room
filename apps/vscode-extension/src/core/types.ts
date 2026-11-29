// Provider-agnostic model shared by the core, the adapters and the view.

type SessionStatus =
  | "in-progress"
  | "question"
  | "permission"
  | "idle"
  | "completed"
  | "unknown";

type AgentSession = {
  /** Stable across polls: `${providerId}:${sessionId}` (or a pid fallback). */
  key: string;
  providerId: string;
  /** Provider session ID, when the provider reported one. */
  sessionId?: string;
  title: string;
  /** Working directory the session runs in, when known. */
  projectPath?: string;
  /** Unix ms of the last observed activity, when known. */
  lastActivity?: number;
  status: SessionStatus;
  /** Extra context for the status, e.g. the raw "waiting for" reason. */
  statusDetail?: string;
  /** The provider reports a running process for it right now. */
  live: boolean;
  /** Opening it would resume this conversation, not start a fresh one. */
  resumable: boolean;
};

/** Metadata the core keeps for sessions it has seen live (no content). */
type RememberedSession = {
  key: string;
  providerId: string;
  sessionId: string;
  title: string;
  projectPath?: string;
  lastSeen: number;
};

type AdapterSnapshot = {
  sessions: AgentSession[];
  /** Set when live status could not be read; sessions are then stale. */
  error?: string;
};

/**
 * `chat`: open it now. `folder`: its folder must be added to this window
 * first. `none`: it cannot be opened (`reason` says why).
 */
type OpenCheck =
  | { kind: "chat" }
  | { kind: "folder"; reason: string }
  | { kind: "none"; reason: string };

type AgentAdapter = {
  id: string;
  displayName: string;
  /** Lists sessions; `remembered` are this provider's previously seen ones. */
  listSessions: (remembered: RememberedSession[]) => Promise<AdapterSnapshot>;
  canOpen: (session: AgentSession) => OpenCheck;
  open: (session: AgentSession) => Promise<void>;
  /**
   * Optional: calls `onActivity` when the provider likely changed state, so
   * the dashboard refreshes right away instead of waiting for the next poll.
   */
  watch?: (onActivity: () => void) => { dispose: () => void };
};

export type {
  AdapterSnapshot,
  AgentAdapter,
  AgentSession,
  OpenCheck,
  RememberedSession,
  SessionStatus,
};
