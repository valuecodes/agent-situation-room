import { writeFileSync } from "node:fs";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  hasApprovalHook,
  hookCommand,
  readSettingsFile,
  updateSettingsFile,
  withApprovalHook,
  withoutApprovalHook,
} from "~/adapters/claude-code/hook-settings";

const SCRIPT =
  "/home/me/.vscode-server/data/User/globalStorage/valuecodes.agent-situation-room/permission-hook.cjs";
const COMMAND = `node "${SCRIPT}"`;

const add = (settings: unknown) => withApprovalHook(settings, COMMAND);

const userHook = {
  matcher: "Bash",
  hooks: [{ type: "command", command: "node ~/.claude/hooks/mine.ts" }],
};

describe("hookCommand", () => {
  it("quotes the script path", () => {
    expect(hookCommand(SCRIPT)).toBe(COMMAND);
  });

  it("refuses a path a shell would expand, or not ours", () => {
    expect(
      hookCommand('/x/agent-situation-room/"$(id)"/h.cjs')
    ).toBeUndefined();
    expect(hookCommand("/x/agent-situation-room/`id`.cjs")).toBeUndefined();
    expect(hookCommand("/x/other/permission-hook.cjs")).toBeUndefined();
  });
});

describe("settings edits", () => {
  it("adds one entry for every tool and keeps everything else", () => {
    const settings = {
      model: "opus",
      hooks: { PreToolUse: [userHook], PermissionRequest: [userHook] },
    };
    const edit = withApprovalHook(settings, COMMAND);
    expect(edit).toEqual({
      ok: true,
      changed: true,
      settings: {
        model: "opus",
        hooks: {
          PreToolUse: [userHook],
          PermissionRequest: [
            userHook,
            { hooks: [{ type: "command", command: COMMAND, timeout: 300 }] },
          ],
        },
      },
    });
    // The input is left as it was.
    expect(settings.hooks.PermissionRequest).toEqual([userHook]);
  });

  it("creates the hooks key when there is none", () => {
    const edit = withApprovalHook({}, COMMAND);
    expect(edit.ok && hasApprovalHook(edit.settings)).toBe(true);
  });

  it("replaces an earlier entry of ours instead of adding a second", () => {
    const first = withApprovalHook({}, COMMAND);
    if (!first.ok) {
      throw new Error("expected an edit");
    }
    const again = withApprovalHook(first.settings, COMMAND);
    expect(again).toEqual({
      ok: true,
      changed: false,
      settings: first.settings,
    });
  });

  it("refuses settings it does not understand", () => {
    expect(withApprovalHook([], COMMAND).ok).toBe(false);
    expect(withApprovalHook({ hooks: [] }, COMMAND).ok).toBe(false);
    expect(
      withApprovalHook({ hooks: { PermissionRequest: {} } }, COMMAND).ok
    ).toBe(false);
  });

  it("removes only our entry, and the keys it leaves empty", () => {
    const added = withApprovalHook({ model: "opus" }, COMMAND);
    if (!added.ok) {
      throw new Error("expected an edit");
    }
    expect(withoutApprovalHook(added.settings)).toEqual({
      ok: true,
      changed: true,
      settings: { model: "opus" },
    });

    const shared = withApprovalHook(
      { hooks: { PreToolUse: [userHook], PermissionRequest: [userHook] } },
      COMMAND
    );
    if (!shared.ok) {
      throw new Error("expected an edit");
    }
    expect(withoutApprovalHook(shared.settings)).toEqual({
      ok: true,
      changed: true,
      settings: {
        hooks: { PreToolUse: [userHook], PermissionRequest: [userHook] },
      },
    });
  });

  it("removes our handler from a group the user added to", () => {
    const mixed = {
      hooks: {
        PermissionRequest: [
          { hooks: [userHook.hooks[0], { type: "command", command: COMMAND }] },
        ],
      },
    };
    expect(withoutApprovalHook(mixed)).toEqual({
      ok: true,
      changed: true,
      settings: {
        hooks: { PermissionRequest: [{ hooks: [userHook.hooks[0]] }] },
      },
    });
  });

  it("changes nothing when our entry is not there", () => {
    const settings = { hooks: { PermissionRequest: [userHook] } };
    expect(withoutApprovalHook(settings)).toEqual({
      ok: true,
      changed: false,
      settings,
    });
  });
});

