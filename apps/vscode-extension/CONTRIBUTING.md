# Developing Agent Situation Room

Features, settings and limitations are in [README.md](README.md), which is
also the Marketplace page.

## Install from source

```bash
pnpm install
pnpm install-extension
```

`install-extension` builds and packages the `.vsix`
(`dist/agent-situation-room.vsix`), then runs `code --install-extension --force`,
so it also replaces an installed copy of the same version. Run **Developer: Reload
Window** and open **Agent Situation Room** from the activity bar.

Run it from a git worktree to install that worktree's code instead. The install
replaces the extension in every window on the host, so the last tree installed
wins. To try a change without replacing the installed copy, use the **Run Agent
Situation Room** launch configuration (F5). In Claude Code, `/install-extension`
runs the install for the current worktree and checks that the installed build
matches.

In a Remote SSH (or WSL) window, run it from that window's terminal so it
installs on the remote host, next to `claude` and `~/.claude`.

## Develop and test

```bash
pnpm --filter agent-situation-room build      # bundle to dist/
pnpm --filter agent-situation-room dev        # rebuild on change
pnpm --filter agent-situation-room test       # Vitest unit tests
pnpm --filter agent-situation-room typecheck
```

Press **F5** with the **Run Agent Situation Room** launch configuration to open
an Extension Development Host. Manual checks, each an action and what to
expect:

**Rows and status**

1. Open a new Claude Code chat: no row appears. Send a prompt: within a couple
   of seconds a row titled with the prompt shows **In progress**, then
   **Ready for review**, and the title switches to Claude Code's own.
2. That row shows a time in status, a preview of Claude's last line and a
   context gauge.
3. Ask for a command that needs approval: **Permission required** and a badge.
4. Have Claude ask you a question: **Question asked**, and the row lists each
   question with its options as chips. Nothing there answers it.
5. Set `claudePath` to a bad path in user settings: a warning appears and rows
   show **Unknown**.
6. Turn `history.enabled` off: rows show default names, with no preview, no
   gauge and no ▶.

**Opening**

7. Clicking the row (**Open Chat**) focuses an open tab and resumes a closed one.
8. A session from another folder shows **Open Project**.
9. The **+** button opens a new chat; it is listed after its first prompt.

**Organising**

10. **Done**, then send a new prompt: the row reopens.
11. **Snooze…** → 1 hour moves it to Snoozed; **Wake** brings it back.
12. **Pin** moves it to Pinned; **Unpin** returns it.
13. Drag a row, and press **Alt+↑** / **Alt+↓** on a focused one: it moves, and
    the order survives **Developer: Reload Window**.
14. Click a tile: only its rows show and reordering is off; click it again to
    show everything. **All projects** in the project filter shows other
    folders' rows with their project.

**Background jobs**

15. With a `/ship-feature` command, **▶ Run in background** on a chat whose plan is written, then confirm: a
    `Ship: <title>` row takes its place.
16. Click that row: it attaches in a terminal; click again: the same terminal
    comes to the front.
17. **Stop job**, then confirm: the job stops and moves to Done. Then
    **Send message** on it, type a short message and press Enter: the row
    shows "Sending…", leaves Done and runs again under the same id, and
    attaching shows the message and its reply. On a working job, the box
    says it stops the current turn, and Send does so with no dialog.
    Messaging an idle chat that is not a job (closed in the panel and in
    every terminal) turns it into a background job under the same id. A
    running chat has no message button. While you type, a refresh keeps
    the text and the cursor; Escape closes the box and keeps the text.

**Dashboard approvals** (start the test chat with
`claude --permission-mode default`: a chat in auto mode gets no prompts)

18. **Agent Situation Room: Turn On Dashboard Approvals** shows the settings
    entry before adding it.
19. A Bash prompt shows the call with **Allow** and **Deny**, and each answers
    it. A call longer than about eight lines is folded, and **Allow** works
    only after **Show all**.
20. A subagent's prompt shows on its chat's row, labelled with the agent.
21. Answer a prompt in the chat instead: the row's buttons go within about a
    second.
22. Have Claude finish a plan in plan mode: the row reads **Plan approval**.
    **Open Plan** brings Claude Code's plan tab to the front (for a chat in
    the terminal, the Markdown preview).
23. **Approve**: the chat switches to accept edits and starts implementing,
    the plan tabs close and the chat opens.
24. With a new plan, **Ship in Background**, then confirm: the chat says
    "Rejected Claude's plan" and moves to Done, and the job's row appears.
25. **Turn Off Dashboard Approvals** removes the entry from
    `~/.claude/settings.json`.

## Release

1. Bump `version` in `package.json` and add it to `CHANGELOG.md`.
2. `pnpm --filter agent-situation-room package` writes
   `dist/agent-situation-room.vsix`.
3. Upload that file on the
   [publisher page](https://marketplace.visualstudio.com/manage).
