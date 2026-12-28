import { describe, expect, it } from "vitest";

import { chatGroupColumn } from "~/adapters/claude-code/chat-group";
import type { ChatGroupLike } from "~/adapters/claude-code/chat-group";

const file = { terminal: false };
const terminal = { terminal: true };
const claudeChat = {
  viewType: "mainThreadWebview-claudeVSCodePanel",
  terminal: false,
};

const group = (
  viewColumn: number,
  tabs: ChatGroupLike["tabs"],
  isActive = false
): ChatGroupLike => ({ viewColumn, isActive, tabs });

describe("chatGroupColumn", () => {
  it("finds none without a chat tab", () => {
    expect(chatGroupColumn([])).toBeUndefined();
    expect(
      chatGroupColumn([group(1, [file], true), group(2, [])])
    ).toBeUndefined();
  });

  it("uses the group holding Claude Code's chat tab", () => {
    expect(
      chatGroupColumn([group(1, [file], true), group(2, [claudeChat])])
    ).toBe(2);
  });

  it("uses the group holding a terminal tab", () => {
    expect(
      chatGroupColumn([group(1, [file], true), group(3, [file, terminal])])
    ).toBe(3);
  });

  it("prefers the active group when several hold a chat", () => {
    expect(
      chatGroupColumn([
        group(1, [claudeChat]),
        group(2, [terminal], true),
        group(3, [terminal]),
      ])
    ).toBe(2);
  });

  it("takes the first group holding a chat when the active one has none", () => {
    expect(
      chatGroupColumn([
        group(1, [file], true),
        group(2, [terminal]),
        group(3, [claudeChat]),
      ])
    ).toBe(2);
  });

  it("does not count other webviews", () => {
    expect(
      chatGroupColumn([
        group(1, [
          { viewType: "mainThreadWebview-claudePlanPreview", terminal: false },
          { viewType: "mainThreadWebview-markdown.preview", terminal: false },
        ]),
      ])
    ).toBeUndefined();
  });
});
