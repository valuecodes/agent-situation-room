# Agent Situation Room

A local VS Code dashboard for your coding agent conversations. It lists every
Claude Code conversation it can find, with its project, last activity and
status. Click a conversation to jump back to its native Claude Code chat tab.

It is a situation room, not a replacement: questions and all coding work stay
in the original Claude Code chat. Permission prompts and plan approvals do too,
unless you turn on [dashboard approvals](#dashboard-approvals) to answer one at
a time from the dashboard. Claude Code is the
first supported agent; the adapter interface (`src/core/types.ts`) leaves room
for others later.

## What it shows

At the top, four recap tiles count conversations that **need attention**, are
**running**, are **snoozed** or are **done**. Click a tile to show only
those; click it again to show everything. Below them, the project filter
defaults to **Current project** (this window's folder); pick **All projects**
or a single project instead. The tiles count the chosen projects, while the
activity bar badge counts conversations needing attention in every project.

Conversations are grouped into sections, top to bottom:

| Section     | What is in it                                                                                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Pinned**  | Conversations you pinned, whatever their state.                                                                                                                                                                                                  |
| **Active**  | Everything still open: agents working right now, and anything waiting for approval, waiting for an answer, finished and ready for review, or stopped running without being marked done (including recent conversations from transcript history). |
| **Snoozed** | Conversations you postponed. They come back when the snooze ends, or as soon as they ask for you.                                                                                                                                                |
| **Done**    | Only what you marked **Done**. Collapsed by default.                                                                                                                                                                                             |

The order is stable, so a row never moves under your cursor when its status
changes. A new conversation appears at the top; after that it stays where it
is until you move it. Drag a row anywhere to reorder it within its section (a plain click still
opens it), or focus it with the keyboard and press **Alt+↑** / **Alt+↓**. The order is kept
across reloads. Reordering is off while a tile filter is on. The activity bar
badge counts conversations needing attention (kept current while the view is
hidden only with `pollWhenHidden`).

Tiles show the group: orange for Needs attention, green for Running, purple
for Snoozed and gray for Done, and the Snoozed and Done section headers match
their tiles. Each row shows its own status,
by urgency: red for permission, orange for a question, blue for ready for
review, green for working, gray for done or unknown. The dot's shape does not
rely on color: filled when Claude is blocked on you or working, a hollow ring
when nothing needs you right now.

Each conversation has a status:

| Status              | Meaning                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| Permission required | The session is waiting on a permission prompt.                                                           |
| Question asked      | The session is waiting for your input, or a background session is blocked on you.                        |
| Ready for review    | The session's turn has finished, or a background task finished.                                          |
| In progress         | Claude is working.                                                                                       |
| Done                | You marked it done. Nothing is marked done automatically.                                                |
| Unknown             | No reliable status: the process is not running, live status is unavailable, or a reason is unrecognised. |

Each conversation takes up to three lines:

1. Its status dot and title.
2. Its status, a time, other details, and a context gauge.
3. A preview of what it is doing.

The time on the second line depends on whether the session is running. For a
running session, it says how long the session has held its current status:
"Question asked · 14m" means Claude has waited on you for 14 minutes. For
other conversations, it is the last activity. Hover over the time for both.

The context gauge is a small bar plus the token count (e.g. `96k`), like
Claude Code's own indicator. It turns orange at 70% of the window and red at
90%.

The preview line shows the pending question or tool call (e.g.
`Bash: pnpm test`) while Claude waits on you. Otherwise it shows the last line
Claude wrote. While Claude waits for an answer to a question, the row lists
every question instead, each with its options as small chips (up to four,
then "+N more") and whether more than one can be picked. That is for reading
only: you answer in the chat, and clicking the row opens it. The preview, the
questions and the gauge need `history.enabled` (see [Settings](#settings)).

The project shows only when **All projects** is selected. A conversation whose
status is unknown shows why instead of its status (for example "Not
running").

The **+** button in the view title asks where to start a new Claude Code chat.
This window's folder opens it in the Claude Code chat panel. Any other folder
that has chats, or one you pick with **Browse…**, starts `claude` in a
terminal tab in that folder. A new chat is listed once you send its first
message.

Click a conversation to open it:

- A chat from this window's folder opens in the Claude Code chat panel
  (**Open Chat**).
- A chat from another folder resumes in a terminal tab in this window, with
  `claude --resume` run in its own folder, so it keeps that project's
  CLAUDE.md, memory and settings. If it already runs in a terminal of this
  window, that tab comes to the front instead. Each chat terminal tab opens
  in a new editor column at the right (an empty column is used first), so
  open chats show side by side; closing a chat's tab closes its column.
  Drag a tab onto another column to stack chats as tabs when columns get
  narrow.
- A chat that is running in another window or terminal opens through **Open
  Project**, which switches to its window (or opens one), since resuming it
  again would run a second copy.
- A background job's row (`claude --bg`) attaches to the job in a terminal
  instead, reusing that terminal while it is open.

The other actions are icons that appear when you hover over or focus a
conversation:

- **Open project in a new window**, for a chat that resumes in a terminal
  here and is not running: the previous behavior, a window of its own with
  the chat panel.
- **▶ Run in background** ships the chat's plan with `/ship-feature`: after
  you confirm, it starts a background session named `Ship: <title>` in its
  own worktree and branch, and that job's row takes the chat's place. Shown
  for chats that are not background sessions themselves, in a known folder,
  with `history.enabled` on (it finds the plan file there).
- **Stop job** stops a background job that is still working or blocked, after
  you confirm, and moves it to Done. Its conversation is kept: attach to
  resume it.
- **Send message…** on a background job's row asks for a message and sends
  it as the job's next prompt. The job continues in the background under the
  same id, with its name and permission mode, and leaves Done if it was there.
  Claude Code has no command that sends to a running job, so the dashboard
  stops it first (`claude stop`) and then wakes it with
  `claude --bg --resume <session id>`. If the job is still working, you
  confirm first: its current turn ends, and a prompt it waits on is dropped.
- **Done** moves it to the Done section; **Reopen** brings it back. A done
  conversation reopens by itself when it is running and shows new activity
  after you marked it.
- **Snooze** hides it until a time you pick (1 hour, 4 hours, tomorrow or next
  week at 09:00); **Wake** ends the snooze early.
- **Pin** keeps it in the Pinned section at the top; **Unpin** returns it to
  its section.

There is no "Scheduled" count: Claude Code's scheduled tasks are not available
through any documented local interface.

## Dashboard approvals

Off until you turn it on. The first time the dashboard opens, a notification
offers it: **Turn On**, **Not Now** (asks again in a later session) or
**Don't Ask Again**. You can also run **Agent Situation Room: Turn On Dashboard
Approvals** at any time. After **Turn Off**, it is not offered again.

Once it is on, a row waiting on a permission prompt shows the call in full,
right on the row: the whole Bash command; for a file tool, the file and the
change itself (the text replaced and its replacement, or the new content); or
the URL or input of other tools, plus every other input field (such as a
timeout or an edit mode). Under it:

- **Allow** allows that one call, with one click. A call longer than about
  eight lines is folded; **Show all** unfolds it, and **Allow** works only
  once it is shown whole. A call too long to show at all (over 4,000
  characters) can only be answered in the chat.
- **Deny** denies that one call. Claude is told it was denied from the
  dashboard.

A subagent's prompt shows on its chat's row, labelled like the chat's own
prompt (e.g. `Bash · from the general-purpose agent`). Background sessions
(`claude --bg`) get the same Allow and Deny on their own rows.

A row waiting for you to approve a plan (`ExitPlanMode`) reads **Plan
approval** instead of **Permission required**. It shows the plan's title and its
first few lines, with:

- **Approve** approves the plan with one click and switches that chat to
  accept-edits mode, like the chat's own approve option, so Claude starts
  implementing. It then closes the plan's tabs (Claude Code's own plan tab and
  any preview Open Plan opened) and opens the chat.
- **Ship in Background** carries the plan out with `/ship-feature` instead,
  like the row's [▶ Run in background](#what-it-shows), running
  `/ship-feature <plan file>` in auto mode. Once that job has started, it answers the
  chat's plan prompt so the chat does not implement the plan too: Claude is
  told the plan went to a background job and stops ("Rejected Claude's plan"
  in the chat). The plan's tabs close and the chat moves to Done, with the
  job's row in its place. If the job does not start (for example, no
  `/ship-feature` command in `~/.claude/commands` or the project's
  `.claude/commands`), or a job of the same name is already running, the
  prompt is left as it was. Shown for chats that are not background sessions
  themselves, with `history.enabled` on (it finds the plan file there).
- **Open Plan** brings Claude Code's own plan tab to the front, where you can
  comment on the plan. When that tab is not open (for example, a chat in the
  terminal), it opens the plan file in VS Code's Markdown preview instead.

Claude Code's plan tab is found by its title (the plan's `# heading`). When two
waiting plans share a title, the dashboard leaves both tabs alone. To not
approve a plan, or to give feedback, answer it in the chat.

Each click answers the very prompt it was shown for: if that prompt was
answered in the chat or replaced meanwhile, nothing is answered and a message
says so.

The dashboard never adds a permission rule: there is no "always allow" here.
The only mode change is an approved plan's switch to accept edits, for that
chat only. Questions (`AskUserQuestion`) are never offered: they are shown
read only and answered in the chat. Claude Code still shows its own prompt in
the chat at the same time, and the first answer wins, so you can answer in
either place.

How it works:

- **Turning it on** shows the exact entry first, then adds one
  [`PermissionRequest` hook](https://code.claude.com/docs/en/hooks) to Claude
  Code's user settings (`~/.claude/settings.json`; `$CLAUDE_CONFIG_DIR` if
  set). It also creates a random signing key and copies the hook script next
  to it, in this extension's storage folder. Nothing else in the settings file
  changes, and a change Claude Code makes to it at the same moment is kept.
  **Turn Off Dashboard Approvals** removes the entry, the script and the key.
- **For each permission prompt**, in every Claude Code session on this machine,
  Claude Code runs the hook with `node`. It offers the prompt to each VS Code
  window that shows the dashboard (or keeps it current with `pollWhenHidden`),
  over a Unix socket in `~/.cache/agent-situation-room/approvals`. The hook
  connects only if that folder is yours alone (no group or other access), and
  accepts an answer only when it is signed with the key (readable only by
  you), so a program that just listens in that folder cannot answer.
- **It fails safe.** With no window listening, or on any error, the hook gives
  no answer and exits at once, and the prompt stays as Claude Code shows it.
  The hook prints only `allow` or `deny`, never changed input or permission
  rules. Approving a plan is the one exception Claude Code requires: the hook
  sends back its own copy of the plan unchanged and sets accept-edits mode for
  that session. Shipping a plan in the background denies it with a fixed
  message and stops the chat (`interrupt`). A window only ever sends the
  decision.
- **A prompt answered in the chat** leaves the dashboard within about a second,
  when the session's status moves on. Claude Code does not stop the hook then,
  so the window closes its connection and the hook exits. A prompt still open
  after 5 minutes can be answered only in the chat.
- Prompts stay in memory only: they are never stored or logged.

## How it works

It reads only documented Claude Code interfaces:

- **Live status:** `claude agents --json --all` (Agent View, see
  [code.claude.com/docs/en/agent-view](https://code.claude.com/docs/en/agent-view)).
  It lists running sessions, including those in the VS Code extension, with
  `status` (`busy` / `waiting` / `idle`) and `waitingFor`. It runs within
  about a second whenever Claude Code changes a live state file in
  `~/.claude/sessions/*.json` (a session turns busy, idle or waits for a
  permission or answer), and within about two seconds whenever it changes a
  transcript (a reply finishes, a tool runs). The extension only
  watches these files for changes and does not read them. The state files are
  not a documented interface, so if Claude Code stops writing them the status
  updates on the 15-second fallback instead. It also runs when the dashboard
  is shown, and every 15 seconds as a fallback. While the dashboard is hidden
  it does not run, unless `pollWhenHidden` is on.
- **Open Chat:** the Claude Code extension's URI handler
  `vscode://anthropic.claude-code/open?session=<id>`
  ([docs](https://code.claude.com/docs/en/vs-code)). It focuses the tab if the
  conversation is open, otherwise resumes it. The same handler without a
  session (`vscode://anthropic.claude-code/open`) starts the **+** button's
  new chat.
- **Time in status:** when this window saw the status change. A status that
  writes nothing while it lasts (waiting for permission or an answer, ready
  for review) counts from the transcript's last write, so it survives a
  reload. A failed status check does not reset it.
- **Last activity:** the modification time of the session's transcript at its
  documented path, `~/.claude/projects/<project>/<session-id>.jsonl`.
- **Titles, history, preview and context:** a small, capped part of those
  transcripts (see [Settings](#settings)). Turn `history.enabled` off to never
  read transcript content.

The extension stores only two things, in VS Code's extension state on this
machine: your completion marks, and the ID, title, folder and last-seen time of
sessions it has seen running (kept for `historyDays`). There are no network
connections and no telemetry. It never reads Claude Code credentials. It reads
and changes Claude Code's user settings only when you turn
[dashboard approvals](#dashboard-approvals) on or off, and adds no hooks unless
you do.

## Install

Requirements: VS Code 1.100+, the Claude Code extension, and the `claude` CLI
(a version with `claude agents`, e.g. 2.1.318+) on the extension host's PATH.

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

## Settings

| Setting                                  | Default  | Notes                                                                                                                  |
| ---------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `agentSituationRoom.claudePath`          | `claude` | User (machine) setting only. Workspace values are ignored, so a repository cannot choose what runs.                    |
| `agentSituationRoom.pollIntervalSeconds` | `15`     | Refresh interval while visible (2–300).                                                                                |
| `agentSituationRoom.pollWhenHidden`      | `false`  | Refresh every 30 s while hidden so the badge stays current.                                                            |
| `agentSituationRoom.contextWindowTokens` | `200000` | The window the context gauge measures against. Transcripts do not record it: set `1000000` for 1M-context models.      |
| `agentSituationRoom.historyDays`         | `7`      | How long ended conversations stay listed.                                                                              |
| `agentSituationRoom.history.enabled`     | `true`   | Show conversation titles and list recent conversations from transcript files (see below). User (machine) setting only. |

**Conversation titles.** `claude agents` only reports a default name such as
`my-app-3f` (folder name plus a short suffix). The titles you see on Claude
Code's tabs live inside each conversation's transcript. With
`history.enabled` on (the default), the extension reads them from there and
shows them instead of the default name. Claude Code writes that title only
after its first reply, so until then the row shows the start of your first
prompt (shown only, never stored). A name you set yourself (`/rename` or
`claude -n`) is kept.

A chat appears once its transcript exists, that is after you send the first
message. An empty chat has nothing to open or title, so it is not listed.

`history.enabled` also lists transcripts modified within `historyDays`, so
conversations it never saw running show up too (as **Unknown**, in **Active**
until you mark them **Done**), so none are missed.

For both, it looks at a transcript once (small ones whole, larger ones the
first 64 KB plus the last 4 MB), at most 16 new transcripts per refresh, and
after that reads only
the lines appended since. A title you set with `/rename` more than 4 MB before
the end of a very long transcript is missed until it is set again. It keeps
the following in memory and never stores them:

- the titles
- the first prompt
- the project folder
- the last line Claude wrote and its pending tool call or question (cut to
  160 characters)
- the context size and model of its last reply

It skips symbolic links and never reads outside `~/.claude/projects` (or
`$CLAUDE_CONFIG_DIR/projects`).

The context gauge measures against `contextWindowTokens` (200k by default),
because transcripts do not record a chat's window. A chat that grows past it
is measured against 1M.

With `history.enabled` off, transcripts are only `stat`ed, never read. You see
the default names, with no preview and no gauge.

In a Remote (WSL or SSH) window, change this setting and `claudePath` on the
**Remote** tab of the Settings editor (or **Preferences: Open Remote Settings
(JSON)**): VS Code does not apply local User values for machine settings to a
remote window.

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

15. **▶ Run in background** on a chat whose plan is written, then confirm: a
    `Ship: <title>` row takes its place.
16. Click that row: it attaches in a terminal; click again: the same terminal
    comes to the front.
17. **Stop job**, then confirm: the job stops and moves to Done. Then
    **Send message…** on it with a short message: the row leaves Done and runs
    again under the same id, and attaching shows the message and its reply.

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

## Limitations

- **Status needs a running process.** `claude agents` reports status only for
  live sessions. Ended conversations show **Unknown** and stay in **Active**
  until you mark them **Done**. They appear if the extension saw them
  running, or (with `history.enabled`) if their transcript changed within
  `historyDays`; after that they drop off the list.
- **Question vs. permission** comes from the `waitingFor` text. Values other
  than permission or input/question show as **Unknown** with the raw reason in
  the tooltip.
- **Open Chat works only for sessions of the current window's folder.** The
  Claude Code URI handler resumes sessions from the folder open in VS Code and
  starts a fresh conversation for anything else. In a multi-root window only
  the first folder counts (tested: a session from another folder opened as a
  new, empty chat). Chats from other folders resume in the Claude Code CLI in
  a terminal tab instead, not in the chat panel, and its `/open` link takes no
  folder (checked with Claude Code 2.1.341). A chat started with **+** in a
  terminal is found again by its process ID, which `claude agents` reports.
  **Open Project** opens the folder's window (or switches to it if it is
  already open) and the chat opens there. To get the chat across, the
  extension writes a small note file in its storage folder (valid for 2
  minutes); every window watches for it, and the one with that folder opens
  the chat once it has focus.
- **One window for many repositories.** Over Remote SSH every VS Code window
  is its own SSH login, which can mean a login prompt per window (for
  example a Windows Hello key after the laptop wakes). Open the parent folder
  (such as `~/code`) in one window, pick **All projects**, and work from the
  dashboard: chats of every repository resume in terminal tabs there. Don't
  use the chat panel in that window: it would run in the parent folder,
  without the repository's CLAUDE.md or memory.
- **Starts with VS Code.** To watch for that note, the extension activates in
  every window at startup. It does nothing else there (no CLI runs, no
  polling) until you open the dashboard.
- **Transcript content is internal to Claude Code.** Titles and history
  folders are best effort and can disappear after a Claude Code update; the
  first prompt, default name or session ID is shown instead. Default names are recognised by
  their `folder-xx` shape, so a name you chose that looks exactly like that is
  replaced too.
- **Near real time, not instant.** Updates follow transcript changes, at most
  one refresh every two seconds, and each refresh runs the `claude` CLI (about
  a second). A state change that writes nothing to the transcript shows up at
  the next 15-second fallback refresh.
- **`CLAUDE_CONFIG_DIR`** is read from the VS Code extension host's
  environment. If Claude Code runs with a different value, set it for VS Code
  too.
- **Dashboard approvals** need `node` on the `PATH` Claude Code runs hooks
  with, and Unix sockets, so they are not available on Windows. They cover
  prompts that arrive while a window shows the dashboard: a prompt already
  waiting when you open it is answered in the chat. Claude Code runs the hook
  for subagents (with the chat's session) and for background sessions too
  (tested with 2.1.334). Claude Code waits for every `PermissionRequest` hook
  it runs, so with another such hook installed, that hook's own answer takes
  effect only once the dashboard has answered or stopped waiting (up to 5
  minutes); answering in the chat is not held up.
- **Remote SSH** is designed for (the extension runs on the remote host) but not
  yet tested end to end.
- The `.vsix` is unsigned and meant for local installation only.
