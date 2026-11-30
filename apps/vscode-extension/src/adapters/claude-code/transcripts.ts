import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type {
  Found,
  TranscriptMeta,
} from "~/adapters/claude-code/transcript-lines";
import {
  foldLines,
  hasTitle,
  toMeta,
} from "~/adapters/claude-code/transcript-lines";

// Claude Code documents transcripts at
// `<config dir>/projects/<cwd with non-alphanumerics replaced by '-'>/<session-id>.jsonl`
// (code.claude.com/docs/en/sessions). The file *contents* are documented as
// internal and unstable, so they are read only while `history.enabled` is on
// (titles and history), capped, and only for a title, the first prompt (shown
// until a title exists, never stored) and a working directory.
//
// Claude Code appends its generated `ai-title` after the first reply, often
// hundreds of KB in, and appends it again as the chat goes on. So a file is
// read once (small ones whole, large ones head plus a growing tail window),
// then only the bytes appended since.

type TranscriptFile = { sessionId: string; path: string; mtimeMs: number };

type ScanState = {
  ino: number;
  mtimeMs: number;
  /** Bytes consumed, always at a line boundary. */
  offset: number;
  found: Found;
};

type ReaderOptions = {
  configDir: string;
  /** Minimum time between directory rescans. */
  rescanMs?: number;
  now?: () => number;
};

const UUID_FILE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
/** Files up to this size are read whole on first sight. */
const WHOLE_FILE_BYTES = 1024 * 1024;
/** The head of a larger file, for its working directory and first prompt. */
const HEAD_BYTES = 64 * 1024;
/** Tail windows tried in turn on a larger file until one holds a title. */
const TAIL_WINDOWS = [256 * 1024, 1024 * 1024, 4 * 1024 * 1024];
/** Growth beyond this is not read as an append but as a fresh look. */
const MAX_APPEND_BYTES = 4 * 1024 * 1024;
const MAX_PROJECT_DIRS = 2000;
const MAX_INDEXED_FILES = 20_000;

const resolveConfigDir = (env: NodeJS.ProcessEnv = process.env): string => {
  const custom = env.CLAUDE_CONFIG_DIR;
  return custom !== undefined && custom.length > 0
    ? custom
    : join(homedir(), ".claude");
};

/** The documented project directory name. Long paths are also hashed by
 * Claude Code, which this does not reproduce: lookups fall back to the index. */
const encodeProjectDir = (cwd: string): string =>
  cwd.replaceAll(/[^a-zA-Z0-9]/g, "-");

/** A regular file, not a symlink. Missing or unreadable means `undefined`. */
const plainFile = async (path: string) => {
  try {
    const stats = await lstat(path);
    return stats.isFile() && !stats.isSymbolicLink() ? stats : undefined;
  } catch {
    return undefined;
  }
};

