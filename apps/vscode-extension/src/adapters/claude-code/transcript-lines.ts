// Parsing of transcript JSONL lines, best effort: the format is internal to
// Claude Code. Only titles, the first prompt and the working directory are
// taken; everything else is skipped, most of it without parsing.

type TranscriptMeta = {
  /** A title the user set (e.g. `/rename`). */
  customTitle?: string;
  /** Claude Code's generated title (or an older summary). */
  generatedTitle?: string;
  /** The first prompt the user typed, cleaned and shortened. */
  firstPrompt?: string;
  cwd?: string;
};

/** Everything found so far in one transcript. */
type Found = {
  customTitle?: string;
  aiTitle?: string;
  summary?: string;
  firstPrompt?: string;
  cwd?: string;
};

const MAX_TITLE = 200;
const MAX_PROMPT = 80;
const MAX_CWD = 4096;

const TITLE_FIELDS = [
  ["custom-title", "customTitle"],
  ["ai-title", "aiTitle"],
  ["summary", "summary"],
] as const;

const PASTED_CONTENT =
  /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g;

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

/** The first text block of a message's content, or the string content. */
const messageText = (message: unknown): string | undefined => {
  if (typeof message !== "object" || message === null) {
    return undefined;
  }
  const { content } = message as Record<string, unknown>;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return undefined;
  }
  for (const block of content as unknown[]) {
    if (typeof block === "object" && block !== null) {
      const { type, text } = block as Record<string, unknown>;
      if (type === "text" && typeof text === "string") {
        return text;
      }
    }
  }
  return undefined;
};

/** The text a user typed, or `undefined` for anything else (meta records,
 * slash commands, tool results, interruptions). Shortened to one line. */
const promptText = (record: Record<string, unknown>): string | undefined => {
  if (
    record.type !== "user" ||
    record.isMeta === true ||
    record.isSidechain === true
  ) {
    return undefined;
  }
  const cleaned = messageText(record.message)
    ?.replaceAll(PASTED_CONTENT, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (
    cleaned === undefined ||
    cleaned.length === 0 ||
    cleaned.startsWith("<") ||
    cleaned.startsWith("[Request interrupted")
  ) {
    return undefined;
  }
  return cleaned.length > MAX_PROMPT
    ? `${cleaned.slice(0, MAX_PROMPT - 1).trimEnd()}…`
    : cleaned;
};

/** Folds complete JSONL lines into `found`. The last occurrence of each
 * title type wins; the first cwd and first prompt win. Lines that cannot
 * hold anything still missing are skipped without parsing. */
const foldLines = (found: Found, lines: Iterable<string>): Found => {
  const next = { ...found };
  for (const line of lines) {
    const wantsCwd = next.cwd === undefined && line.includes('"cwd"');
    const wantsPrompt =
      next.firstPrompt === undefined && line.includes('"type":"user"');
    const mayHoldTitle = TITLE_FIELDS.some(([type]) =>
      line.includes(`"${type}"`)
    );
    if (!wantsCwd && !wantsPrompt && !mayHoldTitle) {
      continue;
    }
    const record = readRecord(line);
    if (record === undefined) {
      continue;
    }
    if (next.cwd === undefined && typeof record.cwd === "string") {
      next.cwd = record.cwd.length <= MAX_CWD ? record.cwd : undefined;
    }
    next.firstPrompt ??= promptText(record);
    for (const [type, field] of TITLE_FIELDS) {
      const value = record[field];
      if (record.type === type && typeof value === "string" && value.trim()) {
        next[field] = value.trim().slice(0, MAX_TITLE);
      }
    }
  }
  return next;
};

const hasTitle = (found: Found) =>
  found.customTitle !== undefined ||
  found.aiTitle !== undefined ||
  found.summary !== undefined;

const toMeta = (found: Found): TranscriptMeta => ({
  customTitle: found.customTitle,
  generatedTitle: found.aiTitle ?? found.summary,
  firstPrompt: found.firstPrompt,
  cwd: found.cwd,
});

/** Extracts titles, first prompt and cwd from complete JSONL lines. */
const extractMeta = (lines: string[]): TranscriptMeta =>
  toMeta(foldLines({}, lines));

export type { Found, TranscriptMeta };
export { extractMeta, foldLines, hasTitle, toMeta };
