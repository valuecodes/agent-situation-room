// Provider-agnostic model shared by the core, the adapters and the view.

import type { BackgroundMode, PermissionMode } from "~/core/permission-modes";

type SessionStatus =
  | "in-progress"
  | "question"
  | "permission"
  | "idle"
  | "completed"
  | "unknown";

type AgentSession = {
  /** Stable across polls: `${providerId}:${sessionId}`. */
  key: string;
  providerId: string;
  /** Provider session ID. Only sessions with a transcript are listed. */
  sessionId: string;
  title: string;
  /** Set when `title` is conversation content (the first prompt): the
   * title to store instead, so content never reaches storage. */
  rememberTitle?: string;
  /** Working directory the session runs in, when known. */
  projectPath?: string;
  /** Unix ms of the last observed activity, when known. */
  lastActivity?: number;
  status: SessionStatus;
  /** Extra context for the status, e.g. the raw "waiting for" reason. */
  statusDetail?: string;
  /** The provider reports a running process for it right now. */
  live: boolean;
  /** That process's ID, when reported (live sessions only). Never stored. */
  pid?: number;
  /** Runs as a background session (outside any terminal or editor tab). */
  background?: boolean;
  /** A background job still working or blocked: it can be stopped. A
   * finished job's process may stay live, so `live` alone does not say. */
  jobRunning?: true;
  /** One line of what it is doing: the pending question or tool when it
   * waits on you, else its last reply. Conversation content: shown only,
   * never stored. */
  preview?: string;
  /** The questions it asks while it waits for your answer, read only.
   * Conversation content: shown only, never stored. */
  questions?: PendingQuestion[];
  /** Context window use as of its last reply. */
  context?: ContextUse;
  /** The permission mode it ran in as of its last prompt. */
  permissionMode?: PermissionMode;
  /** The plan file plan mode last wrote to, as its transcript names it (a
   * path, never its content; unchecked). */
  planFile?: string;
};

/** One question of a pending `AskUserQuestion`, capped for the row. */
type PendingQuestion = {
  /** Its short label (chip), when it has one. */
  header?: string;
  question: string;
  /** More than one option can be picked. */
  multiSelect: boolean;
  /** The option labels shown, in order. */
  options: string[];
  /** Options left out of `options` by the cap. */
  moreOptions: number;
};

/** One question of a prompt the dashboard can answer, in full. */
type PromptQuestion = {
  header?: string;
  question: string;
  multiSelect: boolean;
  options: { label: string; description?: string }[];
};

type ContextUse = { tokens: number; model?: string };

