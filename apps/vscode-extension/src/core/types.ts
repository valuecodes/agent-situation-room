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

type OpenCheck =
  | { kind: "chat" }
  | { kind: "folder"; reason: string }
  | { kind: "none"; reason: string };

/** How a chat was closed: the tab opened from the dashboard, or by its title. */
type CloseChatResult = "tracked" | "title" | "none";

type AgentAdapter = {
  id: string;
  displayName: string;
  /** Lists sessions; `remembered` are this provider's previously seen ones. */
  listSessions: (remembered: RememberedSession[]) => Promise<AdapterSnapshot>;
  canOpen: (session: AgentSession) => OpenCheck;
  open: (session: AgentSession) => Promise<void>;
  openFolder: (session: AgentSession) => Promise<void>;
  /**
   * Optional: calls `onActivity` when the provider likely changed state, so
   * the dashboard refreshes right away instead of waiting for the next poll.
   */
  watch?: (onActivity: () => void) => { dispose: () => void };
  /**
   * Optional: closes the session's chat in this window when it can be told
   * apart from every other chat (`sessions` lists them all); otherwise
   * leaves everything open.
   */
  closeChat?: (
    session: AgentSession,
    sessions: readonly AgentSession[]
  ) => Promise<CloseChatResult>;
  /** Optional: releases listeners the adapter registered. */
  dispose?: () => void;
};

export type {
  AdapterSnapshot,
  AgentAdapter,
  AgentSession,
  CloseChatResult,
  OpenCheck,
  RememberedSession,
  SessionStatus,
};
