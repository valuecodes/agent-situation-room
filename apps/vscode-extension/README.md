# Agent Situation Room

A local VS Code dashboard for your coding agent conversations. It lists every
Claude Code conversation it can find, with its project, last activity and
status. Click a conversation to jump back to its native Claude Code chat tab.

**Preview.** An unofficial, independent extension: not affiliated with,
endorsed by or supported by Anthropic. Claude and Claude Code are trademarks of
Anthropic.

- **See what needs you:** which chats wait for permission, an answer or a
  review, across every project, with a badge on the activity bar.
- **Pick up where you were:** open or resume a chat with one click, and pin,
  snooze, reorder or finish the rest.
- **Follow background jobs:** attach to them, message them or stop them.
  Message an idle chat from its row, too: it continues in the background.
- **Answer from the dashboard (opt-in):** allow or deny permission prompts,
  approve plans and answer Claude's questions.
- **Local only:** no network connections of its own and no telemetry.

## Get started

You need VS Code 1.100+, the Claude Code extension, and the `claude` CLI (a
version with `claude agents`, e.g. 2.1.318+) on the extension host's PATH.

1. Install the extension and open **Agent Situation Room** from the activity
   bar.
2. Send a message in a Claude Code chat: its row appears within a few seconds.
3. If a warning says the CLI could not be run, set
   `agentSituationRoom.claudePath`.

