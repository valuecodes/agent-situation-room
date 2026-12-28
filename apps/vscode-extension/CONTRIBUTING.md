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
4. With dashboard approvals off, have Claude ask you a question: **Question
   asked**, and the row lists each question with its options as chips. Nothing
   there answers it.
5. Set `claudePath` to a bad path in user settings: a warning appears and rows
   show **Unknown**.
6. Turn `history.enabled` off: rows show default names, with no preview, no
   gauge and no ▶.

**Opening**

7. Clicking the row (**Open Chat**) focuses an open tab and resumes a closed one.
8. A session from another folder shows **Open Project**.
9. The **+** button opens a new chat; it is listed after its first prompt.
   Pick another folder and then **Plan**: the terminal chat starts in plan
   mode.
10. After a prompt, the row reads **Plan mode** (blue). Press Shift+Tab in
    the chat and send another prompt: the row follows.
11. Exit that terminal chat, then pick **Accept edits mode** in its row's
    mode dropdown: it resumes in a terminal tab in accept-edits mode at once,
    with no dialog. A running chat or a background job shows its mode as
    plain text, with no dropdown. Clicking the dropdown does not open the
    chat, and the rows do not redraw while it is open. Resume a second chat
    in a terminal: it opens as a tab in the same editor group, next to the
    first (and next to Claude Code's chat tab when one is open), not in a
    new column.
12. Pick **⚠ Bypass permissions mode** in a stopped chat's dropdown (red): it
    resumes in bypass mode with no confirmation. Picking **Bypass
    permissions** from **+** still asks to confirm.

**Organising**

13. **Done** on a chat in the chat panel, then send a new prompt: the row
    reopens. **Done** on an idle chat in a terminal tab of this window (its
    tooltip reads "Done: closes its terminal"): the tab closes with no
    dialog; on one that is working, a dialog asks first.
14. **Snooze…** → 1 hour moves it to Snoozed; **Wake** brings it back.
15. **Pin** moves it to Pinned; **Unpin** returns it.
16. Drag a row, and press **Alt+↑** / **Alt+↓** on a focused one: it moves, and
    the order survives **Developer: Reload Window**.
17. Click a tile: only its rows show and reordering is off; click it again to
    show everything. **All projects** in the project filter shows other
    folders' rows with their project.

**Background jobs**

18. With a `/ship-feature` command, **▶ Run in background** on a chat whose plan is written, then confirm: a
    `Ship: <title>` row takes its place. A chat that never used plan mode
    has no ▶.
    Set `background.permissionMode` to `bypassPermissions` in user settings:
    the confirmation warns about it and its button reads **Run with Bypass
    Permissions**; the same value in workspace settings changes nothing.
19. Click that row: it attaches in a terminal tab in the chats' editor
    group, not the bottom panel; click again: the same terminal comes to
    the front.
20. **Done** on a working job ("Done: stops the job"), then confirm: it
    stops and moves to Done, like **Stop job**. **Stop job**, then confirm:
    the job stops and moves to Done. Then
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

21. **Agent Situation Room: Turn On Dashboard Approvals** shows the settings
    entry before adding it.
22. A Bash prompt shows the call with **Allow** and **Deny**, and each answers
    it. A call longer than about eight lines is folded, and **Allow** works
    only after **Show all**.
23. A subagent's prompt shows on its chat's row, labelled with the agent.
24. Answer a prompt in the chat instead: the row's buttons go within about a
    second.
25. Have Claude finish a plan in plan mode: the row reads **Plan approval**.
    **Open Plan** brings Claude Code's plan tab to the front (for a chat in
    the terminal, the Markdown preview).
26. **Approve**: the chat switches to accept edits and starts implementing,
    the plan tabs close and the chat opens.
27. With a new plan, **Ship in Background**, then confirm: the chat says
    "Rejected Claude's plan" and moves to Done, and the job's row appears.
28. Have Claude ask one single-select question: clicking an option on the row
    answers it, and Claude names that option. Check it in the chat panel and in
    a terminal.
29. Have Claude ask two questions, one multi-select: **Answer** works only once
    both have a pick, and the picks survive a refresh. **Answer in Chat** opens
    the chat.
30. Answer a question in the chat instead: the buttons go within about a second.
31. **Turn Off Dashboard Approvals** removes the entry from
    `~/.claude/settings.json`.

## Release

1. Bump `version` in `package.json` and add it to `CHANGELOG.md`.
2. `pnpm --filter agent-situation-room package` writes
   `dist/agent-situation-room.vsix`.
3. Upload that file on the
   [publisher page](https://marketplace.visualstudio.com/manage).
