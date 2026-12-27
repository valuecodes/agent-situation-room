import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApprovalBridge } from "~/adapters/claude-code/approval-bridge";
import type { ApprovalBridge } from "~/adapters/claude-code/approval-bridge";
import { askWindows, readKey } from "~/adapters/claude-code/approval-client";
import type { ApprovalRequest } from "~/adapters/claude-code/approval-protocol";

// Real Unix sockets in a short temporary folder (socket paths are limited to
// about 100 bytes, so not under a long TMPDIR).

const KEY = randomBytes(32);

const request = (id: string, sessionId = "s1"): ApprovalRequest => ({
  type: "request",
  id,
  sessionId,
  toolName: "Bash",
  toolInput: { command: "touch /tmp/x" },
});

let root: string;
let dir: string;
const bridges: ApprovalBridge[] = [];

const createBridge = (
  name: string,
  options: { onChange?: () => void; key?: Buffer } = {}
) => {
  const bridge = createApprovalBridge({
    dir,
    log: () => undefined,
    onChange: options.onChange ?? (() => undefined),
    readKey: () => Promise.resolve("key" in options ? options.key : KEY),
    socketName: `${name}.sock`,
  });
  bridges.push(bridge);
  return bridge;
};

const startBridge = async (
  name: string,
  options: { onChange?: () => void; key?: Buffer } = {}
) => {
  const bridge = createBridge(name, options);
  expect(await bridge.start()).toBe(true);
  return bridge;
};

const ask = (id: string, timeoutMs = 5000) =>
  askWindows(dir, request(id), timeoutMs, KEY);

/** A plan approval prompt whose plan starts with `# heading`. */
const askPlan = (id: string, sessionId: string, heading: string) =>
  askWindows(
    dir,
    {
      type: "request",
      id,
      sessionId,
      toolName: "ExitPlanMode",
      toolInput: { plan: `# ${heading}\nbody` },
    },
    5000,
    KEY
  );

const askQuestion = (id: string) =>
  askWindows(
    dir,
    {
      type: "request",
      id,
      sessionId: "s1",
      toolName: "AskUserQuestion",
      toolInput: {
        questions: [
          { question: "Which?", options: [{ label: "A" }, { label: "B" }] },
        ],
      },
    },
    5000,
    KEY
  );

const until = async (check: () => boolean) => {
  await vi.waitFor(() => {
    expect(check()).toBe(true);
  });
};

