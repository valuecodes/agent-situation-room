import { lstat, readdir, readFile } from "node:fs/promises";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { join } from "node:path";

import {
  KEY_BYTES,
  lineReader,
  parseReply,
} from "~/adapters/claude-code/approval-protocol";
import type { ApprovalRequest } from "~/adapters/claude-code/approval-protocol";
import { hookOutput } from "~/adapters/claude-code/hook-decision";
import type { ApprovalDecision } from "~/core/types";

// The hook script's side: offer one pending prompt to every VS Code window
// listening in the approvals folder and take the first answer signed with the
// approvals key. Any failure (no key, no windows, an unsafe folder, a
// timeout) means no decision, so Claude Code's own prompt stays the only way
// to answer.

const ownUid = () => process.getuid?.();

/**
 * A folder only this user can use: a real directory (not a symlink), owned by
 * this user, with no group or other permissions. Anyone else able to listen
 * there could answer prompts.
 */
const isPrivateDir = async (dir: string): Promise<boolean> => {
  try {
    const stats = await lstat(dir);
    return (
      stats.isDirectory() &&
      stats.uid === ownUid() &&
      (stats.mode & 0o077) === 0
    );
  } catch {
    return false;
  }
};

/** This user's sockets in the folder: one per VS Code window. */
const listSockets = async (dir: string): Promise<string[]> => {
  const names = await readdir(dir).catch(() => [] as string[]);
  const paths = names
    .filter((name) => name.endsWith(".sock"))
    .map((name) => join(dir, name));
  const checks = await Promise.all(
    paths.map(async (path) => {
      try {
        const stats = await lstat(path);
        return stats.isSocket() && stats.uid === ownUid() ? path : undefined;
      } catch {
        return undefined;
      }
    })
  );
  return checks.filter((path) => path !== undefined);
};

/**
 * The signing key: a regular file (not a symlink) of the right size, owned by
 * this user and readable by no one else. Anything else means no key.
 */
const readKey = async (path: string): Promise<Buffer | undefined> => {
  try {
    const stats = await lstat(path);
    if (
      !stats.isFile() ||
      stats.uid !== ownUid() ||
      (stats.mode & 0o077) !== 0 ||
      stats.size !== KEY_BYTES
    ) {
      return undefined;
    }
    const key = await readFile(path);
    return key.length === KEY_BYTES ? key : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Resolves to the first window's answer signed with `key`, or `undefined`
 * for none. A signed answer that does not suit this prompt is skipped, so it
 * cannot keep another window from answering.
 */
const askWindows = async (
  dir: string,
  request: ApprovalRequest,
  timeoutMs: number,
  key: Buffer
): Promise<ApprovalDecision | undefined> => {
  if (!(await isPrivateDir(dir))) {
    return undefined;
  }
  const paths = await listSockets(dir);
  if (paths.length === 0) {
    return undefined;
  }
  return new Promise((resolve) => {
    const sockets: Socket[] = [];
    let open = paths.length;
    let settled = false;
    const finish = (decision: ApprovalDecision | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      // Closing tells the other windows the prompt is gone.
      for (const socket of sockets) {
        socket.destroy();
      }
      resolve(decision);
    };
    const timer = setTimeout(() => {
      finish(undefined);
    }, timeoutMs);
    for (const path of paths) {
      const socket = connect(path);
      sockets.push(socket);
      const onClosed = () => {
        open -= 1;
        if (open === 0) {
          finish(undefined);
        }
      };
      socket.once("close", onClosed);
      // A stale socket (a closed window) fails here; `close` follows.
      socket.on("error", () => undefined);
      socket.on("connect", () => {
        socket.write(`${JSON.stringify(request)}\n`);
      });
      socket.on(
        "data",
        lineReader(
          (value) => {
            const decision = parseReply(value, request.id, key);
            if (
              decision !== undefined &&
              hookOutput(decision, request.toolName, request.toolInput) !==
                undefined
            ) {
              finish(decision);
            }
          },
          () => {
            socket.destroy();
          }
        )
      );
    }
  });
};

export { askWindows, isPrivateDir, readKey };
