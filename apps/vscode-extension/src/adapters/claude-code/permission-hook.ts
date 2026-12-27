import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { askWindows, readKey } from "~/adapters/claude-code/approval-client";
import {
  approvalsDir,
  KEY_FILE,
  requestFromHookInput,
} from "~/adapters/claude-code/approval-protocol";
import { hookOutput } from "~/adapters/claude-code/hook-decision";
import { HOOK_WAIT_MS } from "~/adapters/claude-code/hook-settings";

// The PermissionRequest hook Claude Code runs for each permission prompt, once
// dashboard approvals are turned on (bundled as dist/permission-hook.cjs).
// Claude Code shows its own prompt at the same time and the first answer wins,
// so this waits for a dashboard answer without holding anything up. It prints
// a decision only when a window sent one; otherwise it prints nothing and
// exits 0, which leaves the prompt to Claude Code.

const MAX_STDIN_BYTES = 1024 * 1024;

const readStdin = async (): Promise<string | undefined> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_STDIN_BYTES) {
      return undefined;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const main = async () => {
  if (process.platform === "win32") {
    return;
  }
  const raw = await readStdin();
  if (raw === undefined) {
    return;
  }
  const request = requestFromHookInput(JSON.parse(raw), randomUUID());
  if (request === undefined) {
    return;
  }
  // Turning approvals on puts the key next to this script; without it no
  // window's answer can be trusted.
  const key = await readKey(join(__dirname, KEY_FILE));
  if (key === undefined) {
    return;
  }
  const decision = await askWindows(approvalsDir(), request, HOOK_WAIT_MS, key);
  // A plan approval or an answered question echoes this hook's own copy of
  // the input, never a window's: the window sent only the decision.
  const output =
    decision === undefined
      ? undefined
      : hookOutput(decision, request.toolName, request.toolInput);
  if (output !== undefined) {
    process.stdout.write(JSON.stringify(output));
  }
};

// Never fails the prompt: any error is the same as no answer.
main().catch(() => undefined);
