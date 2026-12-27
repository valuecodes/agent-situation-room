import * as vscode from "vscode";

import { isBackgroundMode } from "~/core/permission-modes";
import type { BackgroundMode } from "~/core/permission-modes";

const SECTION = "agentSituationRoom";

/**
 * A user (machine) level value, ignoring workspace and folder values. Used
 * for settings a cloned repository must not control: which executable runs
 * and whether transcript content is read.
 */
const userValue = <T>(key: string, fallback: T): T => {
  const inspected = vscode.workspace.getConfiguration(SECTION).inspect<T>(key);
  return inspected?.globalValue ?? inspected?.defaultValue ?? fallback;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

const readSettings = () => {
  const config = vscode.workspace.getConfiguration(SECTION);
  // On by default; only an explicit user-level `false` turns it off.
  const historyEnabled = userValue<unknown>("history.enabled", true);
  return {
    historyEnabled: historyEnabled !== false,
    historyDays: clamp(config.get<number>("historyDays", 7), 1, 90),
    pollSeconds: clamp(config.get<number>("pollIntervalSeconds", 15), 2, 300),
    pollWhenHidden: config.get<boolean>("pollWhenHidden", false),
    contextWindow: clamp(
      config.get<number>("contextWindowTokens", 200_000),
      10_000,
      10_000_000
    ),
  };
};

const readClaudePath = (): string => {
  const value = userValue<unknown>("claudePath", "claude");
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : "claude";
};

/** The permission mode background plan jobs start in. User level only: a
 * cloned repository must never turn on `bypassPermissions`. */
const readBackgroundMode = (): BackgroundMode => {
  const value = userValue<unknown>("background.permissionMode", "auto");
  return isBackgroundMode(value) ? value : "auto";
};

export { readBackgroundMode, readClaudePath, readSettings, SECTION };
