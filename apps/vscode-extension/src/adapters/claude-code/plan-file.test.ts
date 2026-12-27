import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  checkPlanFile,
  foldersWithShipFeature,
  hasShipFeature,
} from "~/adapters/claude-code/plan-file";

let root: string;
let configDir: string;
let plans: string;

describe("plan file", () => {
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "asr-plan-")));
    configDir = join(root, "claude");
    plans = join(configDir, "plans");
    await mkdir(plans, { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  describe("checkPlanFile", () => {
    it("accepts a plain plan file inside the plans folder", async () => {
      const file = join(plans, "soft-inventing-rabbit.md");
      await writeFile(file, "# Plan\n");
      await expect(checkPlanFile(configDir, file)).resolves.toBe(file);
    });

    it("refuses names that are not plan-mode slugs", async () => {
      for (const name of ["My Plan.md", "a;rm -rf x.md", "plan.txt", "-x.md"]) {
        const file = join(plans, name);
        await writeFile(file, "x");
        await expect(checkPlanFile(configDir, file)).resolves.toBeUndefined();
      }
    });

    it("refuses files outside the plans folder, also through ..", async () => {
      const outside = join(root, "elsewhere.md");
      await writeFile(outside, "x");
      await expect(checkPlanFile(configDir, outside)).resolves.toBeUndefined();
      await expect(
        checkPlanFile(configDir, join(plans, "..", "..", "elsewhere.md"))
      ).resolves.toBeUndefined();
    });

    it("refuses a symlinked file and a symlinked parent folder", async () => {
      const target = join(root, "secret.md");
      await writeFile(target, "x");
      const link = join(plans, "linked-plan.md");
      await symlink(target, link);
      await expect(checkPlanFile(configDir, link)).resolves.toBeUndefined();

      const realDir = join(root, "real");
      await mkdir(realDir);
      await writeFile(join(realDir, "inner-plan.md"), "x");
      await symlink(realDir, join(plans, "sub"));
      await expect(
        checkPlanFile(configDir, join(plans, "sub", "inner-plan.md"))
      ).resolves.toBeUndefined();
    });

    it("refuses a missing file", async () => {
      await expect(
        checkPlanFile(configDir, join(plans, "gone-plan.md"))
      ).resolves.toBeUndefined();
    });
  });

  describe("foldersWithShipFeature", () => {
    it("keeps the folders with a project command", async () => {
      const [a, b] = [join(root, "a"), join(root, "b")];
      const skill = join(a, ".claude", "skills", "ship-feature");
      await mkdir(skill, { recursive: true });
      await writeFile(join(skill, "SKILL.md"), "x");
      await expect(
        foldersWithShipFeature(configDir, [a, b, a])
      ).resolves.toEqual(new Set([a]));
    });

    it("keeps every folder with a user command", async () => {
      await mkdir(join(configDir, "commands"));
      await writeFile(join(configDir, "commands", "ship-feature.md"), "x");
      await expect(
        foldersWithShipFeature(configDir, ["/a", "/b"])
      ).resolves.toEqual(new Set(["/a", "/b"]));
    });
  });

  describe("hasShipFeature", () => {
    it("finds a user command or a project command", async () => {
      const project = join(root, "project");
      await mkdir(project);
      await expect(hasShipFeature(configDir, project)).resolves.toBe(false);
      await mkdir(join(project, ".claude", "commands"), { recursive: true });
      await writeFile(
        join(project, ".claude", "commands", "ship-feature.md"),
        "x"
      );
      await expect(hasShipFeature(configDir, project)).resolves.toBe(true);
    });
  });
});
