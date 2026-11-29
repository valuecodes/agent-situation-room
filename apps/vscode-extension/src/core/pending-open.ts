import { isSamePath } from "~/core/paths";

/**
 * "Open this chat once its folder is in the window", left by **Add to
 * Window** and picked up after the folders change or the window reloads.
 * Lives in extension state for a short time only.
 */
type PendingOpen = {
  providerId: string;
  sessionId: string;
  folder: string;
  expiresAt: number;
};

const PENDING_OPEN_TTL_MS = 120_000;

const parsePendingOpen = (value: unknown): PendingOpen | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const raw = value as Partial<Record<keyof PendingOpen, unknown>>;
  return typeof raw.providerId === "string" &&
    typeof raw.sessionId === "string" &&
    typeof raw.folder === "string" &&
    typeof raw.expiresAt === "number"
    ? {
        providerId: raw.providerId,
        sessionId: raw.sessionId,
        folder: raw.folder,
        expiresAt: raw.expiresAt,
      }
    : undefined;
};

/**
 * What a window should do with a pending open: `open` it (its folder is open
 * here), `drop` it (expired), or `keep` it for the window it was meant for.
 */
const decidePendingOpen = (
  pending: PendingOpen,
  folders: string[],
  now: number
): "open" | "drop" | "keep" => {
  if (pending.expiresAt <= now) {
    return "drop";
  }
  return folders.some((folder) => isSamePath(folder, pending.folder))
    ? "open"
    : "keep";
};

export type { PendingOpen };
export { decidePendingOpen, parsePendingOpen, PENDING_OPEN_TTL_MS };