const plainDirectory = async (path: string): Promise<boolean> => {
  try {
    const stats = await lstat(path);
    return stats.isDirectory() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
};

type Handle = Awaited<ReturnType<typeof open>>;

/**
 * Reads `[start, end)` and returns its complete lines. A range that starts
 * mid-file drops everything up to its first newline (a possibly cut line).
 * `end` is where the last complete line ends, so a line still being written
 * is read again next time.
 */
const readLines = async (handle: Handle, start: number, end: number) => {
  const from = Math.max(0, start - 1); // one byte back: is `start` a line start?
  const buffer = Buffer.alloc(Math.max(0, end - from));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
  const data = buffer.subarray(0, bytesRead);
  const last = data.lastIndexOf(0x0a);
  if (last < 0) {
    return { lines: [], end: start };
  }
  const first = from < start ? data.indexOf(0x0a) + 1 : 0;
  const text = data.subarray(first, last).toString("utf8");
  return {
    lines: first > last ? [] : text.split("\n"),
    end: from + last + 1,
  };
};

/**
 * A first look: small files whole; larger ones read the head (cwd and first
 * prompt) plus growing tail windows until one holds a title.
 */
const firstLook = async (
  handle: Handle,
  size: number,
  known: Found
): Promise<{ found: Found; offset: number }> => {
  if (size <= WHOLE_FILE_BYTES) {
    const whole = await readLines(handle, 0, size);
    return { found: foldLines(known, whole.lines), offset: whole.end };
  }
  let found = known;
  if (found.cwd === undefined || found.firstPrompt === undefined) {
    const head = await readLines(handle, 0, HEAD_BYTES);
    // Only what the head is for: its titles may be stale.
    const fromHead = foldLines({}, head.lines);
    found = {
      ...found,
      cwd: found.cwd ?? fromHead.cwd,
      firstPrompt: found.firstPrompt ?? fromHead.firstPrompt,
    };
  }
  let offset = size;
  for (const window of TAIL_WINDOWS) {
    const start = Math.max(HEAD_BYTES, size - window);
    const tail = await readLines(handle, start, size);
    offset = tail.end;
    const withTail = foldLines(found, tail.lines);
    const covered = start === HEAD_BYTES || window === TAIL_WINDOWS.at(-1);
    if (hasTitle(withTail) || covered) {
      return { found: withTail, offset };
    }
  }
  return { found, offset };
};

/** Opens a transcript read-only without following a symlink. */
const openTranscript = (path: string) => {
  // O_NOFOLLOW refuses a symlink swapped in after the index was built. It is
  // missing on Windows, where the earlier lstat checks remain the guard.
  const noFollow = "O_NOFOLLOW" in constants ? constants.O_NOFOLLOW : 0;
  return open(path, constants.O_RDONLY | noFollow);
};

/**
 * Brings `prior` up to date: reads only the appended bytes when the file grew
 * by appends (same inode, not shrunk, growth within `MAX_APPEND_BYTES`),
 * otherwise takes a first look, which needs `allowFirstLook`. Returns
 * `undefined` when a first look was needed but not allowed.
 */
const scanTranscript = async (
  path: string,
  prior: ScanState | undefined,
  allowFirstLook: boolean
): Promise<{ state: ScanState; firstLook: boolean } | undefined> => {
  const handle = await openTranscript(path);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw new Error("Not a regular file");
    }
    const { ino, mtimeMs, size } = stats;
    const appendOnly =
      prior !== undefined &&
      prior.ino === ino &&
      size >= prior.offset &&
      size - prior.offset <= MAX_APPEND_BYTES;
    if (appendOnly) {
      const appended = await readLines(handle, prior.offset, size);
      return {
        state: {
          ino,
          mtimeMs,
          offset: appended.end,
          found: foldLines(prior.found, appended.lines),
        },
        firstLook: false,
      };
    }
    if (!allowFirstLook) {
      return undefined;
    }
    // Same file grown a lot: keep its prompt and cwd. Replaced: start over.
    const known: Found =
      prior !== undefined && prior.ino === ino && size >= prior.offset
        ? { cwd: prior.found.cwd, firstPrompt: prior.found.firstPrompt }
        : {};
    const look = await firstLook(handle, size, known);
    return {
      state: { ino, mtimeMs, offset: look.offset, found: look.found },
      firstLook: true,
    };
  } finally {
    await handle.close();
  }
};

/** A one-off first look at a transcript (tests and tools). */
const readTranscriptMeta = async (path: string): Promise<TranscriptMeta> => {
  const result = await scanTranscript(path, undefined, true);
  return toMeta(result?.state.found ?? {});
};

