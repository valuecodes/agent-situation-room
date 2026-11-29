import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createTranscriptReader,
  encodeProjectDir,
  extractMeta,
  readTranscriptMeta,
  resolveConfigDir,
} from "~/adapters/claude-code/transcripts";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";

let configDir: string;
let projects: string;

const never = (): never => {
  throw new Error("Expected a value");
};

const transcript = (...records: object[]) =>
  `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;

describe("transcripts", () => {
  beforeEach(async () => {
    configDir = await mkdtemp(join(tmpdir(), "asr-transcripts-"));
    projects = join(configDir, "projects");
    await mkdir(projects);
  });

  afterEach(async () => {
    await rm(configDir, { recursive: true, force: true });
  });

  describe("resolveConfigDir", () => {
    it("honours CLAUDE_CONFIG_DIR and falls back to ~/.claude", () => {
      expect(resolveConfigDir({ CLAUDE_CONFIG_DIR: "/custom" })).toBe(
        "/custom"
      );
      expect(resolveConfigDir({ CLAUDE_CONFIG_DIR: "" })).toMatch(/\.claude$/);
    });
  });

  describe("encodeProjectDir", () => {
    it("replaces every non-alphanumeric character with a dash", () => {
      expect(encodeProjectDir("/home/me/my_app.v2")).toBe("-home-me-my-app-v2");
    });
  });

  describe("extractMeta", () => {
    it("separates a custom title from the generated one", () => {
      const lines = transcript(
        { type: "user", cwd: "/work/app" },
        { type: "summary", summary: "Summary" },
        { type: "ai-title", aiTitle: "Old AI title" },
        { type: "ai-title", aiTitle: "AI title" },
        { type: "custom-title", customTitle: "Mine" }
      ).split("\n");
      expect(extractMeta(lines)).toStrictEqual({
        customTitle: "Mine",
        generatedTitle: "AI title",
        cwd: "/work/app",
      });
    });

    it("falls back to a summary as the generated title", () => {
      expect(
        extractMeta(transcript({ type: "summary", summary: "S" }).split("\n"))
      ).toStrictEqual({
        customTitle: undefined,
        generatedTitle: "S",
        cwd: undefined,
      });
    });

    it("ignores corrupt lines and non-object records", () => {
      expect(
        extractMeta([
          "{not json",
          "[1,2]",
          '"text"',
          '{"type":"ai-title","aiTitle":"Ok"}',
        ])
      ).toStrictEqual({
        customTitle: undefined,
        generatedTitle: "Ok",
        cwd: undefined,
      });
    });
  });

  describe("readTranscriptMeta", () => {
    it("reads the title from the tail of a large file", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const path = join(dir, `${ID_A}.jsonl`);
      const filler = Array.from({ length: 2000 }, () => ({
        type: "user",
        text: "x".repeat(50),
      }));
      await writeFile(
        path,
        transcript({ cwd: "/work/app" }, ...filler, {
          type: "ai-title",
          aiTitle: "Late title",
        })
      );
      expect(await readTranscriptMeta(path)).toStrictEqual({
        customTitle: undefined,
        generatedTitle: "Late title",
        cwd: "/work/app",
      });
    });

    it("refuses to follow a symlink", async () => {
      const outside = join(configDir, "outside.jsonl");
      await writeFile(
        outside,
        transcript({ type: "ai-title", aiTitle: "Secret" })
      );
      const link = join(projects, "link.jsonl");
      await symlink(outside, link);
      await expect(readTranscriptMeta(link)).rejects.toThrow();
    });
  });

  describe("createTranscriptReader", () => {
    it("finds a transcript at the documented path by stat only", async () => {
      const dir = join(projects, encodeProjectDir("/work/app"));
      await mkdir(dir);
      await writeFile(join(dir, `${ID_A}.jsonl`), "");
      const reader = createTranscriptReader({ configDir });
      const found = await reader.find(ID_A, "/work/app");
      expect(found?.path).toBe(join(projects, "-work-app", `${ID_A}.jsonl`));
    });

    it("falls back to the index when the project dir name differs", async () => {
      const dir = join(projects, "-very-long-path-abc123");
      await mkdir(dir);
      await writeFile(join(dir, `${ID_B}.jsonl`), "");
      const reader = createTranscriptReader({ configDir });
      expect((await reader.find(ID_B, "/some/other/path"))?.path).toBe(
        join(dir, `${ID_B}.jsonl`)
      );
      expect(await reader.find(ID_C, "/work/app")).toBeUndefined();
    });

    it("skips symlinked project dirs and transcript files", async () => {
      const real = join(configDir, "elsewhere");
      await mkdir(real);
      await writeFile(join(real, `${ID_A}.jsonl`), "");
      await symlink(real, join(projects, "-linked-dir"));
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      await symlink(join(real, `${ID_A}.jsonl`), join(dir, `${ID_B}.jsonl`));
      const reader = createTranscriptReader({ configDir });
      expect(await reader.find(ID_A, "/linked/dir")).toBeUndefined();
      expect(await reader.find(ID_B, "/work/app")).toBeUndefined();
      expect(await reader.listRecent(0, 10)).toStrictEqual([]);
    });

    it("lists recent transcripts newest first within the window", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const old = join(dir, `${ID_A}.jsonl`);
      const recent = join(dir, `${ID_B}.jsonl`);
      const newest = join(dir, `${ID_C}.jsonl`);
      await Promise.all(
        [old, recent, newest].map((path) => writeFile(path, ""))
      );
      await utimes(old, 1000, 1000);
      await utimes(recent, 5000, 5000);
      await utimes(newest, 6000, 6000);
      await writeFile(join(dir, "not-a-session.jsonl"), "");
      const reader = createTranscriptReader({ configDir });
      const listed = await reader.listRecent(4_000_000, 10);
      expect(listed.map((file) => file.sessionId)).toStrictEqual([ID_C, ID_B]);
      expect(await reader.listRecent(0, 1)).toHaveLength(1);
    });

    it("spends the read budget only on uncached files", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      await writeFile(
        join(dir, `${ID_A}.jsonl`),
        transcript({ type: "ai-title", aiTitle: "A" })
      );
      await writeFile(
        join(dir, `${ID_B}.jsonl`),
        transcript({ type: "ai-title", aiTitle: "B" })
      );
      const reader = createTranscriptReader({ configDir });
      const [first, second] = await reader.listRecent(0, 10);
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      const budget = { reads: 1 };
      const firstMeta = await reader.meta(first ?? never(), budget);
      expect(firstMeta.generatedTitle).toMatch(/^[AB]$/);
      expect(budget.reads).toBe(0);
      // Cached: no budget needed. Uncached with no budget left: nothing read.
      expect(await reader.meta(first ?? never(), budget)).toStrictEqual(
        firstMeta
      );
      expect(await reader.meta(second ?? never(), budget)).toStrictEqual({});
    });

    it("returns nothing when the projects dir is missing", async () => {
      const reader = createTranscriptReader({
        configDir: join(configDir, "nope"),
      });
      expect(await reader.find(ID_A, "/work/app")).toBeUndefined();
      expect(await reader.listRecent(0, 10)).toStrictEqual([]);
    });
  });
});
