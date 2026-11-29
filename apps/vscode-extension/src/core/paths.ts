import { resolve } from "node:path";

const normalize = (path: string, platform: NodeJS.Platform): string => {
  const resolved = resolve(path);
  // macOS and Windows file systems are case-insensitive by default.
  return platform === "linux" ? resolved : resolved.toLowerCase();
};

/** Whether two paths name the same directory (no symlink resolution). */
const isSamePath = (
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform
): boolean => normalize(a, platform) === normalize(b, platform);

export { isSamePath };
