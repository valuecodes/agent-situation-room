import { describe, expect, it } from "vitest";

import { newChatFolders } from "~/core/new-chat-folders";
import type { AgentSession } from "~/core/types";

const session = (
  projectPath: string | undefined,
  lastActivity?: number
): AgentSession => ({
  key: `claude-code:${projectPath ?? "none"}:${lastActivity ?? 0}`,
  providerId: "claude-code",
  sessionId: "s",
  title: "T",
  projectPath,
  lastActivity,
  status: "idle",
  live: false,
});

describe("newChatFolders", () => {
  it("lists each folder once, most recently active first", () => {
    expect(
      newChatFolders(undefined, [
        session("/code/a", 100),
        session("/code/b", 300),
        session("/code/a", 500),
        session("/code/c"),
      ])
    ).toStrictEqual(["/code/a", "/code/b", "/code/c"]);
  });

  it("leaves out this window's first folder, however it is spelled", () => {
    expect(
      newChatFolders("/code/a", [
        session("/code/a/", 900),
        session("/code/b", 100),
      ])
    ).toStrictEqual(["/code/b"]);
  });

  it("skips sessions with no known folder", () => {
    expect(newChatFolders(undefined, [session(undefined, 5)])).toStrictEqual(
      []
    );
  });

  it("orders folders with the same activity by path", () => {
    expect(
      newChatFolders(undefined, [session("/code/b", 1), session("/code/a", 1)])
    ).toStrictEqual(["/code/a", "/code/b"]);
  });
});
