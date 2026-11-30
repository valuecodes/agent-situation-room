import {
  appendFile,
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

/** About 1 KB per record. */
const filler = (count: number) =>
  Array.from({ length: count }, () => ({
    type: "assistant",
    text: "x".repeat(1000),
  }));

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

  describe("readTranscriptMeta", () => {
    it("finds a title in the middle of a large file", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const path = join(dir, `${ID_A}.jsonl`);
      // About 3 MB: beyond a whole-file read (1 MB) and the old 16 KB tail,
      // with the title ~600 KB before the end and the prompt in the head.
      await writeFile(
        path,
        transcript(
          { cwd: "/work/app" },
          { type: "user", message: { content: "Speed up titles" } },
          ...filler(2400),
          { type: "ai-title", aiTitle: "Middle title" },
          ...filler(600)
        )
      );
      expect(await readTranscriptMeta(path)).toStrictEqual({
        customTitle: undefined,
        generatedTitle: "Middle title",
        firstPrompt: "Speed up titles",
        cwd: "/work/app",
      });
    });

    it("keeps a custom title behind a later generated one", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const path = join(dir, `${ID_A}.jsonl`);
      await writeFile(
        path,
        transcript(
          ...filler(1500),
          { type: "custom-title", customTitle: "Mine" },
          ...filler(500),
          { type: "ai-title", aiTitle: "Generated" },
          ...filler(100)
        )
      );
      const meta = await readTranscriptMeta(path);
      expect(meta.customTitle).toBe("Mine");
      expect(meta.generatedTitle).toBe("Generated");
    });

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
        firstPrompt: undefined,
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

    it("spends the budget only on first looks", async () => {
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
      const budget = { looks: 1 };
      const firstMeta = await reader.meta(first ?? never(), budget);
      expect(firstMeta.generatedTitle).toMatch(/^[AB]$/);
      expect(budget.looks).toBe(0);
      // Cached: no budget needed. Unseen with no budget left: nothing read.
      expect(await reader.meta(first ?? never(), budget)).toStrictEqual(
        firstMeta
      );
      expect(await reader.meta(second ?? never(), budget)).toStrictEqual({});
    });

    it("reads only appended lines, without budget", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const path = join(dir, `${ID_A}.jsonl`);
      await writeFile(
        path,
        transcript(
          { type: "user", cwd: "/w", message: { content: "Hello there" } },
          { type: "ai-title", aiTitle: "First" }
        )
      );
      const reader = createTranscriptReader({ configDir });
      const file = async () =>
        (await reader.find(ID_A, "/work/app")) ?? never();
      expect(
        (await reader.meta(await file(), { looks: 1 })).generatedTitle
      ).toBe("First");
      // A partial line is left for later; complete lines are read now.
      await appendFile(
        path,
        `${JSON.stringify({ type: "ai-title", aiTitle: "Second" })}\n{"type":"ai-ti`
      );
      await utimes(path, 2000, 2000);
      const budget = { looks: 0 };
      expect(await reader.meta(await file(), budget)).toStrictEqual({
        customTitle: undefined,
        generatedTitle: "Second",
        firstPrompt: "Hello there",
        cwd: "/w",
      });
      await appendFile(path, 'tle","aiTitle":"Third"}\n');
      await utimes(path, 3000, 3000);
      expect((await reader.meta(await file(), budget)).generatedTitle).toBe(
        "Third"
      );
      expect(budget.looks).toBe(0);
    });

    it("starts over when the transcript is truncated", async () => {
      const dir = join(projects, "-work-app");
      await mkdir(dir);
      const path = join(dir, `${ID_A}.jsonl`);
      await writeFile(
        path,
        transcript(
          { type: "ai-title", aiTitle: "Old title with a long name" },
          { type: "summary", summary: "padding".repeat(20) }
        )
      );
      const reader = createTranscriptReader({ configDir });
      const file = async () =>
        (await reader.find(ID_A, "/work/app")) ?? never();
      await reader.meta(await file(), { looks: 1 });
      await writeFile(path, transcript({ type: "ai-title", aiTitle: "New" }));
      await utimes(path, 2000, 2000);
      // Shrunk: needs a first look, so no budget means the old meta.
      expect(
        (await reader.meta(await file(), { looks: 0 })).generatedTitle
      ).toBe("Old title with a long name");
      expect(
        (await reader.meta(await file(), { looks: 1 })).generatedTitle
      ).toBe("New");
    });

    it("sees a new hashed-dir transcript after invalidate", async () => {
      let now = 0;
      const reader = createTranscriptReader({ configDir, now: () => now });
      expect(await reader.listRecent(0, 10)).toStrictEqual([]);
      const dir = join(projects, "-hashed-abc123");
      await mkdir(dir);
      await writeFile(join(dir, `${ID_C}.jsonl`), "");
      now = 1000; // within the rescan window: still cached
      expect(await reader.find(ID_C, "/elsewhere")).toBeUndefined();
      expect(await reader.listRecent(0, 10)).toStrictEqual([]);
      reader.invalidate();
      expect((await reader.find(ID_C, "/elsewhere"))?.sessionId).toBe(ID_C);
      expect(await reader.listRecent(0, 10)).toHaveLength(1);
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
