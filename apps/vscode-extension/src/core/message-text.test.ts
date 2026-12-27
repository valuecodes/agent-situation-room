import { describe, expect, it } from "vitest";

import { checkMessage, MAX_MESSAGE_LENGTH } from "~/core/message-text";

describe("checkMessage", () => {
  it("accepts a normal message, also over several lines", () => {
    expect(checkMessage("Fix the failing test")).toBeUndefined();
    expect(checkMessage("first\nsecond")).toBeUndefined();
  });

  it("refuses an empty or blank message", () => {
    expect(checkMessage("")).toBe("Type a message.");
    expect(checkMessage("  \n\t")).toBe("Type a message.");
  });

  it("refuses a message over the limit, but not one at it", () => {
    expect(checkMessage("a".repeat(MAX_MESSAGE_LENGTH))).toBeUndefined();
    expect(checkMessage("a".repeat(MAX_MESSAGE_LENGTH + 1))).toBe(
      "At most 10,000 characters."
    );
  });

  it("refuses a NUL character, which no process argument can hold", () => {
    expect(checkMessage("a\0b")).toBe("Remove the NUL character.");
  });
});
