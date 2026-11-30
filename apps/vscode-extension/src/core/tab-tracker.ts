// Remembers which editor tab shows which session. Tabs have no ID, but the
// editor keeps the same tab object while the tab lives, so the object itself
// is the handle. A tab is bound when it appears or gains focus shortly after
// the dashboard asked to open a session, and only if it also passes that
// request's check (for example, its label), so timing alone binds nothing.

/** How long after an open request a tab is still taken to be its result. */
const EXPECT_WINDOW_MS = 5000;

type Clock = () => number;

const createTabTracker = <Tab>(clock: Clock = Date.now) => {
  const tabsByKey = new Map<string, Tab>();
  let pending:
    | { key: string; until: number; accepts: (tab: Tab) => boolean }
    | undefined;

  const keyOf = (tab: Tab): string | undefined => {
    for (const [key, bound] of tabsByKey) {
      if (bound === tab) {
        return key;
      }
    }
    return undefined;
  };

  const bind = (key: string, tab: Tab) => {
    const previous = keyOf(tab);
    if (previous !== undefined) {
      tabsByKey.delete(previous);
    }
    tabsByKey.set(key, tab);
  };

  return {
    /**
     * The dashboard is about to open this session's chat; only a tab that
     * `accepts` can be bound to it. A newer request replaces an older one.
     */
    expect: (key: string, accepts: (tab: Tab) => boolean) => {
      pending = { key, until: clock() + EXPECT_WINDOW_MS, accepts };
    },
    /** Binds this tab to the session just opened, if it is pending and fits. */
    observe: (tab: Tab) => {
      if (pending === undefined) {
        return;
      }
      if (clock() >= pending.until) {
        pending = undefined;
        return;
      }
      if (pending.accepts(tab)) {
        bind(pending.key, tab);
        pending = undefined;
      }
    },
    /** Binds a tab known to show this session (no pending open needed). */
    bind,
    get: (key: string) => tabsByKey.get(key),
    keyOf,
    forget: (tab: Tab) => {
      const key = keyOf(tab);
      if (key !== undefined) {
        tabsByKey.delete(key);
      }
    },
  };
};

export { createTabTracker };
