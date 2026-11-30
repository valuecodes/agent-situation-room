import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// Claude Code documents transcripts at
// `<config dir>/projects/<cwd with non-alphanumerics replaced by '-'>/<session-id>.jsonl`
// (code.claude.com/docs/en/sessions). The file *contents* are documented as
// internal and unstable, so they are read only while `history.enabled` is on
// (titles and history), in small capped chunks, and only for a title and a
// working directory.

type TranscriptFile = { sessionId: string; path: string; mtimeMs: number };
type TranscriptMeta = {
  /** A title the user set (e.g. `/rename`). */
  customTitle?: string;
  /** Claude Code's generated title (or an older summary). */
  generatedTitle?: string;
  cwd?: string;
};

type ReaderOptions = {
  configDir: string;
  /** Minimum time between directory rescans. */
  rescanMs?: number;
  now?: () => number;
};

const UUID_FILE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const CHUNK_BYTES = 16 * 1024;
const MAX_PROJECT_DIRS = 2000;
const MAX_INDEXED_FILES = 20_000;
const MAX_TITLE = 200;
const MAX_CWD = 4096;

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

const readRecord = (line: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const TITLE_FIELDS: [type: string, field: string][] = [
  ["custom-title", "customTitle"],
  ["ai-title", "aiTitle"],
  ["summary", "summary"],
];

/** Extracts titles and cwd from complete JSONL lines, best effort. The last
 * occurrence of each title type wins. */
const extractMeta = (lines: string[]): TranscriptMeta => {
  let cwd: string | undefined;
  const titles = new Map<string, string>();
  for (const line of lines) {
    const record = readRecord(line);
    if (record === undefined) {
      continue;
    }
    if (cwd === undefined && typeof record.cwd === "string") {
      cwd = record.cwd.length <= MAX_CWD ? record.cwd : undefined;
    }
    for (const [type, field] of TITLE_FIELDS) {
      const value = record[field];
      if (record.type === type && typeof value === "string" && value.trim()) {
        titles.set(type, value.trim().slice(0, MAX_TITLE));
      }
    }
  }
  return {
    customTitle: titles.get("custom-title"),
    generatedTitle: titles.get("ai-title") ?? titles.get("summary"),
    cwd,
  };
};

/** Reads the first and last chunk of a transcript without following links. */
const readTranscriptMeta = async (path: string): Promise<TranscriptMeta> => {
  // O_NOFOLLOW refuses a symlink swapped in after the index was built. It is
  // missing on Windows, where the earlier lstat checks remain the guard.
  const noFollow = "O_NOFOLLOW" in constants ? constants.O_NOFOLLOW : 0;
  const flags = constants.O_RDONLY | noFollow;
  const handle = await open(path, flags);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return {};
    }
    const headLength = Math.min(CHUNK_BYTES, stats.size);
    const head = Buffer.alloc(headLength);
    await handle.read(head, 0, headLength, 0);
    const headLines = head.toString("utf8").split("\n");
    if (stats.size > headLength) {
      headLines.pop(); // possibly cut mid-line
    }
    let tailLines: string[] = [];
    if (stats.size > headLength) {
      const start = Math.max(headLength, stats.size - CHUNK_BYTES);
      const tail = Buffer.alloc(stats.size - start);
      await handle.read(tail, 0, tail.length, start);
      tailLines = tail.toString("utf8").split("\n").slice(1);
    }
    return extractMeta([...headLines, ...tailLines]);
  } finally {
    await handle.close();
  }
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
  const metaCache = new Map<
    string,
    { mtimeMs: number; meta: TranscriptMeta }
  >();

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
   * Best-effort title and cwd (`history.enabled` only). Never throws. Uncached
   * files cost one unit of `budget` (two chunks of 16 KB); once it is spent,
   * the rest wait for a later poll.
   */
  const meta = async (
    file: TranscriptFile,
    budget: { reads: number }
  ): Promise<TranscriptMeta> => {
    const cached = metaCache.get(file.path);
    if (cached?.mtimeMs === file.mtimeMs) {
      return cached.meta;
    }
    if (budget.reads <= 0) {
      return {};
    }
    budget.reads -= 1;
    const result = await readTranscriptMeta(file.path).catch(() => ({}));
    metaCache.set(file.path, { mtimeMs: file.mtimeMs, meta: result });
    return result;
  };

  return { find, listRecent, meta };
};

type TranscriptReader = ReturnType<typeof createTranscriptReader>;

export type { TranscriptFile, TranscriptReader };
export {
  createTranscriptReader,
  encodeProjectDir,
  extractMeta,
  readTranscriptMeta,
  resolveConfigDir,
};
