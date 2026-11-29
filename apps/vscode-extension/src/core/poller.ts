/**
 * Runs `task` repeatedly. `delay()` picks the wait before the next run from
 * the current conditions, or `undefined` to pause until `kick()` is called.
 * Runs never overlap: the next one is scheduled after the previous settles.
 */
const createPoller = (
  task: () => Promise<void>,
  delay: () => number | undefined
) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let disposed = false;

  const schedule = () => {
    if (disposed || running) {
      return;
    }
    const wait = delay();
    if (wait !== undefined) {
      timer = setTimeout(() => void run(), wait);
    }
  };

  const run = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || running) {
      return;
    }
    running = true;
    try {
      await task();
    } catch {
      // The task reports its own errors; keep polling regardless.
    } finally {
      running = false;
      schedule();
    }
  };

  /** Runs now, unless a run is in progress (it reschedules on its own). */
  const kick = () => {
    if (running) {
      return;
    }
    void run();
  };

  /** Re-evaluates the delay without running, e.g. after a visibility change. */
  const reschedule = () => {
    clearTimeout(timer);
    timer = undefined;
    schedule();
  };

  const dispose = () => {
    disposed = true;
    clearTimeout(timer);
  };

  return { kick, reschedule, dispose };
};

export { createPoller };
