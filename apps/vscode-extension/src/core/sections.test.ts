import { describe, expect, it } from "vitest";

import { bucketOf, recapOf, sectionOf } from "~/core/sections";
import type { AgentSession } from "~/core/types";

const session = (fields: Partial<AgentSession>): AgentSession => ({
  key: "k",
  providerId: "claude-code",
  title: "T",
  status: "idle",
  live: true,
  resumable: true,
  ...fields,
});

describe("sections", () => {
  it("puts anything waiting on you in the attention inbox", () => {
    expect(bucketOf(session({ status: "permission" }), false)).toBe(
      "attention"
    );
    expect(bucketOf(session({ status: "question" }), false)).toBe("attention");
    expect(bucketOf(session({ status: "idle" }), false)).toBe("attention");
    expect(bucketOf(session({ status: "unknown", live: true }), false)).toBe(
      "attention"
    );
  });

  it("keeps stopped conversations in the inbox until marked done", () => {
    expect(bucketOf(session({ status: "unknown", live: false }), false)).toBe(
      "attention"
    );
  });

  it("settles only what the user marked complete", () => {
    expect(bucketOf(session({ status: "in-progress" }), false)).toBe("running");
    expect(bucketOf(session({ status: "completed" }), false)).toBe("completed");
  });

  it("lets a snooze win over the status", () => {
    expect(bucketOf(session({ status: "permission" }), true)).toBe("snoozed");
  });

  it("maps buckets to sections, with pins on top", () => {
    expect(sectionOf("attention", false)).toBe("active");
    expect(sectionOf("running", false)).toBe("working");
    expect(sectionOf("snoozed", false)).toBe("snoozed");
    expect(sectionOf("completed", false)).toBe("done");
    expect(sectionOf("running", true)).toBe("pinned");
  });

  it("counts buckets for the recap", () => {
    expect(recapOf(["attention", "attention", "running"])).toStrictEqual({
      attention: 2,
      running: 1,
      snoozed: 0,
      completed: 0,
    });
  });
});
