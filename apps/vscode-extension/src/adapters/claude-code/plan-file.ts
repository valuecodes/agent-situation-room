import { realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";

import { plainFile } from "~/adapters/claude-code/transcripts";

// Plan mode names its files like `soft-inventing-rabbit.md`. Anything else
// (spaces, quotes, shell characters) is refused: `/ship-feature` later puts
// the path into shell commands.
const PLAN_NAME = /^[a-z0-9][a-z0-9-]*\.md$/;

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path.length > 0 && path.split(sep)[0] !== ".." && !isAbsolute(path);
};

/**
 * The plan file's real path when it is a plain file inside
 * `<configDir>/plans`, after resolving symlinks in every parent folder too.
 * `undefined` for anything else, including a path with whitespace (it is
 * passed on as one command argument).
 */
const checkPlanFile = async (
  configDir: string,
  planFile: string
): Promise<string | undefined> => {
  if (!PLAN_NAME.test(basename(planFile))) {
    return undefined;
  }
  try {
    const plans = await realpath(join(configDir, "plans"));
    const file = await realpath(planFile);
    if (
      !inside(plans, file) ||
      !PLAN_NAME.test(basename(file)) ||
      /\s/.test(file)
    ) {
      return undefined;
    }
    return (await plainFile(file)) === undefined ? undefined : file;
  } catch {
    return undefined;
  }
};

/** Where Claude Code looks for a user or project `/ship-feature`. */
const shipFeatureLocations = (configDir: string, projectPath: string) => [
  join(configDir, "commands", "ship-feature.md"),
  join(configDir, "skills", "ship-feature", "SKILL.md"),
  join(projectPath, ".claude", "commands", "ship-feature.md"),
  join(projectPath, ".claude", "skills", "ship-feature", "SKILL.md"),
];

const hasShipFeature = async (configDir: string, projectPath: string) => {
  for (const path of shipFeatureLocations(configDir, projectPath)) {
    if ((await plainFile(path)) !== undefined) {
      return true;
    }
  }
  return false;
};

/** The folders among `projectPaths` whose chats can run `/ship-feature`. */
const foldersWithShipFeature = async (
  configDir: string,
  projectPaths: Iterable<string>
): Promise<Set<string>> => {
  const folders = [...new Set(projectPaths)];
  const found = await Promise.all(
    folders.map((folder) => hasShipFeature(configDir, folder))
  );
  return new Set(folders.filter((_, index) => found[index] === true));
};

export { checkPlanFile, foldersWithShipFeature, hasShipFeature };
