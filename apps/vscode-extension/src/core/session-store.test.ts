import { describe, expect, it } from "vitest";

import { createSessionStore } from "~/core/session-store";
import type { StateStorage } from "~/core/session-store";
import type {
  AdapterSnapshot,
  AgentAdapter,
  AgentSession,
  RememberedSession,
} from "~/core/types";

const memoryStorage = () => {
  const data = new Map<string, unknown>();
  let writes = 0;
  const storage: StateStorage = {
    get: (key) => data.get(key),
    update: (key, value) => {
      writes += 1;
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
  };
  return { storage, data, writes: () => writes };
};

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "claude-code:a",
  providerId: "claude-code",
  sessionId: "a",
  title: "A",
  status: "idle",
  live: true,
  ...fields,
});

const fakeAdapter = (snapshot: () => AdapterSnapshot) => {
  const calls: RememberedSession[][] = [];
  const adapter: AgentAdapter = {
    id: "claude-code",
    displayName: "Claude Code",
    listSessions: (remembered) => {
      calls.push(remembered);
      return Promise.resolve(snapshot());
    },
    canOpen: () => ({ kind: "chat" }),
    open: () => Promise.resolve(),
    openFolder: () => Promise.resolve(),
  };
  return { adapter, calls };
};

describe("createSessionStore", () => {
  it("lists new sessions by last activity on the first poll", async () => {
    const { adapter } = fakeAdapter(() => ({
      sessions: [
        session({ key: "k1", status: "in-progress", lastActivity: 10 }),
        session({ key: "k2", status: "idle", lastActivity: 5 }),
        session({ key: "k3", status: "permission", lastActivity: 1 }),
        session({ key: "k4", status: "idle", lastActivity: 50 }),
      ],
    }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    await store.refresh();
    // Most recent activity first; the view groups them into sections.
    expect(store.snapshot().sessions.map((s) => s.key)).toStrictEqual([
      "k4",
      "k1",
      "k2",
      "k3",
    ]);
  });

  it("keeps the order when activity changes and puts new sessions on top", async () => {
    let sessions = [
      session({ key: "k1", status: "in-progress", lastActivity: 10 }),
      session({ key: "k2", status: "idle", lastActivity: 5 }),
    ];
    const { adapter } = fakeAdapter(() => ({ sessions }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    await store.refresh();
    sessions = [
      session({ key: "k1", status: "idle", lastActivity: 10 }),
      session({ key: "k2", status: "in-progress", lastActivity: 50 }),
      session({ key: "k3", status: "in-progress", lastActivity: 1 }),
    ];
    await store.refresh();
    expect(store.snapshot().sessions.map((s) => s.key)).toStrictEqual([
      "k3",
      "k1",
      "k2",
    ]);
  });

  it("reorders, and a reorder during a poll is not written over", async () => {
    const memory = memoryStorage();
    // Storage writes finish later, so the poll and the reorder interleave.
    const slow: StateStorage = {
      get: memory.storage.get,
      update: async (key, value) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        await memory.storage.update(key, value);
      },
    };
    const sessions = [
      session({ key: "k1", lastActivity: 10 }),
      session({ key: "k2", lastActivity: 5 }),
      session({ key: "k3", lastActivity: 1 }),
    ];
    const { adapter } = fakeAdapter(() => ({ sessions }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: slow,
      historyDays: () => 7,
      now: () => 1000,
    });
    await store.refresh();
    // The next poll writes the order too (a new session), while the move
    // is in flight.
    sessions.push(session({ key: "k4", lastActivity: 2 }));
    const poll = store.refresh();
    const move = store.reorder("k3", "k1", "before");
    await Promise.all([poll, move]);
    await store.refresh();
    expect(store.snapshot().sessions.map((s) => s.key)).toStrictEqual([
      "k4",
      "k3",
      "k1",
      "k2",
    ]);
  });

  it("pins, snoozes and wakes sessions", async () => {
    let clock = 1000;
    const { adapter } = fakeAdapter(() => ({ sessions: [session({})] }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => clock,
    });
    await store.refresh();
    await store.pin("claude-code:a");
    await store.snooze("claude-code:a", 5000);
    expect(store.snapshot().pins.get("claude-code:a")).toBe(1000);
    expect(store.snapshot().snoozes.get("claude-code:a")).toBe(5000);
    await store.unpin("claude-code:a");
    await store.unsnooze("claude-code:a");
    expect(store.snapshot().pins.size).toBe(0);
    expect(store.snapshot().snoozes.size).toBe(0);
    await store.snooze("claude-code:a", 5000);
    clock = 6000;
    await store.refresh();
    expect(store.snapshot().snoozes.size).toBe(0);
  });

  it("clears a snooze when the session is completed", async () => {
    const { adapter } = fakeAdapter(() => ({ sessions: [session({})] }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    await store.refresh();
    await store.snooze("claude-code:a", 5000);
    await store.markCompleted("claude-code:a");
    expect(store.snapshot().snoozes.size).toBe(0);
  });

  it("marks completed and reopens without polling again", async () => {
    const { adapter, calls } = fakeAdapter(() => ({ sessions: [session({})] }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    let changes = 0;
    store.onChange(() => {
      changes += 1;
    });
    await store.refresh();
    await store.markCompleted("claude-code:a");
    expect(store.find("claude-code:a")?.status).toBe("completed");
    expect(store.snapshot().manual.has("claude-code:a")).toBe(true);
    await store.reopen("claude-code:a");
    expect(store.find("claude-code:a")?.status).toBe("idle");
    expect(calls).toHaveLength(1);
    expect(changes).toBe(3);
  });

  it("passes remembered sessions back to their adapter", async () => {
    let live = true;
    const { adapter, calls } = fakeAdapter(() => ({
      sessions: live ? [session({})] : [],
    }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memoryStorage().storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    await store.refresh();
    live = false;
    await store.refresh();
    expect(calls[1]).toMatchObject([{ key: "claude-code:a", title: "A" }]);
  });

  it("reports adapter errors and failures", async () => {
    const failing: AgentAdapter = {
      ...fakeAdapter(() => ({ sessions: [] })).adapter,
      listSessions: () => Promise.reject(new Error("boom")),
    };
    const { adapter } = fakeAdapter(() => ({
      sessions: [],
      error: "CLI missing",
    }));
    const store = createSessionStore({
      adapters: [adapter, failing],
      storage: memoryStorage().storage,
      historyDays: () => 7,
    });
    await store.refresh();
    expect(store.snapshot().errors).toStrictEqual([
      "Claude Code: CLI missing",
      "Claude Code: Could not list sessions.",
    ]);
  });

  it("shares a running poll and skips unchanged storage writes", async () => {
    const memory = memoryStorage();
    const { adapter, calls } = fakeAdapter(() => ({ sessions: [session({})] }));
    const store = createSessionStore({
      adapters: [adapter],
      storage: memory.storage,
      historyDays: () => 7,
      now: () => 1000,
    });
    await Promise.all([store.refresh(), store.refresh()]);
    expect(calls).toHaveLength(1);
    const writes = memory.writes();
    await store.refresh();
    expect(memory.writes()).toBe(writes);
  });
});
