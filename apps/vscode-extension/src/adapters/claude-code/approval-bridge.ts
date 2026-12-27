import { chmod, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import type { Server, Socket } from "node:net";
import { join } from "node:path";

import { isPrivateDir } from "~/adapters/claude-code/approval-client";
import {
  lineReader,
  MAX_SOCKET_PATH,
  parseRequest,
  replyLine,
  summarizeRequest,
} from "~/adapters/claude-code/approval-protocol";
import { HOOK_WAIT_MS } from "~/adapters/claude-code/hook-settings";
import { waitStatusOf } from "~/core/prompts";
import type {
  ApprovalDecision,
  PendingApproval,
  SessionStatus,
} from "~/core/types";

// This window's end of dashboard approvals: a Unix socket in the private
// approvals folder. The hook script connects once per permission prompt and
// sends it; the prompt is listed until a window answers it or the hook goes
// away (another window answered, Claude Code's own prompt was answered and the
// hook was stopped, or it timed out). Prompts live in memory only.

type Entry = PendingApproval & { sessionId: string; socket: Socket };

type BridgeOptions = {
  dir: string;
  /** Counts and error kinds only: prompts are conversation content. */
  log: (message: string) => void;
  onChange: () => void;
  /** The key replies are signed with; none means not listening. */
  readKey: () => Promise<Buffer | undefined>;
  /** This window's socket file name; one per extension host process. */
  socketName?: string;
};

/** More at once than any real use: anything beyond is not listed. */
const MAX_PENDING = 50;
/** Status can lag a new prompt by a moment: younger prompts are kept. */
const PRUNE_GRACE_MS = 2000;

/** Removes sockets left by windows that closed without cleaning up. */
const removeStale = async (dir: string, own: string) => {
  const names = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.endsWith(".sock"))
      .map((name) => join(dir, name))
      .filter((path) => path !== own)
      .map(
        (path) =>
          new Promise<void>((resolve) => {
            const probe = connect(path);
            probe.once("connect", () => {
              probe.destroy();
              resolve();
            });
            probe.once("error", (error: NodeJS.ErrnoException) => {
              if (error.code === "ECONNREFUSED") {
                void rm(path, { force: true }).finally(resolve);
              } else {
                resolve();
              }
            });
          })
      )
  );
};

/** Creates the folder, or tightens one of ours, then checks it is private. */
const prepareDir = async (dir: string) => {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stats = await lstat(dir);
  if (stats.isDirectory() && stats.uid === process.getuid?.()) {
    await chmod(dir, 0o700);
  }
  return isPrivateDir(dir);
};

