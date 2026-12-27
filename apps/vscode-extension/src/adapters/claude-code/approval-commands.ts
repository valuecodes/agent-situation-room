import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";

import { createApprovalBridge } from "~/adapters/claude-code/approval-bridge";
import { readKey } from "~/adapters/claude-code/approval-client";
import {
  approvalsDir,
  KEY_BYTES,
  KEY_FILE,
} from "~/adapters/claude-code/approval-protocol";
import {
  approvalHookEntry,
  HOOK_FILE,
  hookCommand,
  readSettingsFile,
  updateSettingsFile,
  withApprovalHook,
  withoutApprovalHook,
} from "~/adapters/claude-code/hook-settings";
import { checkPlanFile } from "~/adapters/claude-code/plan-file";
import {
  closePlanTabs,
  openPlanPreview,
  revealClaudePlanTab,
} from "~/adapters/claude-code/plan-tabs";
import type { AgentAdapter, AgentSession } from "~/core/types";

// Dashboard approvals, off until the user turns them on (offered once when
// the dashboard first shows, or with the Turn On command). Turning them on
// creates a signing key and copies the hook script next to it in this
// extension's storage, then adds one PermissionRequest hook for the script to
// Claude Code's user settings. The script copy is also the switch every
// window follows: while it exists, each window listens for prompts; turning
// approvals off removes the hook, the copy and the key.

type ApprovalOptions = {
  configDir: string;
  extensionUri: vscode.Uri;
  storageUri: vscode.Uri;
  state: vscode.Memento;
  log: (message: string) => void;
};

const TURN_ON = "Turn On";
const NOT_NOW = "Not Now";
const NEVER = "Don't Ask Again";
/** Set when the user declined the offer or turned approvals off. */
const DECLINED_KEY = "approvals.declined";

