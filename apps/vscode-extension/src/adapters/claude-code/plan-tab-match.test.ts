import { describe, expect, it } from "vitest";

import {
  isPlanPreviewTab,
  onlyClaudePlanTab,
} from "~/adapters/claude-code/plan-tab-match";

const claude = (label: string) => ({
  viewType: "mainThreadWebview-claudePlanPreview",
  label,
});

describe("plan tab matching", () => {
  it("finds the one Claude Code plan tab with the plan's title", () => {
    const tabs = [
      claude("Add login"),
      claude("Other plan"),
      { label: "Add login" },
      { viewType: "mainThreadWebview-markdown.preview", label: "Add login" },
    ];
    expect(onlyClaudePlanTab(tabs, "Add login")).toBe(tabs[0]);
    expect(onlyClaudePlanTab(tabs, "Missing")).toBeUndefined();
  });

  it("picks none when two chats' plans share a title", () => {
    expect(
      onlyClaudePlanTab(
        [claude("Claude’s Plan"), claude("Claude’s Plan")],
        "Claude’s Plan"
      )
    ).toBeUndefined();
  });

  it("finds the dashboard's Markdown preview of the plan file", () => {
    const preview = {
      viewType: "mainThreadWebview-markdown.preview",
      label: "Preview soft-inventing-rabbit.md",
    };
    expect(isPlanPreviewTab(preview, "soft-inventing-rabbit.md")).toBe(true);
    expect(isPlanPreviewTab(preview, "other.md")).toBe(false);
    expect(
      isPlanPreviewTab(
        { label: "Preview soft-inventing-rabbit.md" },
        "soft-inventing-rabbit.md"
      )
    ).toBe(false);
  });
});
