# Agent Situation Room

A local VS Code dashboard for your coding agent conversations. It lists every
Claude Code conversation it can find, with its project, last activity and
status, and an **Open Chat** button that jumps back to the native Claude Code
chat tab.

It is a situation room, not a replacement: questions, permission prompts and
all coding work stay in the original Claude Code chat. Claude Code is the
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

| Section     | What is in it                                                                                                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pinned**  | Conversations you pinned, whatever their state.                                                                                                                                                |
| **Active**  | Your inbox: waiting for approval, waiting for an answer, finished and ready for review, or stopped running without being marked done (including recent conversations from transcript history). |
| **Working** | Agents working right now.                                                                                                                                                                      |
| **Snoozed** | Conversations you postponed. They come back when the snooze ends, or as soon as they ask for you.                                                                                              |
| **Done**    | Only what you marked **Done**. Collapsed by default.                                                                                                                                           |

Within a section, the most recent activity comes first, so when an agent
finishes or asks for something it moves from **Working** to the top of
**Active**. The activity bar badge counts **Active** (kept current while the
view is hidden only with `pollWhenHidden`).

Tiles and section headers show the group: orange for Active, green for
Working, purple for Snoozed and gray for Done. Each row shows its own status,
by urgency: red for permission, orange for a question, blue for ready for
review, green for working, gray for done or unknown. The dot's shape does not
rely on color: filled when Claude is blocked on you or working, a hollow ring
when nothing needs you right now.

Each conversation has a status:

| Status                  | Meaning                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| Permission required     | The session is waiting on a permission prompt.                                                           |
| Question asked          | The session is waiting for your input, or a background session is blocked on you.                        |
| Idle / ready for review | The session's turn has finished, or a background task finished.                                          |
| In progress             | Claude is working.                                                                                       |
| Done                    | You marked it done. Nothing is marked done automatically.                                                |
| Unknown                 | No reliable status: the process is not running, live status is unavailable, or a reason is unrecognised. |

Actions on each conversation:

- **Done** moves it to the Done section; **Reopen** brings it back. A done
  conversation reopens by itself when it is running and shows new activity
  after you marked it.
- **Snooze** hides it until a time you pick (1 hour, 4 hours, tomorrow or next
  week at 09:00); **Wake** ends the snooze early.
- **Pin** keeps it at the top; **Unpin** returns it to its section.

There is no "Scheduled" count: Claude Code's scheduled tasks are not available
through any documented local interface.

## How it works

Only documented Claude Code interfaces are used:

