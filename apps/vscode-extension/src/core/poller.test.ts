import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPoller } from "~/core/poller";

describe("createPoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs on the regular delay and pauses when the delay is undefined", async () => {
    const task = vi.fn(() => Promise.resolve());
    let wait: number | undefined = 1000;
    const poller = createPoller(task, () => wait);
    poller.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(task).toHaveBeenCalledTimes(2);
    wait = undefined;
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(3);
    poller.dispose();
  });

  it("coalesces soon() calls and keeps a minimum gap between runs", async () => {
    const task = vi.fn(() => Promise.resolve());
    const poller = createPoller(task, () => undefined, { minGapMs: 2000 });
    poller.soon();
    poller.soon();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    poller.soon();
    poller.soon();
    await vi.advanceTimersByTimeAsync(1999);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it("lets one soon() call ask for a shorter gap", async () => {
    const task = vi.fn(() => Promise.resolve());
    const poller = createPoller(task, () => undefined, { minGapMs: 2000 });
    poller.kick();
    await vi.advanceTimersByTimeAsync(0);
    poller.soon();
    poller.soon(750);
    await vi.advanceTimersByTimeAsync(749);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it("keeps the shortest gap asked for during a run", async () => {
    const pending: (() => void)[] = [];
    const task = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pending.push(resolve);
        })
    );
    const poller = createPoller(task, () => undefined, { minGapMs: 2000 });
    poller.kick();
    poller.soon(750);
    poller.soon();
    pending.shift()?.();
    await vi.advanceTimersByTimeAsync(749);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it("does not delay a regular run that is already due sooner", async () => {
    const task = vi.fn(() => Promise.resolve());
    const poller = createPoller(task, () => 500, { minGapMs: 2000 });
    poller.kick();
    await vi.advanceTimersByTimeAsync(0);
    poller.soon();
    await vi.advanceTimersByTimeAsync(500);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it("runs once more after a run when soon() arrives during it", async () => {
    const pending: (() => void)[] = [];
    const task = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pending.push(resolve);
        })
    );
    const poller = createPoller(task, () => undefined, { minGapMs: 0 });
    poller.kick();
    poller.soon();
    pending.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    pending.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });
});
