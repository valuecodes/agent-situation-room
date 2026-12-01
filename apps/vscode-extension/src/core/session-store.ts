import {
  applyCompletionFlags,
  clearMark,
  pruneMarks,
  setMark,
} from "~/core/completion-flags";
import type { Marks } from "~/core/completion-flags";
import { moveKey, parseOrder, sortByOrder, updateOrder } from "~/core/order";
import type { Place } from "~/core/order";
import {
  parseFlags,
  parseRemembered,
  pruneRemembered,
  rememberLive,
} from "~/core/remembered-sessions";
import { activeSnoozes, parseSnoozes } from "~/core/snoozes";
import type { Snoozes } from "~/core/snoozes";
import { trackSince } from "~/core/state-since";
import type { Since } from "~/core/state-since";
import type { AgentAdapter, AgentSession } from "~/core/types";

/** The subset of `vscode.Memento` the store needs, so it stays testable. */
type StateStorage = {
  get: (key: string) => unknown;
  update: (key: string, value: unknown) => PromiseLike<void>;
};

type StoreSnapshot = {
  /**
   * In the user's order: new sessions on top, then where they were placed.
   * The view groups them into sections.
   */
  sessions: AgentSession[];
  /** Keys whose `completed` status comes from a manual flag. */
  manual: ReadonlySet<string>;
  /** Pinned keys -> when they were pinned. */
  pins: ReadonlyMap<string, number>;
  /** Snoozed keys -> until when. */
  snoozes: ReadonlyMap<string, number>;
  /** Keys -> when the session entered its current status (in memory only). */
  since: ReadonlyMap<string, number>;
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
const PINS_KEY = "agentSituationRoom.pins";
const SNOOZES_KEY = "agentSituationRoom.snoozes";
const REMEMBERED_KEY = "agentSituationRoom.rememberedSessions";
const ORDER_KEY = "agentSituationRoom.order";
const DAY_MS = 86_400_000;

const byActivity = (sessions: AgentSession[]): AgentSession[] =>
  sessions.toSorted(
    (a, b) =>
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
    pins: new Map(),
    snoozes: new Map(),
    since: new Map(),
    errors: [],
    updatedAt: 0,
  };
  let statusSince = new Map<string, Since>();
  let running: Promise<void> | undefined;
  // Publishes run one at a time, so an older one never lands last.
  let publishing: Promise<void> = Promise.resolve();

  const readMarks = (key: string): Marks => parseFlags(storage.get(key));
  const readSnoozes = (): Snoozes => parseSnoozes(storage.get(SNOOZES_KEY));

  const writeIfChanged = async (key: string, value: unknown) => {
    if (!sameJson(storage.get(key), value)) {
      await storage.update(key, value);
    }
  };

  // Applies flags, pins, snoozes and the order to the last adapter result and
  // publishes.
  const publishNow = async () => {
    const now = clock();
    const cutoff = now - options.historyDays() * DAY_MS;
    const listed = new Set(raw.map((session) => session.key));
    const applied = applyCompletionFlags(raw, readMarks(FLAGS_KEY));
    const pins = pruneMarks(readMarks(PINS_KEY), listed, cutoff);
    const snoozes = activeSnoozes(readSnoozes(), applied.sessions, now);
    await writeIfChanged(FLAGS_KEY, pruneMarks(applied.flags, listed, cutoff));
    await writeIfChanged(PINS_KEY, pins);
    await writeIfChanged(SNOOZES_KEY, snoozes);
    // Reorders are queued with publishes (see `serialized`), so this read
    // sees every move made before it.
    const order = updateOrder(
      parseOrder(storage.get(ORDER_KEY)),
      byActivity(applied.sessions).map((session) => session.key),
      now,
      cutoff
    );
    await writeIfChanged(ORDER_KEY, order);
    statusSince = trackSince(
      statusSince,
      applied.sessions,
      now,
      errors.length > 0
    );
    snapshot = {
      sessions: sortByOrder(applied.sessions, order),
      manual: applied.manual,
      pins: new Map(Object.entries(pins)),
      snoozes: new Map(
        Object.entries(snoozes).map(([key, { until }]) => [key, until])
      ),
      since: new Map([...statusSince].map(([key, { since }]) => [key, since])),
      errors,
      updatedAt: now,
    };
    for (const listener of listeners) {
      listener();
    }
  };

  /** Runs `task` after every queued publish and order change. */
  const serialized = (task: () => Promise<void>): Promise<void> => {
    const run = publishing.then(task);
    publishing = run.catch(() => undefined);
    return run;
  };

  const publish = (): Promise<void> => serialized(publishNow);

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

  const withoutSnooze = (key: string) =>
    Object.fromEntries(
      Object.entries(readSnoozes()).filter(([k]) => k !== key)
    );

  const markCompleted = async (key: string) => {
    await storage.update(
      FLAGS_KEY,
      setMark(readMarks(FLAGS_KEY), key, clock())
    );
    await storage.update(SNOOZES_KEY, withoutSnooze(key));
    await publish();
  };

  const reopen = async (key: string) => {
    await storage.update(FLAGS_KEY, clearMark(readMarks(FLAGS_KEY), key));
    await publish();
  };

  const pin = async (key: string) => {
    await storage.update(PINS_KEY, setMark(readMarks(PINS_KEY), key, clock()));
    await publish();
  };

  const unpin = async (key: string) => {
    await storage.update(PINS_KEY, clearMark(readMarks(PINS_KEY), key));
    await publish();
  };

  const snooze = async (key: string, until: number) => {
    const next: Snoozes = { ...readSnoozes(), [key]: { at: clock(), until } };
    await storage.update(SNOOZES_KEY, next);
    await publish();
  };

  const unsnooze = async (key: string) => {
    await storage.update(SNOOZES_KEY, withoutSnooze(key));
    await publish();
  };

  /**
   * Moves `key` just before or after `target` in the user's order. Queued
   * with the publishes, so a poll's order write can never land after it.
   */
  const reorder = async (key: string, target: string, place: Place) => {
    await serialized(async () => {
      const order = parseOrder(storage.get(ORDER_KEY));
      await storage.update(ORDER_KEY, moveKey(order, key, target, place));
    });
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
    pin,
    unpin,
    snooze,
    unsnooze,
    reorder,
    onChange,
    snapshot: () => snapshot,
    find: (key: string) =>
      snapshot.sessions.find((session) => session.key === key),
  };
};

type SessionStore = ReturnType<typeof createSessionStore>;

export type { SessionStore, StateStorage };
export { createSessionStore };
