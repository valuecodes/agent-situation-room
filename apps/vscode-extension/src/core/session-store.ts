import {
  applyCompletionFlags,
  markCompleted as markFlag,
  pruneCompletionFlags,
  reopen as reopenFlag,
} from "~/core/completion-flags";
import type { CompletionFlags } from "~/core/completion-flags";
import {
  parseFlags,
  parseRemembered,
  pruneRemembered,
  rememberLive,
} from "~/core/remembered-sessions";
import type { AgentAdapter, AgentSession, SessionStatus } from "~/core/types";

/** The subset of `vscode.Memento` the store needs, so it stays testable. */
type StateStorage = {
  get: (key: string) => unknown;
  update: (key: string, value: unknown) => PromiseLike<void>;
};

type StoreSnapshot = {
  sessions: AgentSession[];
  /** Keys whose `completed` status comes from a manual flag. */
  manual: ReadonlySet<string>;
  errors: string[];
  updatedAt: number;
};

type StoreOptions = {
  adapters: AgentAdapter[];
  storage: StateStorage;
  historyDays: () => number;
  now?: () => number;
  log?: (message: string) => void;
};

const FLAGS_KEY = "agentSituationRoom.completionFlags";
const REMEMBERED_KEY = "agentSituationRoom.rememberedSessions";
const DAY_MS = 86_400_000;

// Attention first, then work that is running, then the rest.
const STATUS_ORDER: Record<SessionStatus, number> = {
  permission: 0,
  question: 1,
  idle: 2,
  "in-progress": 3,
  unknown: 4,
  completed: 5,
};

const sortSessions = (sessions: AgentSession[]): AgentSession[] =>
  sessions.toSorted(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      (b.lastActivity ?? 0) - (a.lastActivity ?? 0) ||
      a.key.localeCompare(b.key)
  );

const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const createSessionStore = (options: StoreOptions) => {
  const { adapters, storage } = options;
  const clock = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const listeners = new Set<() => void>();
  let raw: AgentSession[] = [];
  let errors: string[] = [];
  let snapshot: StoreSnapshot = {
    sessions: [],
    manual: new Set(),
    errors: [],
    updatedAt: 0,
  };
  let running: Promise<void> | undefined;

  const readFlags = (): CompletionFlags => parseFlags(storage.get(FLAGS_KEY));

  const writeIfChanged = async (key: string, value: unknown) => {
    if (!sameJson(storage.get(key), value)) {
      await storage.update(key, value);
    }
  };

  // Applies the manual flags to the last adapter result and publishes it.
  const publish = async () => {
    const now = clock();
    const cutoff = now - options.historyDays() * DAY_MS;
    const applied = applyCompletionFlags(raw, readFlags());
    const listed = new Set(raw.map((session) => session.key));
    await writeIfChanged(
      FLAGS_KEY,
      pruneCompletionFlags(applied.flags, listed, cutoff)
    );
    snapshot = {
      sessions: sortSessions(applied.sessions),
      manual: applied.manual,
      errors,
      updatedAt: now,
    };
    for (const listener of listeners) {
      listener();
    }
  };

  const collect = async () => {
    const now = clock();
    const cutoff = now - options.historyDays() * DAY_MS;
    const remembered = pruneRemembered(
      parseRemembered(storage.get(REMEMBERED_KEY)),
      cutoff
    );
    const results = await Promise.all(
      adapters.map(async (adapter) => {
        try {
          const own = Object.values(remembered).filter(
            (entry) => entry.providerId === adapter.id
          );
          return { adapter, snapshot: await adapter.listSessions(own) };
        } catch {
          return {
            adapter,
            snapshot: { sessions: [], error: "Could not list sessions." },
          };
        }
      })
    );
    raw = results.flatMap((result) => result.snapshot.sessions);
    errors = results.flatMap((result) =>
      result.snapshot.error === undefined
        ? []
        : [`${result.adapter.displayName}: ${result.snapshot.error}`]
    );
    log(`Listed ${raw.length} sessions, ${errors.length} errors.`);
    await writeIfChanged(REMEMBERED_KEY, rememberLive(remembered, raw, now));
    await publish();
  };

  /** Polls every adapter once. Concurrent calls share the running poll. */
  const refresh = (): Promise<void> => {
    running ??= collect().finally(() => {
      running = undefined;
    });
    return running;
  };

  const markCompleted = async (key: string) => {
    await storage.update(FLAGS_KEY, markFlag(readFlags(), key, clock()));
    await publish();
  };

  const reopen = async (key: string) => {
    await storage.update(FLAGS_KEY, reopenFlag(readFlags(), key));
    await publish();
  };

  const onChange = (listener: () => void) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  };

  return {
    refresh,
    markCompleted,
    reopen,
    onChange,
    snapshot: () => snapshot,
    find: (key: string) =>
      snapshot.sessions.find((session) => session.key === key),
  };
};

type SessionStore = ReturnType<typeof createSessionStore>;

export type { SessionStore, StateStorage };
export { createSessionStore };