describe("settings file", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "asr-settings-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reads a missing file as empty and refuses invalid JSON", async () => {
    expect(await readSettingsFile(join(root, "none.json"))).toEqual({
      ok: true,
      settings: {},
      text: undefined,
    });
    const broken = join(root, "broken.json");
    await writeFile(broken, "{ nope");
    expect((await readSettingsFile(broken)).ok).toBe(false);
  });

  it("edits in place and keeps the file's permissions", async () => {
    const path = join(root, "settings.json");
    await writeFile(path, '{"model":"opus"}', { mode: 0o640 });
    expect(
      await updateSettingsFile(path, (settings) =>
        withApprovalHook(settings, COMMAND)
      )
    ).toEqual({ ok: true, changed: true });
    const written = JSON.parse(await readFile(path, "utf8")) as unknown;
    expect(hasApprovalHook(written)).toBe(true);
    expect(written).toMatchObject({ model: "opus" });
    expect((await stat(path)).mode & 0o777).toBe(0o640);
    expect(await readdir(root)).toEqual(["settings.json"]);
  });

  it("creates a missing file, and leaves an unchanged one alone", async () => {
    const path = join(root, "settings.json");
    expect(await updateSettingsFile(path, add)).toEqual({
      ok: true,
      changed: true,
    });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await updateSettingsFile(path, add)).toEqual({
      ok: true,
      changed: false,
    });
  });

  it("lets two edits run at once without a shared temporary file", async () => {
    const path = join(root, "settings.json");
    await writeFile(path, '{"model":"opus"}');
    const results = await Promise.all([
      updateSettingsFile(path, add),
      updateSettingsFile(path, add),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    const written = JSON.parse(await readFile(path, "utf8")) as unknown;
    expect(written).toMatchObject({ model: "opus" });
    expect(hasApprovalHook(written)).toBe(true);
    expect(await readdir(root)).toEqual(["settings.json"]);
  });

  it("keeps a change made while it was editing", async () => {
    const path = join(root, "settings.json");
    await writeFile(path, "{}");
    let calls = 0;
    const result = await updateSettingsFile(path, (settings) => {
      calls += 1;
      if (calls === 1) {
        // Something else writes the file between our read and our write.
        writeFileSync(path, '{"theme":"dark"}');
      }
      return withApprovalHook(settings, COMMAND);
    });
    expect(result).toEqual({ ok: true, changed: true });
    expect(calls).toBe(2);
    const written = JSON.parse(await readFile(path, "utf8")) as unknown;
    expect(written).toMatchObject({ theme: "dark" });
    expect(hasApprovalHook(written)).toBe(true);
  });

  it("gives up on a file that keeps changing, and refuses invalid JSON", async () => {
    const path = join(root, "settings.json");
    await writeFile(path, "{}");
    let calls = 0;
    const result = await updateSettingsFile(path, (settings) => {
      calls += 1;
      writeFileSync(path, JSON.stringify({ calls }));
      return withApprovalHook(settings, COMMAND);
    });
    expect(result.ok).toBe(false);
    expect(await readFile(path, "utf8")).toBe('{"calls":3}');
    expect(await readdir(root)).toEqual(["settings.json"]);

    await writeFile(path, "{ nope");
    expect(
      (
        await updateSettingsFile(path, (settings) =>
          withApprovalHook(settings, COMMAND)
        )
      ).ok
    ).toBe(false);
    expect(await readFile(path, "utf8")).toBe("{ nope");
  });
});
