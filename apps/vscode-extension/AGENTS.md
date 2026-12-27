# AGENTS.md - apps/vscode-extension

This directory inherits `/AGENTS.md`. This file lists only additions and overrides specific to the VS Code extension.

---

## What This Workspace Is

- **Agent Situation Room**: a VS Code extension (sidebar webview) that lists
  coding agent conversations with their status and opens the native chat.
- Claude Code is the only provider. Providers implement `AgentAdapter` in
  `src/core/types.ts`; keep that interface minimal.
- User-facing docs, settings and limitations live in `README.md`, which is also
  the Marketplace page. Development, manual checks and releasing are in
  `CONTRIBUTING.md`.

---

## Workspace Commands

| Task      | Command                                        |
| --------- | ---------------------------------------------- |
| Build     | `pnpm --filter agent-situation-room build`     |
| Watch     | `pnpm --filter agent-situation-room dev`       |
| Typecheck | `pnpm --filter agent-situation-room typecheck` |
| Test      | `pnpm --filter agent-situation-room test`      |
| Package   | `pnpm --filter agent-situation-room package`   |
| Install   | `pnpm install-extension` (from the root)       |
| Clean     | `pnpm --filter agent-situation-room clean`     |

Debug with the root **Run Agent Situation Room** launch configuration (F5).
`pnpm install-extension` packages this tree's code and installs it with
`code --install-extension --force`, replacing the installed copy; the
`/install-extension` Claude Code command wraps it for the current worktree.

---

## Local Conventions (Deltas from Root)

### Layout

- `src/extension.ts`: `activate` / `deactivate` (named exports).
- `src/core/`: provider-agnostic store, flags and polling. No `vscode` import,
  so it is unit tested directly.
- `src/adapters/claude-code/`: CLI parsing, status mapping, transcript lookup
  and the approvals hook, socket bridge and settings edit (plain Node,
  tested), plus `claude-code-adapter.ts`, `approval-commands.ts` and
  `plan-tabs.ts` (the only `vscode` parts). `permission-hook.ts` is its own bundle: no `vscode` import.
- `src/view/`: the webview view provider and the message protocol.
- `src/webview/`: the browser-side script, with its own `tsconfig.json` (DOM,
  no Node). It may import only plain-TS modules from the host side.

### Build

- esbuild bundles `dist/extension.cjs` (CommonJS, `vscode` external),
  `dist/webview.js` (IIFE) and `dist/permission-hook.cjs` (CommonJS, run by
  Claude Code with `node`). `tsc` only typechecks.
- The package is `"type": "module"`, so the host bundle must keep the `.cjs`
  extension.

---

## Footguns / Gotchas

1. **Compliance boundaries** - no Anthropic API, Agent SDK or credentials.
   Only documented Claude Code
   interfaces: `claude agents --json`, the `vscode://anthropic.claude-code/open`
   URI, transcript paths and, for dashboard approvals only, a
   `PermissionRequest` hook. That hook and its one entry in Claude Code's user
   settings are added and removed only by the user's own Turn On/Turn Off
   commands, after showing the entry. It answers one prompt with `allow` or
   `deny` after the user clicks; never `updatedInput` or
   `updatedPermissions`, and any failure means no decision. The two exceptions
   are prompts Claude Code cannot allow without them. Approving a plan
   (`ExitPlanMode`): the hook echoes its own stdin `tool_input` unchanged and
   sets `acceptEdits` for the session only. The dashboard denies a plan only
   to hand it off, once its background `/ship-feature` job has started: a
   fixed message plus `interrupt`, so the chat stops instead of implementing
   it too. Answering a question (`AskUserQuestion`), only with options Claude
   offered: the hook echoes its own `tool_input` plus `answers`, built from the
   option indexes the user picked. A window sends only the decision or those
   indexes, never text; free-text answers stay in the chat. Content
   is read only for titles and history (`history.enabled`, on by default),
   capped, and `stat` only when that is off.
2. **`claudePath` and `history.enabled` are machine-scoped** and read through
   `userValue()` in `src/settings.ts` (global values only). Never read them
   with `get()`: that would honour workspace settings from a cloned repository.
3. **Webview messages carry keys only.** The host resolves every key against
   its own session list; never accept a path or session ID from the webview.
   The one exception is the text typed into a row's message box
   (`sendMessage`): checked by `checkMessage` in `parseWebviewMessage` and
   again before sending, passed to the CLI as one argument after `--`, and
   never stored or logged.
4. **`@types/vscode` must not be newer than `engines.vscode`**, or `vsce
   package` fails. Bump both together.
5. **No CLI output or transcript content in logs or errors.**
