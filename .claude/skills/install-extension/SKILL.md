---
name: install-extension
description: Build, package and install this worktree's Agent Situation Room extension into VS Code, then verify the installed build
disable-model-invocation: true
allowed-tools: Bash(git rev-parse:*), Bash(git status:*), Bash(pnpm -C * install --frozen-lockfile), Bash(pnpm -C * install-extension), Bash(code --list-extensions:*), Bash(ls:*), Bash(cmp:*)
---

Install the Agent Situation Room extension from the **current worktree** (the main
checkout or any `.worktrees/*` tree) into VS Code, replacing the installed copy.

Run each step as its own Bash call. Use the absolute root from step 1 as a literal
path in every later command. Do not `cd`, and do not use `$(…)` or shell variables.

1. **Identify the tree.** `git rev-parse --show-toplevel` gives `<root>`. Then run
   `git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD` and
   `git status --short` (git finds the worktree from the current directory, so no
   `-C` is needed). Print
   `Installing <branch> @ <sha> from <root>`, and add `(with uncommitted changes)`
   if the status output is not empty. Uncommitted changes are included in the build.
2. **Dependencies.** `pnpm -C <root> install --frozen-lockfile`. This is quick when
   dependencies are already current. If the lockfile is out of date, stop and show
   the error. Do not fall back to an install that changes the lockfile.
3. **Build, package and install.** `pnpm -C <root> install-extension`. If it fails,
   show the last lines of output and stop. When `code` is not found, tell the user
   to run Claude Code from a VS Code integrated terminal: in a WSL or Remote SSH
   window, use that window's terminal so the extension installs on the remote host.
4. **Verify.** Run `code --list-extensions --show-versions` and confirm it lists
   `valuecodes.agent-situation-room@<version>`, where `<version>` is the `version` in
   `<root>/apps/vscode-extension/package.json`. Every tree builds the same version,
   so also compare the build itself. Find the installed folder with
   `ls -d ~/.vscode-server/extensions/valuecodes.agent-situation-room-* ~/.vscode/extensions/valuecodes.agent-situation-room-* 2>/dev/null`,
   (it exits non-zero when one of the two locations does not exist; only the
   printed folder matters), then run `cmp <installed folder>/dist/extension.cjs <root>/apps/vscode-extension/dist/extension.cjs`.
   No output means it matches. If no folder is found, say the build could not be
   compared, but do not report the install as failed.
5. **Report.** Give the branch, SHA and verification result in one or two lines.
   Then tell the user to run **Developer: Reload Window** in each open VS Code
   window. This install replaces the extension for every window on this host, so
   the last tree installed wins.
