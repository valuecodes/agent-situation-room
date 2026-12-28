import { describe, expect, it } from "vitest";

import { parseWebviewMessage } from "~/view/messages";

describe("parseWebviewMessage", () => {
  it("accepts a question's answer only as option indexes", () => {
    const answer = {
      type: "answerQuestion",
      key: "claude-code:a",
      id: "p1",
      choices: [[0], [1, 3]],
    };
    expect(parseWebviewMessage({ ...answer, text: "x" })).toStrictEqual(answer);
    for (const choices of [
      undefined,
      "0",
      [],
      [0],
      [["Red"]],
      [[4]],
      [[-1]],
      [[0.5]],
      [[0, 1, 2, 3, 0]],
      [[0], [0], [0], [0], [0]],
    ]) {
      expect(parseWebviewMessage({ ...answer, choices })).toBeUndefined();
    }
    expect(parseWebviewMessage({ ...answer, id: "" })).toBeUndefined();
  });

  it("accepts an answer to one named permission prompt", () => {
    expect(
      parseWebviewMessage({
        type: "answerPermission",
        key: "claude-code:a",
        id: "p1",
        decision: "allow",
      })
    ).toStrictEqual({
      type: "answerPermission",
      key: "claude-code:a",
      id: "p1",
      decision: "allow",
    });
    // No prompt id, an unknown decision, or the old keyed actions.
    expect(
      parseWebviewMessage({
        type: "answerPermission",
        key: "k",
        decision: "deny",
      })
    ).toBeUndefined();
    expect(
      parseWebviewMessage({
        type: "answerPermission",
        key: "k",
        id: "p1",
        decision: "always",
      })
    ).toBeUndefined();
    expect(
      parseWebviewMessage({ type: "allowPermission", key: "k" })
    ).toBeUndefined();
  });

  it("accepts opening a plan only by row key and prompt id", () => {
    expect(
      parseWebviewMessage({
        type: "openPlan",
        key: "claude-code:a",
        id: "p1",
        path: "/etc/passwd",
      })
    ).toStrictEqual({ type: "openPlan", key: "claude-code:a", id: "p1" });
    expect(parseWebviewMessage({ type: "openPlan", key: "k" })).toBeUndefined();
  });

  it("accepts a plan's Ship with its key and prompt id only", () => {
    expect(
      parseWebviewMessage({
        type: "shipPlan",
        key: "claude-code:a",
        id: "p1",
        decision: "allow",
      })
    ).toStrictEqual({ type: "shipPlan", key: "claude-code:a", id: "p1" });
    expect(parseWebviewMessage({ type: "shipPlan", key: "k" })).toBeUndefined();
  });

  it("accepts the known messages", () => {
    expect(parseWebviewMessage({ type: "ready" })).toStrictEqual({
      type: "ready",
    });
    expect(parseWebviewMessage({ type: "refresh", key: "x" })).toStrictEqual({
      type: "refresh",
    });
    expect(
      parseWebviewMessage({ type: "open", key: "claude-code:a" })
    ).toStrictEqual({
      type: "open",
      key: "claude-code:a",
    });
    expect(parseWebviewMessage({ type: "attach", key: "k" })).toStrictEqual({
      type: "attach",
      key: "k",
    });
    expect(parseWebviewMessage({ type: "runPlan", key: "k" })).toStrictEqual({
      type: "runPlan",
      key: "k",
    });
    expect(parseWebviewMessage({ type: "stopJob", key: "k" })).toStrictEqual({
      type: "stopJob",
      key: "k",
    });
  });

  it("accepts resuming in a terminal by row key only", () => {
    expect(
      parseWebviewMessage({ type: "resumeTerminal", key: "k", cwd: "/etc" })
    ).toStrictEqual({ type: "resumeTerminal", key: "k" });
    expect(parseWebviewMessage({ type: "resumeTerminal" })).toBeUndefined();
  });

  it("takes a mode picked on a row, only a known one", () => {
    expect(
      parseWebviewMessage({
        type: "setMode",
        key: "k",
        mode: "bypassPermissions",
        cwd: "/etc",
      })
    ).toStrictEqual({ type: "setMode", key: "k", mode: "bypassPermissions" });
    expect(
      parseWebviewMessage({ type: "setMode", key: "k", mode: "yolo" })
    ).toBeUndefined();
    expect(parseWebviewMessage({ type: "setMode", key: "k" })).toBeUndefined();
    expect(
      parseWebviewMessage({ type: "resumeInMode", key: "k" })
    ).toBeUndefined();
  });

  it("takes a typed message with its row key, and nothing else", () => {
    expect(
      parseWebviewMessage({
        type: "sendMessage",
        key: "k",
        text: "Fix the test\nthen push",
        cwd: "/etc",
      })
    ).toStrictEqual({
      type: "sendMessage",
      key: "k",
      text: "Fix the test\nthen push",
    });
  });

  it("drops a message whose text cannot be sent, or with no key", () => {
    const base = { type: "sendMessage", key: "k" };
    expect(parseWebviewMessage(base)).toBeUndefined();
    expect(parseWebviewMessage({ ...base, text: 5 })).toBeUndefined();
    expect(parseWebviewMessage({ ...base, text: "   " })).toBeUndefined();
    expect(parseWebviewMessage({ ...base, text: "a\0b" })).toBeUndefined();
    expect(
      parseWebviewMessage({ ...base, text: "a".repeat(10_001) })
    ).toBeUndefined();
    expect(
      parseWebviewMessage({ type: "sendMessage", text: "hi" })
    ).toBeUndefined();
  });

  it("drops only the key, never passing extra fields such as paths", () => {
    expect(
      parseWebviewMessage({ type: "openFolder", key: "k", path: "/etc" })
    ).toStrictEqual({ type: "openFolder", key: "k" });
  });

  it("accepts a reorder with two keys and a place", () => {
    expect(
      parseWebviewMessage({
        type: "reorder",
        key: "a",
        target: "b",
        place: "after",
        path: "/etc",
      })
    ).toStrictEqual({ type: "reorder", key: "a", target: "b", place: "after" });
  });

  it("rejects a reorder with a bad target or place", () => {
    const base = { type: "reorder", key: "a", target: "b", place: "before" };
    expect(parseWebviewMessage({ ...base, target: "" })).toBeUndefined();
    expect(
      parseWebviewMessage({ ...base, target: "k".repeat(201) })
    ).toBeUndefined();
    expect(parseWebviewMessage({ ...base, target: 5 })).toBeUndefined();
    expect(parseWebviewMessage({ ...base, place: "top" })).toBeUndefined();
    expect(parseWebviewMessage({ ...base, key: undefined })).toBeUndefined();
  });

  it("rejects unknown types and bad keys", () => {
    expect(parseWebviewMessage({ type: "exec", key: "k" })).toBeUndefined();
    expect(parseWebviewMessage({ type: "open" })).toBeUndefined();
    expect(parseWebviewMessage({ type: "open", key: "" })).toBeUndefined();
    expect(
      parseWebviewMessage({ type: "open", key: "k".repeat(201) })
    ).toBeUndefined();
    expect(parseWebviewMessage({ type: "open", key: 5 })).toBeUndefined();
    expect(parseWebviewMessage(null)).toBeUndefined();
    expect(parseWebviewMessage("open")).toBeUndefined();
  });
});
