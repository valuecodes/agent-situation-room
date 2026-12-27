# Agent Situation Room

A VS Code extension that shows a local dashboard of your coding agent (Claude Code)
conversations. See [`apps/vscode-extension/README.md`](apps/vscode-extension/README.md)
for features, settings and limitations, and
[`CONTRIBUTING.md`](apps/vscode-extension/CONTRIBUTING.md) for development and releasing.

## What's inside

- The extension in `apps/vscode-extension` (esbuild-bundled, packaged with `vsce`)
- Shared tooling: oxlint, oxfmt, Knip, TypeScript 7, Turbo
- pnpm catalog for versions, with supply-chain guards: a 14-day release-age wait,
  a trust-downgrade check, and no git/tarball subdependencies
- Git hooks in `.githooks/`: format, lint and a staged secrets scan before each
  commit; typecheck, test and Knip before each push
- Claude Code settings and the `/install-extension` command in `.claude/`

```text
apps/vscode-extension  Agent Situation Room VS Code extension
packages/typescript    shared tsconfig presets (base, node, react)
.github/               CI workflows, composite setup action
.githooks/             pre-commit and pre-push hooks
.oxlintrc.json         single root lint config for the whole repo
.oxfmtrc.jsonc         single root format config for the whole repo
```

## Getting started

Requires Node.js 26 (exact version in `.nvmrc`) and pnpm 12 (exact version in `packageManager` in `package.json`).
Node.js 26 no longer bundles Corepack, so install it once with `npm install -g corepack && corepack enable`.
Committing also needs `gitleaks` v8.19+ on PATH, because the pre-commit hook scans what is
staged and refuses the commit without it: `brew install gitleaks` (macOS, Linux and WSL),
or unpack the `linux_x64` tarball from the [releases page](https://github.com/gitleaks/gitleaks/releases)
into a directory on PATH such as `~/.local/bin`.

```bash
pnpm install
pnpm install-extension   # build, package and install the extension into VS Code
```

`pnpm install` also turns on the git hooks. After `pnpm install-extension`, run
**Developer: Reload Window**. Run it from any git worktree to install that worktree's
code; in Claude Code, `/install-extension` does the same and checks the result.

## Commands

```bash
pnpm dev            # extension watch build
pnpm lint           # type-aware linting, whole repo in one oxlint process
pnpm knip           # unused files, exports and dependencies
pnpm typecheck      # TypeScript 7 (tsc) across the repo
pnpm test           # test suite
pnpm build          # production builds
pnpm format         # oxfmt write
pnpm format:check   # oxfmt check (CI gate)
```

oxlint prints nothing when there are no findings, so silent output means clean.

CI runs typecheck, lint, knip, format:check, test, build and a gitleaks secret scan on
PRs and on push to `main`, plus CodeQL code scanning (public repos only) and actionlint + zizmor over the
workflow files. The checks live once in `checks.yml`, called by `feature.yml` (PRs) and
`main.yml` (push to `main`). To save Actions minutes, the six checks run as steps of
one `check` job, workflow-lint runs only when `.github/` changed, and draft and
docs-only PRs run nothing.

## Use this template

Use GitHub's **Use this template** button, then go through the new repo's settings:

1. **Rules → Rulesets**: add a ruleset for `main` that requires a pull request. Do not
   require a status check: docs-only PRs skip CI, so a required check would never
   report.
2. **Code security → Code scanning**: turn _default setup_ **off**. CodeQL runs from
   `checks.yml` on public repos, and GitHub rejects its uploads while default setup is
   on. On private repos the job is skipped, since CodeQL there needs GitHub Code Security.
3. **Code security → Dependabot**: turn **alerts** on and leave **security updates**
   off. You get notified about vulnerable dependencies without automatic PRs;
   `.github/dependabot.yml` only bumps the SHA-pinned GitHub Actions monthly, and npm
   dependencies are updated by hand.
4. **Issues**: run the `Maintain-kit dashboard` workflow once (**Actions → Maintain-kit
   dashboard → Run workflow**), then pin the **Maintenance dashboard** issue it
   creates so it stays at the top of the issue list.

No environments are needed. Create one only when you enable the commented-out `deploy`
job in `main.yml`, with a deployment-branch rule allowing `main` only.