const createTranscriptReader = (options: ReaderOptions) => {
  const projectsDir = join(options.configDir, "projects");
  const rescanMs = options.rescanMs ?? 30_000;
  const clock = options.now ?? Date.now;
  let index = new Map<string, string>();
  let indexedAt = Number.NEGATIVE_INFINITY;
  let indexing: Promise<void> | undefined;
  let allFiles: TranscriptFile[] = [];
  let statedAt = Number.NEGATIVE_INFINITY;
  const states = new Map<string, ScanState>();

  /** The real projects root; every path below it is built from it. */
  const projectsRoot = async (): Promise<string | undefined> => {
    try {
      return await realpath(projectsDir);
    } catch {
      return undefined;
    }
  };

  const buildIndex = async () => {
    const next = new Map<string, string>();
    const root = await projectsRoot();
    if (root !== undefined) {
      const dirs = (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory()) // Dirent never follows links
        .slice(0, MAX_PROJECT_DIRS);
      for (const dir of dirs) {
        if (next.size >= MAX_INDEXED_FILES) {
          break;
        }
        const files = await readdir(join(root, dir.name), {
          withFileTypes: true,
        }).catch(() => []);
        for (const file of files) {
          const match = UUID_FILE.exec(file.name);
          if (file.isFile() && match?.[1] !== undefined) {
            next.set(match[1].toLowerCase(), join(root, dir.name, file.name));
          }
        }
      }
    }
    index = next;
    indexedAt = clock();
  };

  const ensureIndex = async () => {
    if (clock() - indexedAt < rescanMs) {
      return;
    }
    indexing ??= buildIndex()
      .catch(() => undefined)
      .finally(() => {
        indexing = undefined;
      });
    await indexing;
  };

  /** Finds a session's transcript by `stat` only; never reads it. */
  const find = async (
    sessionId: string,
    cwd: string | undefined
  ): Promise<TranscriptFile | undefined> => {
    const root = await projectsRoot();
    if (root === undefined) {
      return undefined;
    }
    if (cwd !== undefined) {
      // The encoded name has no separators or dots, so it stays in `root`.
      const dir = join(root, encodeProjectDir(cwd));
      const path = join(dir, `${sessionId}.jsonl`);
      const stats = (await plainDirectory(dir))
        ? await plainFile(path)
        : undefined;
      if (stats !== undefined) {
        return { sessionId, path, mtimeMs: stats.mtimeMs };
      }
    }
    await ensureIndex();
    const indexed = index.get(sessionId);
    const stats = indexed === undefined ? undefined : await plainFile(indexed);
    return indexed !== undefined && stats !== undefined
      ? { sessionId, path: indexed, mtimeMs: stats.mtimeMs }
      : undefined;
  };

  /** Transcripts modified since `sinceMs`, newest first, `stat` only. */
  const listRecent = async (
    sinceMs: number,
    limit: number
  ): Promise<TranscriptFile[]> => {
    // Stats every indexed file, so it is redone only once per rescan window.
    if (clock() - statedAt >= rescanMs) {
      await ensureIndex();
      const stated: TranscriptFile[] = [];
      for (const [sessionId, path] of index) {
        const stats = await plainFile(path);
        if (stats !== undefined) {
          stated.push({ sessionId, path, mtimeMs: stats.mtimeMs });
        }
      }
      allFiles = stated.toSorted((a, b) => b.mtimeMs - a.mtimeMs);
      statedAt = clock();
    }
    return allFiles.filter((file) => file.mtimeMs >= sinceMs).slice(0, limit);
  };

  /**
   * Best-effort titles, first prompt and cwd (`history.enabled` only). Never
   * throws. Appends to a file already seen are always read; a first look
   * (at most about 5 MB) costs one unit of `budget`. Without budget, the
   * last known meta (or nothing) is returned and the look waits for a later
   * poll.
   */
  const meta = async (
    file: TranscriptFile,
    budget: { looks: number }
  ): Promise<TranscriptMeta> => {
    const prior = states.get(file.path);
    if (prior?.mtimeMs === file.mtimeMs) {
      return toMeta(prior.found);
    }
    // Reserved before any await: callers run these concurrently.
    const allowFirstLook = budget.looks > 0;
    if (allowFirstLook) {
      budget.looks -= 1;
    } else if (prior === undefined) {
      return {};
    }
    try {
      const result = await scanTranscript(file.path, prior, allowFirstLook);
      if (allowFirstLook && result?.firstLook === false) {
        budget.looks += 1; // only appends were read
      }
      if (result === undefined) {
        return toMeta(prior?.found ?? {});
      }
      states.set(file.path, result.state);
      return toMeta(result.state.found);
    } catch {
      states.delete(file.path);
      return {};
    }
  };

  /** Forgets the cached directory scan, e.g. when a transcript is created. */
  const invalidate = () => {
    indexedAt = Number.NEGATIVE_INFINITY;
    statedAt = Number.NEGATIVE_INFINITY;
  };

  return { find, listRecent, meta, invalidate };
};

type TranscriptReader = ReturnType<typeof createTranscriptReader>;

export type { TranscriptFile, TranscriptReader };
export {
  createTranscriptReader,
  encodeProjectDir,
  readTranscriptMeta,
  resolveConfigDir,
};
