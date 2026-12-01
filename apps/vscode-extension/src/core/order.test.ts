import { describe, expect, it } from "vitest";

import { moveKey, parseOrder, sortByOrder, updateOrder } from "~/core/order";
import type { OrderEntry } from "~/core/order";

const HOUR = 3_600_000;
const keys = (order: OrderEntry[]) => order.map(([key]) => key);

describe("order", () => {
  it("parses the stored order, dropping malformed and duplicate entries", () => {
    expect(parseOrder(undefined)).toStrictEqual([]);
    expect(parseOrder("x")).toStrictEqual([]);
    expect(
      parseOrder([
        ["a", 1],
        ["a", 2],
        ["b"],
        [3, 4],
        ["c", Number.NaN],
        ["d", 5, 6],
        "e",
        ["f", 7],
      ])
    ).toStrictEqual([
      ["a", 1],
      ["f", 7],
    ]);
  });

  it("puts new keys on top and keeps known keys in place", () => {
    const order: OrderEntry[] = [
      ["a", 0],
      ["b", 0],
    ];
    // Listed newest activity first: b is busier now, but keeps its place.
    expect(
      keys(updateOrder(order, ["n2", "b", "n1", "a"], 0, 0))
    ).toStrictEqual(["n2", "n1", "a", "b"]);
  });

  it("keeps unlisted keys until they were last seen before the cutoff", () => {
    const order: OrderEntry[] = [
      ["recent", 50],
      ["old", 10],
      ["listed", 10],
    ];
    expect(updateOrder(order, ["listed"], 100, 20)).toStrictEqual([
      ["recent", 50],
      ["listed", 10],
    ]);
  });

  it("refreshes lastSeen at most once an hour", () => {
    const order: OrderEntry[] = [["a", 0]];
    expect(updateOrder(order, ["a"], HOUR - 1, 0)).toStrictEqual([["a", 0]]);
    expect(updateOrder(order, ["a"], HOUR, 0)).toStrictEqual([["a", HOUR]]);
  });

  it("moves a key before or after another", () => {
    const order: OrderEntry[] = [
      ["a", 0],
      ["b", 0],
      ["c", 0],
    ];
    expect(keys(moveKey(order, "c", "a", "before"))).toStrictEqual([
      "c",
      "a",
      "b",
    ]);
    expect(keys(moveKey(order, "a", "c", "after"))).toStrictEqual([
      "b",
      "c",
      "a",
    ]);
    expect(keys(moveKey(order, "a", "b", "after"))).toStrictEqual([
      "b",
      "a",
      "c",
    ]);
  });

  it("ignores moves with unknown keys or onto itself", () => {
    const order: OrderEntry[] = [
      ["a", 0],
      ["b", 0],
    ];
    expect(moveKey(order, "x", "a", "before")).toBe(order);
    expect(moveKey(order, "a", "x", "before")).toBe(order);
    expect(moveKey(order, "a", "a", "after")).toBe(order);
  });

  it("sorts by the order, with missing keys last", () => {
    const order: OrderEntry[] = [
      ["b", 0],
      ["a", 0],
    ];
    expect(
      sortByOrder(
        [{ key: "z" }, { key: "a" }, { key: "y" }, { key: "b" }],
        order
      )
    ).toStrictEqual([{ key: "b" }, { key: "a" }, { key: "y" }, { key: "z" }]);
  });
});