const createApprovalBridge = (options: BridgeOptions) => {
  const pending = new Map<string, Entry>();
  let server: Server | undefined;
  let socketPath: string | undefined;
  let key: Buffer | undefined;
  let starting: Promise<boolean> | undefined;

  const accept = (socket: Socket) => {
    let id: string | undefined;
    // A hook waits at most HOOK_WAIT_MS; a connection idle past that is dead.
    socket.setTimeout(HOOK_WAIT_MS + 30_000, () => {
      socket.destroy();
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (id !== undefined && pending.delete(id)) {
        options.onChange();
      }
    });
    socket.on(
      "data",
      lineReader(
        (value) => {
          if (id !== undefined) {
            return;
          }
          const request = parseRequest(value);
          if (
            request === undefined ||
            pending.has(request.id) ||
            pending.size >= MAX_PENDING
          ) {
            socket.destroy();
            return;
          }
          id = request.id;
          pending.set(id, {
            id,
            sessionId: request.sessionId,
            toolName: request.toolName,
            ...(request.agentType === undefined
              ? {}
              : { agentType: request.agentType }),
            ...summarizeRequest(request.toolName, request.toolInput),
            receivedAt: Date.now(),
            socket,
          });
          options.onChange();
        },
        () => {
          socket.destroy();
        }
      )
    );
  };

  const listen = async (): Promise<boolean> => {
    if (process.platform === "win32") {
      return false;
    }
    const signingKey = await options.readKey();
    if (signingKey === undefined) {
      options.log("Approvals: no usable approvals key; not listening.");
      return false;
    }
    if (!(await prepareDir(options.dir))) {
      options.log(
        "Approvals: the approvals folder is not private; not listening."
      );
      return false;
    }
    const path = join(options.dir, options.socketName ?? `${process.pid}.sock`);
    if (path.length > MAX_SOCKET_PATH) {
      options.log("Approvals: the socket path is too long; not listening.");
      return false;
    }
    await rm(path, { force: true });
    const next = createServer(accept);
    await new Promise<void>((resolve, reject) => {
      next.once("error", reject);
      next.listen(path, () => {
        next.off("error", reject);
        resolve();
      });
    });
    await chmod(path, 0o600);
    next.on("error", () => undefined);
    server = next;
    socketPath = path;
    key = signingKey;
    void removeStale(options.dir, path);
    options.log("Approvals: listening for permission prompts.");
    return true;
  };

  /**
   * Already listening: reloads the key, which turning approvals off and on
   * again replaces (a window may see only the script change, not both).
   */
  const refreshKey = async (): Promise<boolean> => {
    const fresh = await options.readKey();
    if (fresh === undefined) {
      await stop();
      return false;
    }
    key = fresh;
    return true;
  };

  /** Starts listening; safe to call again. Resolves to whether it listens. */
  const start = (): Promise<boolean> => {
    if (server !== undefined) {
      return refreshKey();
    }
    starting ??= listen()
      .catch(() => {
        options.log("Approvals: could not listen for permission prompts.");
        return false;
      })
      .finally(() => {
        starting = undefined;
      });
    return starting;
  };

  const stop = async () => {
    const closing = server;
    const path = socketPath;
    server = undefined;
    socketPath = undefined;
    key = undefined;
    const had = pending.size > 0;
    for (const entry of pending.values()) {
      entry.socket.destroy();
    }
    pending.clear();
    if (closing !== undefined) {
      await new Promise<void>((resolve) => {
        closing.close(() => {
          resolve();
        });
      });
    }
    if (path !== undefined) {
      await rm(path, { force: true });
    }
    if (had) {
      options.onChange();
    }
  };

  /** The session's latest prompt: an older one was answered elsewhere. */
  const pendingFor = (sessionId: string): PendingApproval | undefined => {
    let latest: Entry | undefined;
    for (const entry of pending.values()) {
      if (
        entry.sessionId === sessionId &&
        (latest === undefined || entry.receivedAt >= latest.receivedAt)
      ) {
        latest = entry;
      }
    }
    if (latest === undefined) {
      return undefined;
    }
    const { sessionId: _session, socket: _socket, ...approval } = latest;
    return approval;
  };

  /**
   * Another pending plan has the same Claude Code tab title as plan `id`, so
   * that tab cannot be told apart by title.
   */
  const sharesPlanTitle = (id: string): boolean => {
    const title = pending.get(id)?.planTabTitle;
    if (title === undefined) {
      return false;
    }
    for (const entry of pending.values()) {
      if (
        entry.id !== id &&
        entry.kind === "plan" &&
        entry.planTabTitle === title
      ) {
        return true;
      }
    }
    return false;
  };

  /** Answers one prompt of the session. False when it is no longer pending. */
  const decide = (
    sessionId: string,
    id: string,
    decision: ApprovalDecision
  ) => {
    const entry = pending.get(id);
    if (
      entry === undefined ||
      entry.sessionId !== sessionId ||
      key === undefined
    ) {
      return false;
    }
    pending.delete(id);
    entry.socket.end(replyLine(key, id, decision));
    options.onChange();
    return true;
  };

  /**
   * Lets go of prompts answered elsewhere. Claude Code does not stop the hook
   * when its own prompt is answered, so without this each one would wait out
   * its timeout. `statusOf` gives a live session's status from a read that
   * started at `readStart`; a session it does not know is left alone.
   */
  const prune = (
    statusOf: (sessionId: string) => SessionStatus | undefined,
    readStart: number
  ) => {
    let changed = false;
    for (const [id, entry] of pending) {
      const status = statusOf(entry.sessionId);
      if (
        entry.receivedAt < readStart - PRUNE_GRACE_MS &&
        status !== undefined &&
        status !== waitStatusOf(entry.kind)
      ) {
        pending.delete(id);
        entry.socket.destroy();
        changed = true;
      }
    }
    if (changed) {
      options.onChange();
    }
  };

  return { start, stop, pendingFor, sharesPlanTitle, decide, prune };
};

type ApprovalBridge = ReturnType<typeof createApprovalBridge>;

export type { ApprovalBridge };
export { createApprovalBridge };
