/**
 * The user's order of conversations: one list over every section, so moving a
 * row before or after another keeps the order right inside each section (a
 * section is a subset of the list). Each entry is `[key, lastSeen]`, where
 * `lastSeen` is when the session was last listed, so a poll that misses some
 * sessions does not lose their place.
 */
type OrderEntry = [key: string, lastSeen: number];

type Place = "before" | "after";

/** `lastSeen` is refreshed at most this often, so polls rarely write. */
const SEEN_GRANULARITY_MS = 3_600_000;

/** Validates the stored order, dropping malformed and duplicate entries. */
const parseOrder = (value: unknown): OrderEntry[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const entries: OrderEntry[] = [];
  for (const item of value as unknown[]) {
    if (!Array.isArray(item) || item.length !== 2) {
      continue;
    }
    const [key, lastSeen] = item as unknown[];
    if (
      typeof key === "string" &&
      typeof lastSeen === "number" &&
      Number.isFinite(lastSeen) &&
      !seen.has(key)
    ) {
      seen.add(key);
      entries.push([key, lastSeen]);
    }
  }
  return entries;
};

/**
 * Adds keys not in the order yet on top, in the given order (newest activity
 * first); known keys keep their place. Drops entries that are not listed and
 * were last seen before `cutoff`, like the pins and completion marks.
 */
const updateOrder = (
  order: OrderEntry[],
  listedKeys: string[],
  now: number,
  cutoff: number
): OrderEntry[] => {
  const listed = new Set(listedKeys);
  const known = new Set(order.map(([key]) => key));
  const fresh = listedKeys
    .filter((key) => !known.has(key))
    .map((key): OrderEntry => [key, now]);
  const kept = order
    .filter(([key, lastSeen]) => listed.has(key) || lastSeen >= cutoff)
    .map(([key, lastSeen]): OrderEntry => [
      key,
      listed.has(key) && now - lastSeen >= SEEN_GRANULARITY_MS ? now : lastSeen,
    ]);
  return [...fresh, ...kept];
};

/** Moves `key` just before or after `target`; unknown keys change nothing. */
const moveKey = (
  order: OrderEntry[],
  key: string,
  target: string,
  place: Place
): OrderEntry[] => {
  const entry = order.find(([k]) => k === key);
  if (entry === undefined || key === target) {
    return order;
  }
  const rest = order.filter(([k]) => k !== key);
  const index = rest.findIndex(([k]) => k === target);
  if (index === -1) {
    return order;
  }
  return rest.toSpliced(place === "before" ? index : index + 1, 0, entry);
};

/** Sorts by position in the order; anything missing goes last, by key. */
const sortByOrder = <T extends { key: string }>(
  items: T[],
  order: OrderEntry[]
): T[] => {
  const rank = new Map(order.map(([key], index) => [key, index]));
  return items.toSorted(
    (a, b) =>
      (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity) ||
      a.key.localeCompare(b.key)
  );
};

export type { OrderEntry, Place };
export { moveKey, parseOrder, sortByOrder, updateOrder };