- **Live status:** `claude agents --json --all` (Agent View, see
  [code.claude.com/docs/en/agent-view](https://code.claude.com/docs/en/agent-view)).
  It lists running sessions, including those in the VS Code extension, with
  `status` (`busy` / `waiting` / `idle`) and `waitingFor`. It runs within
  about two seconds whenever a transcript file changes (Claude Code writes to
  it when a reply finishes, a prompt or question appears, or a tool runs; the
  extension only watches for the change, it does not read the file for this),
  when the dashboard is shown, and every 15 seconds as a fallback. While the
  dashboard is hidden it does not run, unless `pollWhenHidden` is on.
- **Open Chat:** the Claude Code extension's URI handler
  `vscode://anthropic.claude-code/open?session=<id>`
  ([docs](https://code.claude.com/docs/en/vs-code)). It focuses the tab if the
  conversation is open, otherwise resumes it.
- **Close on Done** (the one exception to documented interfaces): Claude Code
  cannot close a chat, so with `closeChatOnDone` on, **Done** closes the chat
  tab through VS Code's tab API. VS Code tabs carry no session ID, so a tab is
  recognised as a Claude Code chat by its webview type (`claudeVSCodePanel`)
  and matched by its label, which Claude Code sets to the title (cut to 24
  characters plus `…` past 25). See [Limitations](#limitations).
- **Last activity:** the modification time of the session's transcript at its
  documented path, `~/.claude/projects/<project>/<session-id>.jsonl`.
- **Titles and history:** a small, capped part of those transcripts (see
  [Settings](#settings)). Turn `history.enabled` off to never read transcript
  content.

The extension stores only two things, in VS Code's extension state on this
machine: your completion marks, and the ID, title, folder and last-seen time of
sessions it has seen running (kept for `historyDays`). There are no network
connections, no telemetry and no hooks, and it never reads Claude Code
settings or credentials, or changes them.

## Install

Requirements: VS Code 1.100+, the Claude Code extension, and the `claude` CLI
(a version with `claude agents`, e.g. 2.1.318+) on the extension host's PATH.

```bash
pnpm install
pnpm --filter agent-situation-room package
code --install-extension apps/vscode-extension/dist/agent-situation-room.vsix
```

Reload VS Code and open **Agent Situation Room** from the activity bar.

In a Remote SSH (or WSL) window, run `code --install-extension` from that
window's terminal so it installs on the remote host, next to `claude` and
`~/.claude`.

## Settings

| Setting                                  | Default  | Notes                                                                                                                  |
| ---------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `agentSituationRoom.claudePath`          | `claude` | User (machine) setting only. Workspace values are ignored, so a repository cannot choose what runs.                    |
| `agentSituationRoom.pollIntervalSeconds` | `15`     | Refresh interval while visible (2–300).                                                                                |
| `agentSituationRoom.pollWhenHidden`      | `false`  | Refresh every 30 s while hidden so the badge stays current.                                                            |
| `agentSituationRoom.closeChatOnDone`     | `true`   | **Done** also closes the conversation's chat tab in this window when it can be identified (see Limitations).           |
| `agentSituationRoom.historyDays`         | `7`      | How long ended conversations stay listed.                                                                              |
| `agentSituationRoom.history.enabled`     | `true`   | Show conversation titles and list recent conversations from transcript files (see below). User (machine) setting only. |

**Conversation titles.** `claude agents` only reports a default name such as
`my-app-3f` (folder name plus a short suffix). The titles you see on Claude
Code's tabs live inside each conversation's transcript. With
`history.enabled` on (the default), the extension reads them from there and
shows them instead of the default name. A name you set yourself (`/rename` or
`claude -n`) is kept.

`history.enabled` also lists transcripts modified within `historyDays`, so
conversations it never saw running show up too (as **Unknown**, in **Active**
until you mark them **Done**), so none are missed.

For both, it reads at most the first and last 16 KB of a transcript, with at
most 1 MB of new reads per refresh, and re-reads a file only when it has
changed. It keeps only a title and project folder, skips symbolic links and
never reads outside `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`).
With `history.enabled` off, transcripts are only `stat`ed, never read, and
you see the default names.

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
an Extension Development Host. Manual checks:

1. Send a prompt in a Claude Code chat: the row shows **In progress**, then
   **Idle / ready for review**.
2. Ask for a command that needs approval: **Permission required** and a badge.
3. Have Claude ask you a question: **Question asked**.
4. **Open Chat** focuses an open tab and resumes a closed one.
5. **Done**, then send a new prompt: the row reopens.
6. **Open Chat**, rename the tab, then **Done**: the tab closes. With two
   chats of the same title open from Claude Code itself, **Done** closes
   neither. **Done** on a running chat leaves it open. Check again after a
   Claude Code update: the tab's webview type and label are not a documented
   interface.
7. A session from another folder shows **Open Project**.
8. Set `claudePath` to a bad path in user settings: a warning appears and rows
   show **Unknown**.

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
  new, empty chat). Other folders get **Open Project** instead: it opens the
  folder's window (or switches to it if it is already open) and the chat
  opens there. To get the chat across, the extension writes a small note file
  in its storage folder (valid for 2 minutes); every window watches for it,
  and the one with that folder opens the chat once it has focus. A session
  without a transcript yet (no message sent) cannot be opened, and says so.
- **Close on Done closes a tab only when it is sure which one.** Status is
  read again first, and a running chat (or an unreadable status) is left
  open. Then it closes the tab that opened or gained focus, with the chat's
  label, within 5 seconds of **Open Chat** (still recognised after a rename,
  until the window reloads or the tab moves to another group; a chat whose
  tab was already focused is not tracked). Otherwise it
  closes the only chat tab with the conversation's label, and only when no
  other listed conversation would get the same label. Chats in the Claude
  sidebar or in other windows are never closed. If a Claude Code update
  changes the chat's webview type or label, nothing closes.
- **Starts with VS Code.** To watch for that note, the extension activates in
  every window at startup. It does nothing else there (no CLI runs, no
  polling) until you open the dashboard.
- **Transcript content is internal to Claude Code.** Titles and history
  folders are best effort and can disappear after a Claude Code update; the
  default name or session ID is shown instead. Default names are recognised by
  their `folder-xx` shape, so a name you chose that looks exactly like that is
  replaced too.
- **Near real time, not instant.** Updates follow transcript changes, at most
  one refresh every two seconds, and each refresh runs the `claude` CLI (about
  a second). A state change that writes nothing to the transcript shows up at
  the next 15-second fallback refresh.
- **`CLAUDE_CONFIG_DIR`** is read from the VS Code extension host's
  environment. If Claude Code runs with a different value, set it for VS Code
  too.
- **Remote SSH** is designed for (the extension runs on the remote host) but not
  yet tested end to end.
- The `.vsix` is unsigned and meant for local installation only.
