import { describe, expect, it } from "vitest";

import { createTabTracker } from "~/core/tab-tracker";

type Tab = { label: string };

const labelIs = (label: string) => (tab: Tab) => tab.label === label;

const setup = () => {
  let now = 1000;
  const tracker = createTabTracker<Tab>(() => now);
  return {
    tracker,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

describe("tab tracker", () => {
  it("binds the next fitting tab to the session just opened", () => {
    const { tracker } = setup();
    const tab = { label: "A" };
    tracker.expect("a", labelIs("A"));
    tracker.observe(tab);
    expect(tracker.get("a")).toBe(tab);
    expect(tracker.keyOf(tab)).toBe("a");
  });

  it("skips tabs that do not fit, without giving up the request", () => {
    const { tracker } = setup();
    const other = { label: "B" };
    const tab = { label: "A" };
    tracker.expect("a", labelIs("A"));
    tracker.observe(other);
    expect(tracker.keyOf(other)).toBeUndefined();
    tracker.observe(tab);
    expect(tracker.get("a")).toBe(tab);
  });

  it("binds only once per open request", () => {
    const { tracker } = setup();
    const first = { label: "A" };
    tracker.expect("a", labelIs("A"));
    tracker.observe(first);
    tracker.observe({ label: "A" });
    expect(tracker.get("a")).toBe(first);
  });

  it("lets a newer open request replace an older one", () => {
    const { tracker } = setup();
    const tab = { label: "B" };
    tracker.expect("a", labelIs("A"));
    tracker.expect("b", labelIs("B"));
    tracker.observe({ label: "A" });
    tracker.observe(tab);
    expect(tracker.get("a")).toBeUndefined();
    expect(tracker.get("b")).toBe(tab);
  });

  it("ignores tabs without a pending open, or after it expired", () => {
    const { tracker, advance } = setup();
    tracker.observe({ label: "A" });
    expect(tracker.get("a")).toBeUndefined();
    tracker.expect("a", labelIs("A"));
    advance(5000);
    tracker.observe({ label: "A" });
    expect(tracker.get("a")).toBeUndefined();
  });

  it("keeps one session per tab", () => {
    const { tracker } = setup();
    const tab = { label: "A" };
    tracker.expect("a", labelIs("A"));
    tracker.observe(tab);
    tracker.expect("b", labelIs("A"));
    tracker.observe(tab);
    expect(tracker.get("a")).toBeUndefined();
    expect(tracker.keyOf(tab)).toBe("b");
  });

  it("forgets closed tabs", () => {
    const { tracker } = setup();
    const tab = { label: "A" };
    tracker.expect("a", labelIs("A"));
    tracker.observe(tab);
    tracker.forget(tab);
    expect(tracker.get("a")).toBeUndefined();
    expect(tracker.keyOf(tab)).toBeUndefined();
  });
});
