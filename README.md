# Agent Situation Room

A local VS Code dashboard for your coding agent conversations. It lists your
Claude Code chats across every project, shows which ones need you, and takes you
back to any of them with one click.

- **See what needs you:** permission prompts, questions and finished work.
- **Pick up where you were:** open, resume, pin, snooze or finish a chat.
- **Follow background jobs:** attach to them, message them or stop them.
- **Answer from the dashboard (opt-in):** permissions, plans and questions.
- **Local only:** no network connections of its own and no telemetry.

**Preview.** An unofficial, independent extension: not affiliated with, endorsed
by or supported by Anthropic. Claude and Claude Code are trademarks of Anthropic.

See the [extension README](apps/vscode-extension/README.md) for all features,
settings and limitations.

## Install from source

You need VS Code 1.100+, the Claude Code extension and the `claude` CLI, plus
Node.js and pnpm (versions in [`.nvmrc`](.nvmrc) and [`package.json`](package.json)).

```bash
pnpm install
pnpm install-extension
```

Then run **Developer: Reload Window** and open **Agent Situation Room** from the
activity bar.

## Development

```bash
pnpm dev         # rebuild on change
pnpm test
pnpm typecheck
pnpm lint
pnpm format
```

Press **F5** in VS Code to try a change without replacing the installed copy.
Committing needs [gitleaks](https://github.com/gitleaks/gitleaks) v8.19+ on your
PATH: the pre-commit hook scans for secrets.

[CONTRIBUTING.md](apps/vscode-extension/CONTRIBUTING.md) covers manual checks and
releases. [AGENTS.md](AGENTS.md) covers the repo layout, CI and rules.

## License

[MIT](LICENSE)
