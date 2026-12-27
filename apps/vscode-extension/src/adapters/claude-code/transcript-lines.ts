// Parsing of transcript JSONL lines, best effort: the format is internal to
// Claude Code. Only titles, the first prompt, the working directory, the plan
// file path, the latest reply line, the pending tool or question, the
// context size and the permission mode are taken; everything else is skipped, most of it without
// parsing.

import { isPermissionMode } from "~/core/permission-modes";
import type { PermissionMode } from "~/core/permission-modes";
import type { PendingQuestion } from "~/core/types";

type ContextFound = { tokens: number; model?: string };

type TranscriptMeta = {
  /** A title the user set (e.g. `/rename`). */
  customTitle?: string;
  /** Claude Code's generated title (or an older summary). */
  generatedTitle?: string;
  /** The first prompt the user typed, cleaned and shortened. */
  firstPrompt?: string;
  cwd?: string;
  /** The plan file plan mode last wrote to (a path, never its content). */
  planFile?: string;
  /** The last text Claude wrote, on one line and shortened. */
  lastText?: string;
  /** The tool call or question Claude made last, if no reply or prompt
   * followed it: what a waiting session waits on. */
  pending?: string;
  /** When `pending` is an `AskUserQuestion`: its questions, capped. */
  questions?: PendingQuestion[];
  /** Context window use reported with Claude's last reply. */
  context?: ContextFound;
  /** The permission mode as of the last prompt: Claude Code writes it with
   * each prompt (and a Shift+Tab change at the next prompt or on exit). */
  permissionMode?: PermissionMode;
};

/** Everything found so far in one transcript. */
type Found = {
  customTitle?: string;
  aiTitle?: string;
  summary?: string;
  firstPrompt?: string;
  cwd?: string;
  planFile?: string;
  lastText?: string;
  pending?: string;
  questions?: PendingQuestion[];
  context?: ContextFound;
  permissionMode?: PermissionMode;
};

const MAX_TITLE = 200;
const MAX_PROMPT = 80;
const MAX_PREVIEW = 160;
/** `AskUserQuestion` allows 1–4 questions of 2–4 options; the caps match. */
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 4;
const MAX_LABEL = 60;
const MAX_CWD = 4096;
/** Tool inputs that say what a call does, in order of preference. */
const TOOL_SUBJECTS = ["command", "file_path", "url", "pattern", "path"];
/** Claude Code's own stand-in messages (API errors, interruptions). */
const SYNTHETIC_MODEL = "<synthetic>";

const TITLE_FIELDS = [
  ["custom-title", "customTitle"],
  ["ai-title", "aiTitle"],
  ["summary", "summary"],
] as const;

// Attachments plan mode adds when it starts or ends; both name the plan file.
const PLAN_ATTACHMENTS = new Set(["plan_mode", "plan_mode_exit"]);

/** `attachment.planFilePath` of a plan-mode attachment line, if any. */
const planFileOf = (record: Record<string, unknown>): string | undefined => {
  if (record.type !== "attachment") {
    return undefined;
  }
  const { attachment } = record;
  if (typeof attachment !== "object" || attachment === null) {
    return undefined;
  }
  const { type, planFilePath } = attachment as Record<string, unknown>;
  return typeof type === "string" &&
    PLAN_ATTACHMENTS.has(type) &&
    typeof planFilePath === "string" &&
    planFilePath.length > 0 &&
    planFilePath.length <= MAX_CWD
    ? planFilePath
    : undefined;
};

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

