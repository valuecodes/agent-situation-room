import { describe, expect, it } from "vitest";

import { decidePendingOpen, parsePendingOpen } from "~/core/pending-open";

const pending = {
  providerId: "claude-code",
  sessionId: "s",
  folder: "/work/app",
  expiresAt: 1000,
};

describe("pending open", () => {
  it("parses stored data defensively", () => {
    expect(parsePendingOpen(pending)).toStrictEqual(pending);
    expect(parsePendingOpen({ ...pending, sessionId: 5 })).toBeUndefined();
    expect(parsePendingOpen(undefined)).toBeUndefined();
  });

  it("opens only in a window that has the folder, before it expires", () => {
    expect(decidePendingOpen(pending, ["/work/app/"], 500)).toBe("open");
    expect(decidePendingOpen(pending, ["/work/other"], 500)).toBe("keep");
    expect(decidePendingOpen(pending, [], 500)).toBe("keep");
    expect(decidePendingOpen(pending, ["/work/app"], 1000)).toBe("drop");
  });
});
