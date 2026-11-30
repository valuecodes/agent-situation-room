import { describe, expect, it } from "vitest";

import { snoozeOptions } from "~/view/snooze-options";

describe("snoozeOptions", () => {
  it("offers hours, tomorrow morning and next week, all in the future", () => {
    const now = new Date(2026, 10, 29, 15, 30).getTime();
    const options = snoozeOptions(now);
    expect(options.map((o) => o.label)).toStrictEqual([
      "1 hour",
      "4 hours",
      "Tomorrow, 09:00",
      "Next week, 09:00",
    ]);
    expect(options[0]?.until).toBe(now + 3_600_000);
    expect(new Date(options[2]?.until ?? 0)).toStrictEqual(
      new Date(2026, 10, 30, 9, 0)
    );
    expect(new Date(options[3]?.until ?? 0)).toStrictEqual(
      new Date(2026, 11, 6, 9, 0)
    );
    expect(options.every((o) => o.until > now)).toBe(true);
  });
});
