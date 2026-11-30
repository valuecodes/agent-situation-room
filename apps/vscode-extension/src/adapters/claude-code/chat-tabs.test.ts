import { describe, expect, it } from "vitest";

import {
  chatTabLabel,
  isChatViewType,
  pickByLabel,
} from "~/adapters/claude-code/chat-tabs";

describe("chat tabs", () => {
  it("recognises the Claude Code chat panel type, with or without a prefix", () => {
    expect(isChatViewType("claudeVSCodePanel")).toBe(true);
    expect(isChatViewType("mainThreadWebview-claudeVSCodePanel")).toBe(true);
    expect(isChatViewType("claudePlanPreview")).toBe(false);
    expect(isChatViewType("xclaudeVSCodePanel")).toBe(false);
  });

  it("truncates long titles the way Claude Code labels its tabs", () => {
    expect(chatTabLabel("Fix login")).toBe("Fix login");
    expect(chatTabLabel("a".repeat(25))).toBe("a".repeat(25));
    expect(chatTabLabel("a".repeat(26))).toBe(`${"a".repeat(24)}…`);
  });

  it("has no label for titles that would show the shared default", () => {
    expect(chatTabLabel("")).toBeUndefined();
    expect(chatTabLabel("Claude Code")).toBeUndefined();
  });

  it("picks only a unique label match", () => {
    const a = { label: "Fix login" };
    const b = { label: "Refactor" };
    expect(pickByLabel([a, b], "Fix login")).toBe(a);
    expect(pickByLabel([a, b], "Other")).toBeUndefined();
    expect(
      pickByLabel([a, { label: "Fix login" }], "Fix login")
    ).toBeUndefined();
    expect(pickByLabel([a], undefined)).toBeUndefined();
  });
});
