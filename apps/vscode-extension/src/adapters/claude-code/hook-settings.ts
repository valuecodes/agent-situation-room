import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";

// Adds and removes this extension's PermissionRequest hook in Claude Code's
// user settings (`~/.claude/settings.json`), leaving everything else as it
// was. Only the user's own Enable/Disable commands call this.

const HOOK_FILE = "permission-hook.cjs";
/** Part of the extension's storage path: tells our entry from the user's. */
const HOOK_MARKER = "agent-situation-room";
// Claude Code does not stop the hook when its own prompt is answered: kept
// short so a hook no window let go of does not linger.
const HOOK_TIMEOUT_S = 300;
/** The hook gives up a little before Claude Code would stop it. */
const HOOK_WAIT_MS = (HOOK_TIMEOUT_S - 10) * 1000;

type Settings = Record<string, unknown>;
type SettingsEdit =
  | { ok: true; settings: Settings; changed: boolean }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Settings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Quoted in the command, so it must hold nothing a shell would expand.
const SAFE_PATH = /^[\w ./@+,:~-]+$/;

/** The hook's command line, or `undefined` for a path unsafe to quote. */
const hookCommand = (scriptPath: string): string | undefined =>
  SAFE_PATH.test(scriptPath) && scriptPath.includes(HOOK_MARKER)
    ? `node "${scriptPath}"`
    : undefined;

const isOurHandler = (handler: unknown) =>
  isRecord(handler) &&
  typeof handler.command === "string" &&
  handler.command.includes(HOOK_FILE) &&
  handler.command.includes(HOOK_MARKER);

/** The `PermissionRequest` groups with our handlers taken out. */
const othersOnly = (groups: unknown[]) =>
  groups.flatMap((group) => {
    if (!isRecord(group) || !Array.isArray(group.hooks)) {
      return [group];
    }
    const hooks = group.hooks.filter((handler) => !isOurHandler(handler));
    if (hooks.length === group.hooks.length) {
      return [group];
    }
    return hooks.length === 0 ? [] : [{ ...group, hooks }];
  });

/** The settings' hook groups, or a reason not to touch them. */
const readGroups = (
  settings: unknown
):
  | { ok: true; settings: Settings; hooks: Settings; groups: unknown[] }
  | { ok: false; reason: string } => {
  if (!isRecord(settings)) {
    return { ok: false, reason: "The settings file is not a JSON object." };
  }
  const hooks = settings.hooks ?? {};
  if (!isRecord(hooks)) {
    return { ok: false, reason: "Its `hooks` value is not an object." };
  }
  const groups = hooks.PermissionRequest ?? [];
  if (!Array.isArray(groups)) {
    return {
      ok: false,
      reason: "Its `hooks.PermissionRequest` value is not a list.",
    };
  }
  return { ok: true, settings, hooks, groups };
};

const hasApprovalHook = (settings: unknown): boolean => {
  const read = readGroups(settings);
  return (
    read.ok &&
    read.groups.some(
      (group) =>
        isRecord(group) &&
        Array.isArray(group.hooks) &&
        group.hooks.some(isOurHandler)
    )
  );
};

/** The entry added: every tool (no matcher), shown to the user first. */
const approvalHookEntry = (command: string) => ({
  hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }],
});

/** Adds our entry, replacing any earlier one of ours. */
const withApprovalHook = (settings: unknown, command: string): SettingsEdit => {
  const read = readGroups(settings);
  if (!read.ok) {
    return read;
  }
  const entry = approvalHookEntry(command);
  const next = {
    ...read.settings,
    hooks: {
      ...read.hooks,
      PermissionRequest: [...othersOnly(read.groups), entry],
    },
  };
  return {
    ok: true,
    settings: next,
    changed: JSON.stringify(next) !== JSON.stringify(read.settings),
  };
};

/** Removes our handlers, and the keys they leave empty. */
const withoutApprovalHook = (settings: unknown): SettingsEdit => {
  const read = readGroups(settings);
  if (!read.ok) {
    return read;
  }
  if (!hasApprovalHook(settings)) {
    return { ok: true, settings: read.settings, changed: false };
  }
  const { PermissionRequest: _removed, ...otherEvents } = read.hooks;
  const groups = othersOnly(read.groups);
  const hooks =
    groups.length === 0
      ? otherEvents
      : { ...otherEvents, PermissionRequest: groups };
  const { hooks: _oldHooks, ...rest } = read.settings;
  const next = Object.keys(hooks).length === 0 ? rest : { ...rest, hooks };
  return { ok: true, settings: next, changed: true };
};

/** The file's text, `undefined` when it does not exist. */
const readText = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

type SettingsRead =
  | { ok: true; settings: unknown; text: string | undefined }
  | { ok: false; reason: string };

/** Missing means empty; anything unreadable or not JSON is refused. */
const readSettingsFile = async (path: string): Promise<SettingsRead> => {
  let text: string | undefined;
  try {
    text = await readText(path);
  } catch {
    return { ok: false, reason: "The settings file could not be read." };
  }
  if (text === undefined) {
    return { ok: true, settings: {}, text };
  }
  try {
    return { ok: true, settings: JSON.parse(text) as unknown, text };
  } catch {
    return { ok: false, reason: "The settings file is not valid JSON." };
  }
};

const MAX_TRIES = 3;

/**
 * Applies `edit` to the settings file: written next to it and renamed over
 * it, keeping its permissions. Just before the rename the file is read again,
 * and if anything else (e.g. Claude Code) changed it meanwhile, the edit is
 * redone on the new content rather than overwriting that change.
 */
const updateSettingsFile = async (
  path: string,
  edit: (settings: unknown) => SettingsEdit
): Promise<{ ok: true; changed: boolean } | { ok: false; reason: string }> => {
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const read = await readSettingsFile(path);
    if (!read.ok) {
      return read;
    }
    const result = edit(read.settings);
    if (!result.ok || !result.changed) {
      return result.ok ? { ok: true, changed: false } : result;
    }
    const mode = await stat(path).then(
      (stats) => stats.mode & 0o777,
      () => 0o600
    );
    // Its own name per edit: another window may be editing at the same time.
    const temporary = `${path}.${HOOK_MARKER}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporary,
        `${JSON.stringify(result.settings, null, 2)}\n`,
        { mode, flag: "wx" }
      );
      if ((await readText(path)) === read.text) {
        await rename(temporary, path);
        return { ok: true, changed: true };
      }
    } finally {
      // Gone after a rename; removed after a conflict or a failure.
      await rm(temporary, { force: true });
    }
  }
  return {
    ok: false,
    reason: "The settings file kept changing while it was being edited.",
  };
};

export {
  approvalHookEntry,
  hasApprovalHook,
  HOOK_FILE,
  HOOK_WAIT_MS,
  hookCommand,
  readSettingsFile,
  updateSettingsFile,
  withApprovalHook,
  withoutApprovalHook,
};
