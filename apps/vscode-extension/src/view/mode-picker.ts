import * as vscode from "vscode";

import { MODE_LABELS, PICKABLE_MODES } from "~/core/permission-modes";
import type { PermissionMode } from "~/core/permission-modes";

/** `keep` passes no mode: Claude Code's own choice (its default, or the
 * mode a resumed chat last ran in). */
type ModeChoice = { mode: PermissionMode } | { mode: "keep" };

type Item = vscode.QuickPickItem & { choice: ModeChoice };

const MODE_DETAILS: Partial<Record<PermissionMode, string>> = {
  default: "Asks before each tool that needs permission",
  acceptEdits: "Edits files without asking",
  plan: "Explores and plans, makes no changes",
  auto: "A classifier approves or blocks each action",
  dontAsk: "Denies anything not allowed in your settings",
  bypassPermissions:
    "Skips permission checks: only in a container or VM. Asks to confirm",
};

const BYPASS_CONFIRM = "Use Bypass Permissions";

/** Bypass is confirmed every time: one stray pick must not start it. */
const confirmBypass = async () =>
  (await vscode.window.showWarningMessage(
    "Run this chat with bypass permissions?",
    {
      modal: true,
      detail:
        "Claude runs every command and edit without asking, and no classifier reviews them: only your deny rules and a few built-in checks still apply. Claude Code's docs advise it only in an isolated container or VM without internet access.",
    },
    BYPASS_CONFIRM
  )) === BYPASS_CONFIRM;

/**
 * Asks which permission mode to start or resume a chat in. The first item
 * passes no mode. Resolves to undefined when the picker is dismissed.
 */
const pickMode = async (options: {
  title: string;
  /** The first item: e.g. "Your default", "Keep its mode". */
  keepLabel: string;
  keepDetail: string;
  /** Marked as the current mode. */
  current?: PermissionMode;
}): Promise<ModeChoice | undefined> => {
  const items: Item[] = [
    {
      label: options.keepLabel,
      detail: options.keepDetail,
      choice: { mode: "keep" },
    },
    ...PICKABLE_MODES.map((mode) => ({
      label:
        mode === "bypassPermissions"
          ? `$(warning) ${MODE_LABELS[mode]}`
          : MODE_LABELS[mode],
      description: mode === options.current ? "current" : undefined,
      detail: MODE_DETAILS[mode],
      choice: { mode },
    })),
  ];
  const picked = await vscode.window.showQuickPick(items, {
    title: options.title,
    placeHolder: "Permission mode (Shift+Tab in the chat changes it later)",
  });
  if (picked?.choice.mode === "bypassPermissions" && !(await confirmBypass())) {
    return undefined;
  }
  return picked?.choice;
};

const modeOf = (choice: ModeChoice): PermissionMode | undefined =>
  choice.mode === "keep" ? undefined : choice.mode;

export { modeOf, pickMode };
