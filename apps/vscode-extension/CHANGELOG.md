# Changelog

## Unreleased

- Send message opens a message box in the row instead of an input box at the
  top of VS Code, and sends with no confirmation dialog. The box says when
  sending stops a job's current turn.
- An idle chat can be messaged too: it continues in the background as a job.
- Answer Claude's questions from the dashboard by picking from their options.
  Part of dashboard approvals: if you have them on, this comes with the update.
- Chats in a terminal and attached background jobs open as tabs in the editor
  group that already holds a chat (or the active one), instead of a new
  column each or the bottom terminal panel.
- Done also stops a running background job, and closes the terminal tab of a
  chat running in this window. It asks first only while a turn is running.
- ▶ Run in background is shown only on chats that made a plan in plan mode.
  Before, clicking it on a chat with none made the row vanish and come back.
- A background job that was woken again shows as working, with Stop job,
  instead of "Background task finished".

## 0.1.0

First public preview.

- Sidebar dashboard of Claude Code conversations with live status, a preview
  and a context gauge.
- Open, resume and start chats; pin, snooze, reorder and mark them done.
- Attach to, message and stop background jobs.
- Opt-in dashboard approvals for permission prompts and plans.