/** Whitespace collapsed to single spaces, cut to `max` with an ellipsis. */
const oneLine = (text: string, max: number): string | undefined => {
  const cleaned = text.replaceAll(/\s+/g, " ").trim();
  if (cleaned.length === 0) {
    return undefined;
  }
  return cleaned.length > max
    ? `${cleaned.slice(0, max - 1).trimEnd()}…`
    : cleaned;
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const finiteCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/** `Bash: npm test`, or the question an `AskUserQuestion` call asks. */
const describeToolUse = (block: Record<string, unknown>) => {
  const { name } = block;
  if (typeof name !== "string" || name.length === 0) {
    return undefined;
  }
  const input = asRecord(block.input) ?? {};
  if (name === "AskUserQuestion" && Array.isArray(input.questions)) {
    const question = asRecord(input.questions[0])?.question;
    if (typeof question === "string") {
      return oneLine(question, MAX_PREVIEW);
    }
  }
  const tool = name.slice(0, 64);
  const subject = TOOL_SUBJECTS.map((field) => input[field]).find(
    (value) => typeof value === "string" && value.trim().length > 0
  );
  return typeof subject === "string"
    ? oneLine(`${tool}: ${subject}`, MAX_PREVIEW)
    : tool;
};

/** One option's label: a plain string or `{ label }`. */
const optionLabel = (option: unknown): string | undefined => {
  const label = typeof option === "string" ? option : asRecord(option)?.label;
  return typeof label === "string" ? oneLine(label, MAX_LABEL) : undefined;
};

/** One question of an `AskUserQuestion` call, or `undefined` without text. */
const questionOf = (value: unknown): PendingQuestion | undefined => {
  const fields = asRecord(value);
  const question =
    typeof fields?.question === "string"
      ? oneLine(fields.question, MAX_PREVIEW)
      : undefined;
  if (fields === undefined || question === undefined) {
    return undefined;
  }
  const labels = (Array.isArray(fields.options) ? fields.options : [])
    .map(optionLabel)
    .filter((label) => label !== undefined);
  const header =
    typeof fields.header === "string"
      ? oneLine(fields.header, MAX_LABEL)
      : undefined;
  return {
    ...(header === undefined ? {} : { header }),
    question,
    multiSelect: fields.multiSelect === true,
    options: labels.slice(0, MAX_OPTIONS),
    moreOptions: Math.max(0, labels.length - MAX_OPTIONS),
  };
};

/** The questions of an `AskUserQuestion` call, capped; else `undefined`. */
const questionsOf = (
  block: Record<string, unknown>
): PendingQuestion[] | undefined => {
  const questions = asRecord(block.input)?.questions;
  if (block.name !== "AskUserQuestion" || !Array.isArray(questions)) {
    return undefined;
  }
  const found = questions
    .slice(0, MAX_QUESTIONS)
    .map(questionOf)
    .filter((question) => question !== undefined);
  return found.length > 0 ? found : undefined;
};

/**
 * Folds one assistant record (a main-thread one, not Claude Code's own
 * stand-ins) into `found`. Claude Code writes one line per content block and
 * repeats the message's usage on each, so the last line wins throughout.
 */
const foldAssistant = (found: Found, record: Record<string, unknown>) => {
  const message = asRecord(record.message);
  if (message === undefined || message.model === SYNTHETIC_MODEL) {
    return;
  }
  const usage = asRecord(message.usage);
  if (usage !== undefined) {
    const tokens =
      finiteCount(usage.input_tokens) +
      finiteCount(usage.cache_read_input_tokens) +
      finiteCount(usage.cache_creation_input_tokens);
    if (tokens > 0) {
      const { model } = message;
      found.context =
        typeof model === "string" && model.length > 0
          ? { tokens, model: model.slice(0, 100) }
          : { tokens };
    }
  }
  const blocks = Array.isArray(message.content) ? message.content : [];
  let text: string | undefined;
  let toolUse: string | undefined;
  let questions: PendingQuestion[] | undefined;
  for (const block of blocks) {
    const fields = asRecord(block);
    if (fields?.type === "text" && typeof fields.text === "string") {
      text = oneLine(fields.text, MAX_PREVIEW) ?? text;
    } else if (fields?.type === "tool_use") {
      const described = describeToolUse(fields);
      if (described !== undefined) {
        toolUse = described;
        questions = questionsOf(fields);
      }
    }
  }
  if (text !== undefined) {
    found.lastText = text;
  }
  if (toolUse !== undefined) {
    found.pending = toolUse;
    found.questions = questions;
  } else if (text !== undefined) {
    found.pending = undefined;
    found.questions = undefined;
  }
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
 * title type, of the plan file, of the permission mode and of the reply
 * fields wins; the first cwd
 * and first prompt win. Lines that cannot hold anything still missing are
 * skipped without parsing. */
const foldLines = (found: Found, lines: Iterable<string>): Found => {
  const next = { ...found };
  for (const line of lines) {
    const mainThread = !line.includes('"isSidechain":true');
    const isUser = line.includes('"type":"user"');
    // Anything after a tool call (its result, an answer, a new prompt)
    // settles it. Checked on the raw line, so tool results stay unparsed.
    if (isUser && mainThread) {
      next.pending = undefined;
      next.questions = undefined;
    }
    const wantsCwd = next.cwd === undefined && line.includes('"cwd"');
    const wantsPrompt = next.firstPrompt === undefined && isUser;
    const mayHoldTitle = TITLE_FIELDS.some(([type]) =>
      line.includes(`"${type}"`)
    );
    const mayHoldPlan = line.includes('"planFilePath"');
    const mayHoldMode = line.includes('"type":"permission-mode"');
    const mayBeReply = mainThread && line.includes('"type":"assistant"');
    if (
      !wantsCwd &&
      !wantsPrompt &&
      !mayHoldTitle &&
      !mayHoldPlan &&
      !mayHoldMode &&
      !mayBeReply
    ) {
      continue;
    }
    const record = readRecord(line);
    if (record === undefined) {
      continue;
    }
    if (record.type === "assistant" && record.isSidechain !== true) {
      foldAssistant(next, record);
    }
    if (next.cwd === undefined && typeof record.cwd === "string") {
      next.cwd = record.cwd.length <= MAX_CWD ? record.cwd : undefined;
    }
    next.firstPrompt ??= promptText(record);
    next.planFile = planFileOf(record) ?? next.planFile;
    if (
      record.type === "permission-mode" &&
      isPermissionMode(record.permissionMode)
    ) {
      next.permissionMode = record.permissionMode;
    }
    for (const [type, field] of TITLE_FIELDS) {
      const value = record[field];
      if (record.type === type && typeof value === "string" && value.trim()) {
        next[field] = value.trim().slice(0, MAX_TITLE);
      }
    }
  }
  return next;
};

const toMeta = (found: Found): TranscriptMeta => ({
  customTitle: found.customTitle,
  generatedTitle: found.aiTitle ?? found.summary,
  firstPrompt: found.firstPrompt,
  cwd: found.cwd,
  ...(found.planFile === undefined ? {} : { planFile: found.planFile }),
  ...(found.lastText === undefined ? {} : { lastText: found.lastText }),
  ...(found.pending === undefined ? {} : { pending: found.pending }),
  ...(found.questions === undefined ? {} : { questions: found.questions }),
  ...(found.context === undefined ? {} : { context: found.context }),
  ...(found.permissionMode === undefined
    ? {}
    : { permissionMode: found.permissionMode }),
});

/** Extracts titles, first prompt and cwd from complete JSONL lines. */
const extractMeta = (lines: string[]): TranscriptMeta =>
  toMeta(foldLines({}, lines));

export type { Found, TranscriptMeta };
export { extractMeta, foldLines, toMeta };