const exists = async (uri: vscode.Uri) => {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

const createApprovals = (options: ApprovalOptions) => {
  const bundled = vscode.Uri.joinPath(options.extensionUri, "dist", HOOK_FILE);
  const installed = vscode.Uri.joinPath(options.storageUri, HOOK_FILE);
  // The hook reads the key from its own folder, so both live in storage.
  const keyPath = join(options.storageUri.fsPath, KEY_FILE);
  const settingsPath = join(options.configDir, "settings.json");
  const listeners = new Set<() => void>();
  const bridge = createApprovalBridge({
    dir: approvalsDir(),
    log: options.log,
    readKey: () => readKey(keyPath),
    onChange: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  });

  let wanted = false;
  // Starts and stops run one at a time, in order: a stop never overtakes a
  // start still in progress.
  let queue: Promise<void> = Promise.resolve();
  /** Listens while the installed copy exists and this window wants prompts. */
  const follow = () => {
    queue = queue
      .then(async () => {
        await (wanted && (await exists(installed))
          ? bridge.start()
          : bridge.stop());
      })
      .catch(() => undefined);
    return queue;
  };

  /** Copies the bundled script over the installed one when they differ. */
  const installScript = async () => {
    const next = await vscode.workspace.fs.readFile(bundled);
    const current = await vscode.workspace.fs
      .readFile(installed)
      .then(undefined, () => undefined);
    if (current !== undefined && sameBytes(current, next)) {
      return;
    }
    await vscode.workspace.fs.createDirectory(options.storageUri);
    const temporary = vscode.Uri.joinPath(
      options.storageUri,
      `${HOOK_FILE}.tmp`
    );
    await vscode.workspace.fs.writeFile(temporary, next);
    await vscode.workspace.fs.rename(temporary, installed, { overwrite: true });
  };

  /** Keeps a usable key, or makes a new one readable only by this user. */
  const ensureKey = async () => {
    if ((await readKey(keyPath)) !== undefined) {
      return;
    }
    await mkdir(options.storageUri.fsPath, { recursive: true });
    await rm(keyPath, { force: true });
    await writeFile(keyPath, randomBytes(KEY_BYTES), {
      mode: 0o600,
      flag: "wx",
    });
  };

  // After an extension update, the hook runs the new script.
  queue = (async () => {
    if (await exists(installed)) {
      await installScript();
    }
  })().catch(() => {
    options.log("Approvals: could not update the hook script.");
  });

  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(options.storageUri, HOOK_FILE)
  );
  const onSwitch = () => {
    void follow();
  };
  const subscriptions = [
    watcher,
    watcher.onDidCreate(onSwitch),
    // Turning approvals off and on quickly can show up as one change: the
    // listener then reloads the new key.
    watcher.onDidChange(onSwitch),
    watcher.onDidDelete(onSwitch),
  ];

  const fail = (reason: string) => {
    void vscode.window.showErrorMessage(
      `Dashboard approvals: ${reason} ${settingsPath} was not changed.`
    );
  };

  const enable = async () => {
    if (process.platform === "win32") {
      void vscode.window.showWarningMessage(
        "Dashboard approvals use Unix sockets and are not available on Windows."
      );
      return;
    }
    const command = hookCommand(installed.fsPath);
    if (command === undefined) {
      fail("this extension's storage path cannot be used in a hook command.");
      return;
    }
    const read = await readSettingsFile(settingsPath);
    const edit = read.ok ? withApprovalHook(read.settings, command) : read;
    if (!edit.ok) {
      fail(edit.reason);
      return;
    }
    if (edit.changed) {
      const entry = JSON.stringify(approvalHookEntry(command), null, 2);
      const choice = await vscode.window.showWarningMessage(
        "Turn on dashboard approvals?",
        {
          modal: true,
          detail: [
            `Adds this PermissionRequest hook to ${settingsPath}:`,
            entry,
            "Every Claude Code session on this machine runs it for each permission prompt, plan approval and question and offers it to the dashboard. Claude Code still shows its own prompt, and the first answer wins.",
            "The dashboard can only allow or deny that one call, or answer a question with the options it offers. It never adds a permission rule. Approving a plan switches that chat to accept-edits mode, like the chat's own approve option.",
          ].join("\n\n"),
        },
        TURN_ON
      );
      if (choice !== TURN_ON) {
        return;
      }
    }
    try {
      // The key first: windows start listening once the script appears.
      await ensureKey();
      await installScript();
      // Edits the file as it is now: Claude Code may have written it while
      // the dialog was open.
      const updated = await updateSettingsFile(settingsPath, (settings) =>
        withApprovalHook(settings, command)
      );
      if (!updated.ok) {
        fail(updated.reason);
        return;
      }
    } catch {
      fail("the hook could not be installed.");
      return;
    }
    await follow();
    options.log("Approvals: turned on.");
    void vscode.window.showInformationMessage(
      "Dashboard approvals are on. A chat waiting on a permission prompt gets Allow and Deny in the dashboard, and one waiting on a question gets its options as buttons (new prompts only)."
    );
  };

  const disable = async () => {
    const updated = await updateSettingsFile(
      settingsPath,
      withoutApprovalHook
    ).catch(() => ({ ok: false }) as const);
    const removed = updated.ok;
    // The script first, so every window stops listening; then the key.
    await vscode.workspace.fs
      .delete(installed)
      .then(undefined, () => undefined);
    await rm(keyPath, { force: true }).catch(() => undefined);
    await follow();
    // Turned off on purpose: not offered again.
    await options.state.update(DECLINED_KEY, true);
    options.log("Approvals: turned off.");
    if (removed) {
      void vscode.window.showInformationMessage("Dashboard approvals are off.");
    } else {
      // Without its script the hook only fails, which leaves prompts as they were.
      void vscode.window.showWarningMessage(
        `Dashboard approvals are off, but the hook could not be removed from ${settingsPath}: remove the PermissionRequest entry that runs ${HOOK_FILE} by hand.`
      );
    }
  };

  let offered = false;
  /**
   * Offers to turn approvals on, at most once per window, until the user
   * turns them on, declines for good, or turns them off. Turn On goes through
   * `enable`, so the exact settings entry is still shown before it is written.
   */
  const offer = async () => {
    // Set before any wait, so calls close together show one notification.
    if (offered) {
      return;
    }
    offered = true;
    if (process.platform === "win32") {
      return;
    }
    if (options.state.get<boolean>(DECLINED_KEY) === true) {
      options.log("Approvals: not offered (declined earlier).");
      return;
    }
    if (await exists(installed)) {
      options.log("Approvals: not offered (already on).");
      return;
    }
    options.log("Approvals: offering to turn them on.");
    const choice = await vscode.window.showInformationMessage(
      "Answer Claude Code permission prompts, plan approvals and questions from this dashboard? A waiting chat then gets Allow and Deny (Approve for a plan, the options for a question) here; its own prompt stays too.",
      TURN_ON,
      NOT_NOW,
      NEVER
    );
    if (choice === TURN_ON) {
      await enable();
    } else if (choice === NEVER) {
      await options.state.update(DECLINED_KEY, true);
    }
  };

  /**
   * Shows the plan of the session's pending plan approval `id`, only while it
   * is still pending: Claude Code's own plan tab when it is open (it takes
   * comments), else a Markdown preview of the file, only from the Claude Code
   * plans folder.
   */
  const openPlan = async (session: AgentSession, id: string) => {
    const approval = bridge.pendingFor(session.sessionId);
    if (approval?.id !== id || approval.kind !== "plan") {
      return false;
    }
    if (await revealClaudePlanTab(approval, bridge.sharesPlanTitle(id))) {
      return true;
    }
    if (approval.planFile === undefined) {
      return false;
    }
    const file = await checkPlanFile(options.configDir, approval.planFile);
    if (file === undefined) {
      return false;
    }
    await openPlanPreview(id, file);
    return true;
  };

  const approvals: NonNullable<AgentAdapter["approvals"]> = {
    setListening: (listening) => {
      if (listening !== wanted) {
        wanted = listening;
        onSwitch();
      }
    },
    pending: (session) => bridge.pendingFor(session.sessionId),
    decide: (session, id, decision) => {
      const approval = bridge.pendingFor(session.sessionId);
      // Asked before deciding: the answered plan leaves the list.
      const titleShared = bridge.sharesPlanTitle(id);
      const decided = bridge.decide(session.sessionId, id, decision);
      // An approved or handed-off plan's tabs are done with; Claude Code may
      // not close its own when the answer came from here.
      if (decided && decision !== "deny" && approval?.kind === "plan") {
        void closePlanTabs(approval, titleShared);
      }
      return decided;
    },
    openPlan,
    onChange: (listener) => {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        },
      };
    },
    enable,
    disable,
    offer,
  };

  return {
    approvals,
    prune: bridge.prune,
    dispose: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      void bridge.stop();
    },
  };
};

export { createApprovals };
