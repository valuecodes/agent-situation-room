// Permission modes a chat runs in, as Claude Code names them in transcripts
// and accepts in `--permission-mode` ("default" is the CLI's "manual").

const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "plan",
  "auto",
  "dontAsk",
  "bypassPermissions",
] as const;

type PermissionMode = (typeof PERMISSION_MODES)[number];

const KNOWN = new Set<string>(PERMISSION_MODES);

const isPermissionMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" && KNOWN.has(value);

const MODE_LABELS: Record<PermissionMode, string> = {
  default: "Manual",
  acceptEdits: "Accept edits",
  plan: "Plan",
  auto: "Auto",
  dontAsk: "Don't ask",
  bypassPermissions: "Bypass permissions",
};

/**
 * The modes the dashboard offers to start or resume a chat in, in Claude
 * Code's Shift+Tab order. `bypassPermissions` comes last and is confirmed
 * each time it is picked.
 */
const PICKABLE_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "plan",
  "auto",
  "dontAsk",
  "bypassPermissions",
];

/**
 * The modes a background plan job may run in: none that waits on the user
 * at every step (`default`) or never edits (`plan`).
 */
const BACKGROUND_MODES = [
  "auto",
  "acceptEdits",
  "dontAsk",
  "bypassPermissions",
] as const satisfies readonly PermissionMode[];

type BackgroundMode = (typeof BACKGROUND_MODES)[number];

const isBackgroundMode = (value: unknown): value is BackgroundMode =>
  typeof value === "string" &&
  (BACKGROUND_MODES as readonly string[]).includes(value);

export type { BackgroundMode, PermissionMode };
export { isBackgroundMode, isPermissionMode, MODE_LABELS, PICKABLE_MODES };
