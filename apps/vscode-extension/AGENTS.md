# AGENTS.md - apps/vscode-extension

This directory inherits `/AGENTS.md`. This file lists only additions and overrides specific to the VS Code extension.

---

## What This Workspace Is

- **Agent Situation Room**: a VS Code extension (sidebar webview) that lists
  coding agent conversations with their status and opens the native chat.
- Claude Code is the only provider. Providers implement `AgentAdapter` in
  `src/core/types.ts`; keep that interface minimal.
- User-facing docs, settings and limitations live in `README.md`.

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
  (plain Node, tested) and `claude-code-adapter.ts` (the only `vscode` part).
- `src/view/`: the webview view provider and the message protocol.
- `src/webview/`: the browser-side script, with its own `tsconfig.json` (DOM,
  no Node). It may import only plain-TS modules from the host side.

### Build

- esbuild bundles `dist/extension.cjs` (CommonJS, `vscode` external) and
  `dist/webview.js` (IIFE). `tsc` only typechecks.
- The package is `"type": "module"`, so the host bundle must keep the `.cjs`
  extension.

---

## Footguns / Gotchas

1. **Compliance boundaries** - no Anthropic API, Agent SDK, credentials,
   hooks or settings changes, and nothing that answers a permission or
   question. Only documented Claude Code interfaces: `claude agents --json`,
   the `vscode://anthropic.claude-code/open` URI and transcript paths. Content
   is read only for titles and history (`history.enabled`, on by default),
   capped, and `stat` only when that is off.
2. **`claudePath` and `history.enabled` are machine-scoped** and read through
   `userValue()` in `src/settings.ts` (global values only). Never read them
   with `get()`: that would honour workspace settings from a cloned repository.
3. **Webview messages carry keys only.** The host resolves every key against
   its own session list; never accept a path or session ID from the webview.
4. **`@types/vscode` must not be newer than `engines.vscode`**, or `vsce
   package` fails. Bump both together.
5. **No CLI output or transcript content in logs or errors.**
