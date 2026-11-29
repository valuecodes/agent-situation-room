type PollerOptions = {
  /** Minimum time between the starts of two runs triggered by `soon()`. */
  minGapMs?: number;
  now?: () => number;
};

/**
 * Runs `task` repeatedly. `delay()` picks the wait before the next regular
 * run, or `undefined` to pause until `kick()` or `soon()`. Runs never overlap:
 * the next one is scheduled after the previous settles.
 */
const createPoller = (
  task: () => Promise<void>,
  delay: () => number | undefined,
  options: PollerOptions = {}
) => {
  const minGapMs = options.minGapMs ?? 2000;
  const clock = options.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dueAt = Number.POSITIVE_INFINITY;
  let running = false;
  let rerun = false;
  let lastStart = Number.NEGATIVE_INFINITY;
  let disposed = false;

  const setTimer = (wait: number) => {
    clearTimeout(timer);
    dueAt = clock() + wait;
    timer = setTimeout(() => void run(), wait);
  };

  const clearTimer = () => {
    clearTimeout(timer);
    timer = undefined;
    dueAt = Number.POSITIVE_INFINITY;
  };

  const schedule = () => {
    if (disposed || running) {
      return;
    }
    const wait = delay();
    if (wait === undefined) {
      clearTimer();
    } else {
      setTimer(wait);
    }
  };

  /** Runs as soon as allowed by `minGapMs`; repeated calls coalesce. */
  const soon = () => {
    if (disposed) {
      return;
    }
    if (running) {
      rerun = true;
      return;
    }
    const wait = Math.max(0, lastStart + minGapMs - clock());
    if (dueAt > clock() + wait) {
      setTimer(wait);
    }
  };

  const run = async () => {
    clearTimer();
    if (disposed || running) {
      return;
    }
    running = true;
    lastStart = clock();
    try {
      await task();
    } catch {
      // The task reports its own errors; keep polling regardless.
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        soon();
      } else {
        schedule();
      }
    }
  };

  /** Runs now, unless a run is in progress (it reschedules on its own). */
  const kick = () => {
    if (!running) {
      void run();
    }
  };

  /** Re-evaluates the delay without running, e.g. after a visibility change. */
  const reschedule = () => {
    schedule();
  };

  const dispose = () => {
    disposed = true;
    clearTimer();
  };

  return { kick, soon, reschedule, dispose };
};

export { createPoller };