/** Metadata the core keeps for sessions it has seen live (no content). */
type RememberedSession = {
  key: string;
  providerId: string;
  sessionId: string;
  title: string;
  projectPath?: string;
  lastSeen: number;
  /** Last seen as a background session: still one when live status fails. */
  background?: true;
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

type BackgroundCheck = { ok: true } | { ok: false; reason: string };

/** How a terminal resume went: a new terminal `started`, the open one was
 * `shown`, or it was `refused` (see `canResume`). */
type Resumed = "started" | "shown" | "refused";

type ActivityKind = "state" | "content";

/** A permission prompt the dashboard can answer once (conversation content:
 * shown only, never stored or logged). */
type PendingApproval = {
  /** Names this one prompt: an answer applies to it alone. */
  id: string;
  toolName: string;
  /** The subagent that asks (e.g. `general-purpose`), when not the chat. */
  agentType?: string;
  /** The tool and its main argument, for the row. */
  line: string;
  /** What the confirmation shows. */
  detail: string;
  /** False when `detail` is cut short: then it can only be denied here. */
  complete: boolean;
  /** Claude's one-line description of the call, shown above it. */
  description?: string;
  /** A plan approval (approve switches the chat to accept-edits mode), a
   * question to answer, or a tool call. */
  kind: "tool" | "plan" | "question";
  /** What a question prompt asks. */
  questions?: PromptQuestion[];
  /** A plan approval's plan file, as Claude Code named it (unchecked). */
  planFile?: string;
  /** The title Claude Code gives its own tab for this plan. */
  planTabTitle?: string;
  receivedAt: number;
};

/** `handoff` answers a plan approval whose plan went to a background job.
 * `choices` answers a question prompt: the picked option indexes of each
 * question, in order. */
type ApprovalDecision = "allow" | "deny" | "handoff" | { choices: number[][] };

/** How a plan run went: a job `started` now, one with its name was already
 * `running`, or nothing runs it (`failed`). */
type PlanRun = "started" | "running" | "failed";

type AgentAdapter = {
  id: string;
  displayName: string;
  /** Lists sessions; `remembered` are this provider's previously seen ones. */
  listSessions: (remembered: RememberedSession[]) => Promise<AdapterSnapshot>;
  canOpen: (session: AgentSession) => OpenCheck;
  open: (session: AgentSession) => Promise<void>;
  openFolder: (session: AgentSession) => Promise<void>;
  /** Optional: starts a new chat in this window's folder. Resolves to
   * whether one was started. */
  newChat?: () => Promise<boolean>;
  /**
   * Optional: chats in a terminal of this window, so a chat from another
   * folder needs no window (or remote login) of its own.
   */
  terminal?: {
    /** Whether `resume` may run for a chat from another folder. */
    canResume: (session: AgentSession) => BackgroundCheck;
    /** Resumes it in a terminal in its folder, or shows that terminal.
     * `mode` sets its permission mode; without it, it keeps its own. A
     * terminal already open keeps its mode (`shown`). */
    resume: (session: AgentSession, mode?: PermissionMode) => Resumed;
    /** Starts a new chat in a terminal in `folder`, in `mode` if given. */
    newChat: (folder: string, mode?: PermissionMode) => void;
    /** Whether it runs in a terminal of this window, which `close` ends. */
    canClose: (session: AgentSession) => boolean;
    /** Closes the terminal it runs in, ending the chat; its conversation
     * is kept. Resolves once it closed; false when no terminal of this
     * window runs it. */
    close: (session: AgentSession) => Promise<boolean>;
  };
  /** Optional: run a chat's plan as a background session, and attach to one. */
  background?: {
    attach: (session: AgentSession) => void;
    /** Ship the chat's plan in a fresh background session. */
    canRunPlan: (session: AgentSession) => BackgroundCheck;
    /** Runs it in `mode`: the one the user confirmed. */
    runPlan: (session: AgentSession, mode: BackgroundMode) => Promise<PlanRun>;
    /** Stops a running background session; its conversation is kept.
     * Resolves to whether it stopped. */
    stop: (session: AgentSession) => Promise<boolean>;
    /** Continues a background session, or a chat no process runs, with
     * `text` as its next prompt, in the background (a job is stopped first
     * if it runs). Conversation content: never stored or logged. Resolves
     * to whether it was sent. */
    sendMessage: (session: AgentSession, text: string) => Promise<boolean>;
    /** The title the started job is listed under. */
    jobTitle: (session: AgentSession) => string;
  };
  /**
   * Optional, off until the user turns it on: answer a session's pending
   * permission prompt from the dashboard, once (never a lasting rule).
   */
  approvals?: {
    /** Takes prompts only while true: this window keeps statuses current. */
    setListening: (listening: boolean) => void;
    pending: (session: AgentSession) => PendingApproval | undefined;
    /** Answers that one prompt. False when it is no longer pending. */
    decide: (
      session: AgentSession,
      id: string,
      decision: ApprovalDecision
    ) => boolean;
    /** Opens the plan of pending plan approval `id` in an editor. Resolves
     * to whether it opened. */
    openPlan: (session: AgentSession, id: string) => Promise<boolean>;
    /** Calls `listener` when prompts arrive or go. */
    onChange: (listener: () => void) => { dispose: () => void };
    /** The user's commands to turn it on and off (each asks first). */
    enable: () => Promise<void>;
    disable: () => Promise<void>;
    /** Offers to turn it on, once, while it is off and not declined. */
    offer: () => Promise<void>;
  };
  /**
   * Optional: calls `onActivity` when the provider likely changed state, so
   * the dashboard refreshes right away instead of waiting for the next poll.
   * `"state"` means a session's status itself moved (refresh promptly);
   * `"content"` means other activity, which can be throttled harder.
   */
  watch?: (onActivity: (kind: ActivityKind) => void) => { dispose: () => void };
};

export type {
  ActivityKind,
  AdapterSnapshot,
  AgentAdapter,
  AgentSession,
  ApprovalDecision,
  BackgroundCheck,
  ContextUse,
  OpenCheck,
  PendingApproval,
  PendingQuestion,
  PlanRun,
  PromptQuestion,
  RememberedSession,
  Resumed,
  SessionStatus,
};