describe.skipIf(process.platform === "win32")("approval bridge", () => {
  beforeEach(async () => {
    root = await mkdtemp("/tmp/asr-");
    dir = join(root, "approvals");
  });

  afterEach(async () => {
    await Promise.all(bridges.splice(0).map((bridge) => bridge.stop()));
    await rm(root, { recursive: true, force: true });
  });

  it("creates a private folder and socket", async () => {
    await startBridge("w1");
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, "w1.sock"))).mode & 0o777).toBe(0o600);
  });

  it("signs with a replaced key once started again", async () => {
    let current = randomBytes(32);
    const bridge = createApprovalBridge({
      dir,
      log: () => undefined,
      onChange: () => undefined,
      readKey: () => Promise.resolve(current),
      socketName: "w1.sock",
    });
    bridges.push(bridge);
    expect(await bridge.start()).toBe(true);
    current = KEY;
    expect(await bridge.start()).toBe(true);
    const answer = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    bridge.decide("s1", "r1", "allow");
    expect(await answer).toBe("allow");
  });

  it("does not listen without a key", async () => {
    const bridge = createBridge("w1", { key: undefined });
    expect(await bridge.start()).toBe(false);
    expect(existsSync(join(dir, "w1.sock"))).toBe(false);
  });

  it("lists a prompt and sends the window's answer to the hook", async () => {
    const bridge = await startBridge("w1");
    const answer = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    expect(bridge.pendingFor("s1")).toMatchObject({
      id: "r1",
      toolName: "Bash",
      line: "Bash: touch /tmp/x",
      complete: true,
    });
    expect(bridge.pendingFor("other")).toBeUndefined();
    expect(bridge.decide("s1", "r1", "allow")).toBe(true);
    expect(await answer).toBe("allow");
    expect(bridge.pendingFor("s1")).toBeUndefined();
  });

  it("tells when another waiting plan has the same tab title", async () => {
    const bridge = await startBridge("w1");
    const answers = [
      askPlan("p1", "s1", "Add login"),
      askPlan("p2", "s2", "Add login"),
      askPlan("p3", "s3", "Other"),
    ];
    await until(() =>
      ["s1", "s2", "s3"].every((id) => bridge.pendingFor(id) !== undefined)
    );
    expect(bridge.sharesPlanTitle("p1")).toBe(true);
    expect(bridge.sharesPlanTitle("p3")).toBe(false);
    expect(bridge.sharesPlanTitle("missing")).toBe(false);
    bridge.decide("s2", "p2", "allow");
    expect(bridge.sharesPlanTitle("p1")).toBe(false);
    bridge.decide("s1", "p1", "allow");
    bridge.decide("s3", "p3", "allow");
    expect(await Promise.all(answers)).toEqual(["allow", "allow", "allow"]);
  });

  it("ignores an answer signed with another key", async () => {
    const impostor = await startBridge("w1", { key: randomBytes(32) });
    const answer = ask("r1", 1000);
    await until(() => impostor.pendingFor("s1") !== undefined);
    expect(impostor.decide("s1", "r1", "allow")).toBe(true);
    expect(await answer).toBeUndefined();
  });

  it("answers only the session's own prompt, once", async () => {
    const bridge = await startBridge("w1");
    const answer = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    expect(bridge.decide("s2", "r1", "allow")).toBe(false);
    expect(bridge.decide("s1", "r1", "deny")).toBe(true);
    expect(bridge.decide("s1", "r1", "allow")).toBe(false);
    expect(await answer).toBe("deny");
  });

  it("gives no answer without windows, or in a folder others can use", async () => {
    expect(await ask("r1", 1000)).toBeUndefined();
    await startBridge("w1");
    await chmod(dir, 0o755);
    expect(await ask("r2", 1000)).toBeUndefined();
  });

  it("gives no answer when the window stops or the wait ends", async () => {
    const bridge = await startBridge("w1");
    const stopped = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    await bridge.stop();
    expect(await stopped).toBeUndefined();

    const other = await startBridge("w2");
    expect(await ask("r2", 200)).toBeUndefined();
    await until(() => other.pendingFor("s1") === undefined);
  });

  it("takes the first window's answer; the others let go", async () => {
    const first = await startBridge("w1");
    const second = await startBridge("w2");
    const answer = ask("r1");
    await until(
      () =>
        first.pendingFor("s1") !== undefined &&
        second.pendingFor("s1") !== undefined
    );
    second.decide("s1", "r1", "allow");
    expect(await answer).toBe("allow");
    await until(() => first.pendingFor("s1") === undefined);
  });

  it("skips sockets left by crashed windows, and other files", async () => {
    const bridge = await startBridge("w1");
    // A process killed while listening leaves its socket file behind.
    const crashed = spawn(process.execPath, [
      "-e",
      `require("node:net").createServer().listen(${JSON.stringify(join(dir, "crashed.sock"))})`,
    ]);
    await until(() => existsSync(join(dir, "crashed.sock")));
    crashed.kill("SIGKILL");
    await new Promise((resolve) => crashed.once("exit", resolve));
    await writeFile(join(dir, "plain.sock"), "not a socket");

    const answer = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    bridge.decide("s1", "r1", "allow");
    expect(await answer).toBe("allow");

    // A window starting up removes the crashed one's socket.
    await startBridge("w2");
    await until(() => !existsSync(join(dir, "crashed.sock")));
  });

  it("shows a session's latest prompt", async () => {
    const bridge = await startBridge("w1");
    void ask("old");
    await until(() => bridge.pendingFor("s1") !== undefined);
    await new Promise((resolve) => setTimeout(resolve, 5));
    void ask("new");
    await until(() => bridge.pendingFor("s1")?.id === "new");
    expect(bridge.pendingFor("s1")?.id).toBe("new");
  });

  it("answers a question, skipping a reply that does not suit it", async () => {
    const first = await startBridge("w1");
    const second = await startBridge("w2");
    const answer = askQuestion("q1");
    await until(
      () =>
        first.pendingFor("s1") !== undefined &&
        second.pendingFor("s1") !== undefined
    );
    first.decide("s1", "q1", "allow");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second.pendingFor("s1")?.kind).toBe("question");
    second.decide("s1", "q1", { choices: [[1]] });
    expect(await answer).toEqual({ choices: [[1]] });
  });

  it("keeps a question only while its session waits on one", async () => {
    const bridge = await startBridge("w1");
    const answer = askQuestion("q1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    const later = (bridge.pendingFor("s1")?.receivedAt ?? 0) + 10_000;
    bridge.prune(() => "question", later);
    expect(bridge.pendingFor("s1")).toBeDefined();
    bridge.prune(() => "permission", later);
    expect(bridge.pendingFor("s1")).toBeUndefined();
    expect(await answer).toBeUndefined();
  });

  it("lets go of prompts whose session moved on", async () => {
    let changes = 0;
    const bridge = await startBridge("w1", {
      onChange: () => {
        changes += 1;
      },
    });
    const answer = ask("r1");
    await until(() => bridge.pendingFor("s1") !== undefined);
    const received = bridge.pendingFor("s1")?.receivedAt ?? 0;

    // Too new to judge, still waiting, or unknown: kept.
    bridge.prune(() => "in-progress", received);
    bridge.prune(() => "permission", received + 10_000);
    bridge.prune(() => undefined, received + 10_000);
    expect(bridge.pendingFor("s1")).toBeDefined();

    const before = changes;
    bridge.prune(() => "in-progress", received + 10_000);
    expect(bridge.pendingFor("s1")).toBeUndefined();
    expect(changes).toBe(before + 1);
    expect(await answer).toBeUndefined();
  });
});

describe.skipIf(process.platform === "win32")("readKey", () => {
  beforeEach(async () => {
    root = await mkdtemp("/tmp/asr-");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reads a private key file of the right size", async () => {
    const path = join(root, "approval.key");
    await writeFile(path, KEY, { mode: 0o600 });
    expect(await readKey(path)).toEqual(KEY);
  });

  it("refuses a missing, shared, short or linked key", async () => {
    expect(await readKey(join(root, "none.key"))).toBeUndefined();

    const shared = join(root, "shared.key");
    await writeFile(shared, KEY, { mode: 0o644 });
    expect(await readKey(shared)).toBeUndefined();

    const short = join(root, "short.key");
    await writeFile(short, KEY.subarray(0, 16), { mode: 0o600 });
    expect(await readKey(short)).toBeUndefined();

    const target = join(root, "target.key");
    await writeFile(target, KEY, { mode: 0o600 });
    const linked = join(root, "linked.key");
    await symlink(target, linked);
    expect(await readKey(linked)).toBeUndefined();
  });
});