It reads parts of your Claude Code transcripts to show titles and previews; see
[Settings](#settings) to turn that off. It works over
Remote SSH: install it on the remote host, where `claude` runs. Dashboard
approvals are not available on Windows; see [Limitations](#limitations).

## How it fits in

It is a situation room, not a replacement: all coding work stays in the
original Claude Code chat. Permission prompts, plan approvals and questions do
too, unless you turn on [dashboard approvals](#dashboard-approvals) to answer
one at a time from the dashboard. Claude Code is the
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
2. Its status, a time, other details, its permission mode, and a context
   gauge.
3. A preview of what it is doing.

The time on the second line depends on whether the session is running. For a
running session, it says how long the session has held its current status:
"Question asked · 14m" means Claude has waited on you for 14 minutes. For
other conversations, it is the last activity. Hover over the time for both.

The context gauge is a small bar plus the token count (e.g. `96k`), like
Claude Code's own indicator. It turns orange at 70% of the window and red at
90%.

The permission mode (for example "Plan mode" or "Auto mode") is the one the
chat ran in as of its last prompt: Claude Code records it with each prompt,
so a Shift+Tab change shows once you send the next one. Plan mode is tinted
blue.

On a chat that is not running and not a background job, the mode is a
dropdown (hidden while live status is unavailable, since a chat may be
running then). Picking a mode resumes the chat in a terminal tab here right
away, with no confirmation, using
`claude --resume <session id> --permission-mode <mode>`, from any folder.
Clicking the row instead resumes it in the mode it last ran in. A running
chat shows its mode as plain text: it changes mode only in the chat
(Shift+Tab), because Claude Code has no command that changes it from outside.
A background job keeps the options it was started with: a mode passed when
waking it would start a copy instead.

The dropdown also offers **Bypass permissions**, last, marked ⚠ and tinted
red. It is not confirmed either: Claude then runs every command and edit
without asking and with no classifier review, and only your deny rules and a
few built-in checks still apply. Claude Code's docs advise it only in an
isolated container or VM without internet access, and refuse it as root.

The preview line shows the pending question or tool call (e.g.
`Bash: pnpm test`) while Claude waits on you. Otherwise it shows the last line
Claude wrote. While Claude waits for an answer to a question, the row lists
every question instead, each with its options as small chips (up to four,
then "+N more") and whether more than one can be picked. That is for reading
only: you answer in the chat, and clicking the row opens it. With
[dashboard approvals](#dashboard-approvals) on, most questions get buttons to
answer them on the row instead. The preview, the read-only questions, the
permission mode and the gauge need `history.enabled` (see
[Settings](#settings)).

The project shows only when **All projects** is selected. A conversation whose
status is unknown shows why instead of its status (for example "Not
running").

The **+** button in the view title asks where to start a new Claude Code chat.
This window's folder opens it in the Claude Code chat panel. Any other folder
that has chats, or one you pick with **Browse…**, starts `claude` in a
terminal tab in that folder, in the permission mode you pick next (**Your
default** passes none; **Bypass permissions** there asks you to confirm).
The chat panel keeps the mode its own settings give: its link takes none. A new chat is listed once you send its first message.

Click a conversation to open it:

- A chat from this window's folder opens in the Claude Code chat panel
  (**Open Chat**).
- A chat from another folder resumes in a terminal tab in this window, with
  `claude --resume` run in its own folder, so it keeps that project's
  CLAUDE.md, memory and settings. If it already runs in a terminal of this
  window, that tab comes to the front instead. Chat terminal tabs open in
  the editor group that already holds a chat (Claude Code's chat tab or
  another chat terminal), so chats stack as tabs in one place instead of
  splitting the editor. With no chat open, the tab opens in the active
  editor group, in front of what it shows.
- A chat that is running in another window or terminal opens through **Open
  Project**, which switches to its window (or opens one), since resuming it
  again would run a second copy.
- A background job's row (`claude --bg`) attaches to the job in a terminal
  tab instead, in the same editor group as chats, reusing that terminal
  while it is open.

The other actions are icons that appear when you hover over or focus a
conversation:

- **Open project in a new window**, for a chat that resumes in a terminal
  here and is not running: the previous behavior, a window of its own with
  the chat panel.
- **▶ Run in background** ships the chat's plan with `/ship-feature`: after
  you confirm, it starts a background session named `Ship: <title>` in its
  own worktree and branch, and that job's row takes the chat's place. Shown
  for chats that are not background sessions themselves, in a known folder,
  that made a plan in plan mode, with `history.enabled` on (it finds the plan
  file there), when you have a
  [`/ship-feature` command](#the-ship-feature-command).
- **Stop job** stops a background job that is still working or blocked (or
  running a turn after it was woken again), after
  you confirm, and moves it to Done. Its conversation is kept: attach to
  resume it.
- **Send message** opens a message box in the row: type, then press Enter or
  **Send** (Shift+Enter adds a line, Escape closes the box and keeps the
  text). The message becomes the chat's next prompt, run in the background,
  and the row leaves Done if it was there. It is offered on:
  - a background job's row. The job continues under the same id, with its
    name and permission mode. Claude Code has no command that sends to a
    running job, so the dashboard stops it first (`claude stop`) and then
    wakes it with `claude --bg --resume <session id>`. If the job is still
    working, the box says so: sending ends its current turn, and a prompt it
    waits on is dropped. Nothing asks again. A job that started working
    after the row last showed it idle gets nothing, and a warning says to
    send again.
  - a chat that no process runs. It continues in the background with
    `claude --bg --resume <session id>` and is a background job from then on:
    its row attaches, and you can message or stop it.

  A chat that is running (open in the chat panel, a terminal or another
  window) has no message box: nothing outside it can type into it.

- **Done** moves it to the Done section; **Reopen** brings it back. A done
  conversation reopens by itself when it is running and shows new activity
  after you marked it. Done also ends what this window can end cleanly: a
  background job that **Stop job** would stop is stopped (`claude stop`),
  and a chat running in a terminal tab of this window has its terminal
  closed. Their conversations are kept: attach or resume to continue. A chat
  running anywhere else (another terminal or window, or the chat panel) is
  only marked. Done asks first only while a turn is running (working, or
  waiting on a permission prompt or question); the button's tooltip says
  what it will stop.
- **Snooze** hides it until a time you pick (1 hour, 4 hours, tomorrow or next
  week at 09:00); **Wake** ends the snooze early.
- **Pin** keeps it in the Pinned section at the top; **Unpin** returns it to
  its section.

There is no "Scheduled" count: Claude Code's scheduled tasks are not available
through any documented local interface.

### The ship-feature command

`/ship-feature` is not part of Claude Code or of this extension: it is a command
you write yourself. The two buttons that use it stay hidden until it exists as
`commands/ship-feature.md` or `skills/ship-feature/SKILL.md`, in `~/.claude` or
in the project's `.claude`. It gets the plan file's path as its argument and
runs in the mode set by `background.permissionMode` (auto by default; see
[Settings](#settings)), so it decides what shipping means: for example,
make a worktree and branch, implement the plan, run the checks and open a pull
request.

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
  `/ship-feature <plan file>` in the `background.permissionMode` mode. Once that job has started, it answers the
  chat's plan prompt so the chat does not implement the plan too: Claude is
  told the plan went to a background job and stops ("Rejected Claude's plan"
  in the chat). The plan's tabs close and the chat moves to Done, with the
  job's row in its place. If the job does not start, or a job of the same name is already running, the
  prompt is left as it was. Shown for chats that are not background sessions
  themselves, with `history.enabled` on (it finds the plan file there), when
  you have a [`/ship-feature` command](#the-ship-feature-command).
- **Open Plan** brings Claude Code's own plan tab to the front, where you can
  comment on the plan. When that tab is not open (for example, a chat in the
  terminal), it opens the plan file in VS Code's Markdown preview instead.

Claude Code's plan tab is found by its title (the plan's `# heading`). When two
waiting plans share a title, the dashboard leaves both tabs alone. To not
approve a plan, or to give feedback, answer it in the chat.

A row waiting on a question (`AskUserQuestion`) shows each question with its
options and their descriptions as buttons:

- **One question with one pick** is answered by clicking the option.
- **Several questions, or one that takes more than one pick,** let you pick
  first; **Answer** sends them all once every question has a pick.
- **Answer in Chat** opens the chat, for an answer in your own words: the
  dashboard only sends options Claude offered.

A question whose options have previews, or with more text than fits a row
(about 4,000 characters), is shown read only and answered in the chat.

Each click answers the very prompt it was shown for: if that prompt was
answered in the chat or replaced meanwhile, nothing is answered and a message
says so.

The dashboard never adds a permission rule: there is no "always allow" here.
The only mode change is an approved plan's switch to accept edits, for that
chat only. Claude Code still shows its own prompt in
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
- **For each permission prompt, plan and question**, in every Claude Code session on this machine,
  Claude Code runs the hook with `node`. It offers the prompt to each VS Code
  window that shows the dashboard (or keeps it current with `pollWhenHidden`),
  over a Unix socket in `~/.cache/agent-situation-room/approvals`. The hook
  connects only if that folder is yours alone (no group or other access), and
  accepts an answer only when it is signed with the key (readable only by
  you), so a program that just listens in that folder cannot answer.
- **It fails safe.** With no window listening, or on any error, the hook gives
  no answer and exits at once, and the prompt stays as Claude Code shows it.
  The hook prints only `allow` or `deny`, never changed input or permission
  rules. Claude Code requires two exceptions. Approving a plan: the hook
  sends back its own copy of the plan unchanged and sets accept-edits mode for
  that session. Answering a question: it sends back its own copy of the
  questions with the picked options as the answers. Shipping a plan in the
  background denies it with a fixed message and stops the chat (`interrupt`).
  A window only ever sends the decision, or the numbers of the picked options.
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

## Settings

| Setting                                        | Default  | Notes                                                                                                                                                                |
| ---------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentSituationRoom.claudePath`                | `claude` | User (machine) setting only. Workspace values are ignored, so a repository cannot choose what runs.                                                                  |
| `agentSituationRoom.pollIntervalSeconds`       | `15`     | Refresh interval while visible (2–300).                                                                                                                              |
| `agentSituationRoom.pollWhenHidden`            | `false`  | Refresh every 30 s while hidden so the badge stays current.                                                                                                          |
| `agentSituationRoom.contextWindowTokens`       | `200000` | The window the context gauge measures against. Transcripts do not record it: set `1000000` for 1M-context models.                                                    |
| `agentSituationRoom.historyDays`               | `7`      | How long ended conversations stay listed.                                                                                                                            |
| `agentSituationRoom.history.enabled`           | `true`   | Show conversation titles and list recent conversations from transcript files (see below). User (machine) setting only.                                               |
| `agentSituationRoom.background.permissionMode` | `auto`   | The mode background plan jobs start in: `auto`, `acceptEdits`, `dontAsk` or `bypassPermissions`. User (machine) setting only, so a repository cannot turn on bypass. |

**Background job mode.** A job keeps its mode for its whole life, including
when **Send message…** wakes it. With `bypassPermissions`, the confirmation
before each run says so and its button reads **Run with Bypass
Permissions**. Nobody watches a background job, so nothing reviews its
commands: set it only where jobs run somewhere they cannot harm, such as a
container or VM. With `acceptEdits`, other tools wait for a permission
prompt, which [dashboard approvals](#dashboard-approvals) can answer.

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
- the permission mode as of its last prompt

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

## Feedback and source

Report issues and read the source on
[GitHub](https://github.com/valuecodes/agent-situation-room). MIT licensed.
