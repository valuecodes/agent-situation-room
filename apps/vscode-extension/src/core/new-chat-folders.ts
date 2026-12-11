import { isSamePath } from "~/core/paths";
import type { AgentSession } from "~/core/types";

/**
 * The folders a new chat can start in besides this window's first folder:
 * every folder that has chats, once each, most recently active first.
 */
const newChatFolders = (
  firstFolder: string | undefined,
  sessions: readonly AgentSession[]
): string[] => {
  const folders: { path: string; lastActivity: number }[] = [];
  for (const session of sessions) {
    const path = session.projectPath;
    if (
      path === undefined ||
      (firstFolder !== undefined && isSamePath(path, firstFolder))
    ) {
      continue;
    }
    const lastActivity = session.lastActivity ?? 0;
    const known = folders.find((folder) => isSamePath(folder.path, path));
    if (known === undefined) {
      folders.push({ path, lastActivity });
    } else {
      known.lastActivity = Math.max(known.lastActivity, lastActivity);
    }
  }
  return folders
    .toSorted(
      (a, b) => b.lastActivity - a.lastActivity || a.path.localeCompare(b.path)
    )
    .map((folder) => folder.path);
};

export { newChatFolders };
