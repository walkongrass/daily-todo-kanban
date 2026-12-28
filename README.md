# Daily Todo Kanban

**Version 1.7.4** · Requires SiYuan 3.8.3 or later (desktop / browser desktop / mobile app)

Gathers the native task checkboxes scattered across your daily notes into one
kanban board. Tasks stay `- [ ]` list items in their daily notes; descriptions
and updates are ordinary child paragraphs, so the documents remain readable
without the plugin.

> Install: **Settings → Marketplace → Plugins**, search for **Daily Todo Kanban**, install and enable it; choose your daily-note notebook in the plugin settings on first use.
>
> **Open it**: after enabling, click the **Daily Todo Kanban** icon at the right end of the top bar; or search **Open task kanban** in the command palette (Alt+Shift+P; Option+Shift+P on macOS).

## Features

- **Four-column board + meeting column**: To do / In progress / Done / Cancelled; drag cards or tick the circle to change status; the Cancelled column folds into a narrow bin by default; with a calendar configured, a meeting column on the left shows today's and upcoming meetings and today's / past pending notes.
- **Meeting calendar (CalDAV, read-only sync)**: meetings are synced read-only into the meeting column and the daily note of their date, with a configurable sync window (past N days + future N days); DingTalk: `https://calendar.dingtalk.com/dav/<CalDAV username>/primary/`, other services: their CalDAV URL; credentials stay on this machine. Meeting records live in the daily notes: write conclusions and action items, and convert action items to tasks.
- **Meeting history**: the entry in the meeting column header opens any past meeting recorded in the daily notes, not limited to the sync window — date groups newest first, title search, 20 meetings per page with Load more, and opening an entry to add or edit its conclusion.
- **Task details + Markdown-rich text**: title, description, start/end dates, status, priority, reminder and 0–100 progress; descriptions and progress use a Markdown editor with a toolbar, images (upload / paste / drag) and Edit / Preview.
- **Progress drives status**: 100% completes the task; below 100% returns to In progress; completed tasks can still be dragged back.
- **Recently completed (collapsed by default)**: the "Recently completed · last 7 days" area at the top of the Done column is ordered by completion time and starts collapsed to a single header row with the count; click the header to expand or collapse it (the mobile app does the same). Completing a task no longer expands or scrolls it — only the count flashes; if you already expanded it in this session, the new card still scrolls into view with a highlight. Undo is available.
- **Month groups and column display**: Done and Cancelled are grouped by start month and collapsed by default; To do and In progress switch between flat, priority, start-date and due-date grouping, remembered per column.
- **Timeline view**: tasks and meetings plotted by start date on a serpentine timeline, with same-day tasks grouped; a year index on the right; all / today / this week / overdue filters and a Today button.
- **Document-native storage**: tasks live in the daily note of their start date; searchable, exportable, no private database.
- **Calendar date picker**: date and time pickers in the new-task dialog, task details and the mobile date editor use an in-plugin calendar popover — Monday-first week header, bold Saturdays and red Sundays, Chinese statutory holidays marked with an "Off" badge and the short festival name, make-up workdays marked "Work" (built-in 2025–2027 State Council schedule, works offline; other years mark weekends only); Today / Clear, arrow keys and PageUp/PageDown, and a start-date floor on the custom reminder date.
- **Quick create**: the new-task dialog focuses the title; set description, start/end dates, reminder and priority. While the private-tasks master switch is on, the dialog also has a "Private task" checkbox (unchecked by default): a task created with it checked is shown locked right away (title masked; unlocking needs the privacy password).
- **Due reminders**: a reminder bell on kanban cards, the cross-day strip and timeline cards until the task is opened; system notifications on desktop.
- **Private tasks (an interface-level privacy lock)**: a "Private tasks" master switch in the plugin settings (off by default). When on, check "Private task" in the new-task dialog to create a task already locked, or mark an existing task private from its details — one click applies it right away, with no confirmation prompt every time (removing the mark still asks). While locked, cards / the timeline / the cross-day strip / the mobile move sheet show only a 🔒, the masked title (the middle is masked; the start and end stay visible) and dates — description, progress, images and logs are neither rendered nor loaded; clicking a locked task asks to unlock first. Whenever private tasks exist, the toolbar (next to the settings gear; same slot in the mobile header) keeps an unlock button: "🔒 Unlock" while locked and "Unlocked · Lock now" while unlocked. One unlock covers every private task in this panel session, and "Lock now" re-locks everything at once; exports and due-reminder notifications always use the masked title.
- **System verification unlock (Windows Hello / Touch ID)**: the system-verification row is always shown in the settings — when supported on this device, "Enable system verification" prompts the system dialog first and only takes effect once it passes (and can be turned off again at any time); when unsupported (no Windows Hello / Touch ID set up, or on mobile) it is greyed out with an explanation. With system verification enabled and available, the toolbar "🔒 Unlock" prompts the system dialog directly and unlocks once it passes (no password dialog); cancelled or unavailable falls back to the unlock dialog, and the password always remains the fallback. System verification stays usable during the 30-second password cooldown (5 wrong attempts), and cancelling / failing it never counts as a wrong password. Verification is performed by the operating system: the plugin never touches or stores fingerprint / face templates or public keys — it only keeps an OS-encrypted (DPAPI / Keychain) "enabled" marker in the local `privacy.json`, which is not synced or exported and becomes invalid after changing devices / system accounts or removing system verification; the settings row then lets you enable it again. System verification is not available on mobile yet — the password is used there.
- **One-click export**: all tasks or a year-month range as a self-contained zip — the Markdown, a static HTML share page you can double-click, and attachments under `assets/`; choose the update order and whether automatic updates are included.
- **Cross-day strip and monthly aggregation**: tasks covering the day appear above the editor; toggling a checkbox writes back to the source note; **Open this month's note** embeds every daily note of the month into the parent document.
- **Filters and search**: today / this week / overdue, priority, title search; Chinese and English UI.

> **Privacy boundary**: private tasks are only hidden in the plugin UI (interface-level masking, not encryption) — descriptions, updates and the real titles stay in plain text in the SiYuan daily notes, visible in the note editor, SiYuan's full-text search, sync / backups, local `.sy` files, history, other plugins and monthly-note embeds; versions 1.5.11 and earlier do not hide them either. A forgotten password cannot be recovered, only reset (clears the password and every private mark; task data is untouched). Plugin exports (Markdown / HTML / zip) contain only the masked title, dates / status / priority and "🔒 Private task — content not exported" for private tasks, and their images are not packaged. System verification unlock is performed by the operating system (Windows Hello / Touch ID): the plugin never touches or stores fingerprint / face templates or public keys; it only stores an OS-encrypted "enabled" binding marker locally (not synced or exported; invalid after changing devices or removing system verification, so it must be enabled again); anyone who can pass system verification is someone already signed in to the system account on this device.

## Mobile app (Android / iOS)

Install it from the mobile plugin marketplace and enable it; the **Daily Todo Kanban** entry appears in the main menu's plugin section and opens a full-screen board.

- **Three layouts**: grouped (default), paged and timeline; the top-right button cycles through them and the choice is remembered on the device.
- **Touch actions**: tap a card for details; tap the circle to complete or restore; long-press a card to move it to another status or edit its dates; the floating + button creates a task.
- **Meetings and meeting history**: the meeting group keeps the sync status line and "Sync now"; the "Meeting history" entry sits next to the group title.
- **Platform limits**: reminders only appear in-app while the app is open, system notifications are unavailable, and there is no background sync — the board syncs when you open it.

## Screenshots

The screenshots show the English UI; a Chinese interface is also available.

Four-column board and meeting column: today's and upcoming meetings, pending notes, the Meeting history entry, and the Recently completed area in the Done column.

![Board and meeting column](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/kanban-board.png)

Meeting history: browse past meetings newest first with title search, status badges and load more.

![Meeting history](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/meeting-history.png)

Task details: Markdown-rich description and progress with a toolbar, embedded images and Edit / Preview.

![Task details](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/task-detail.png)

Meeting details: conclusions use the same Markdown editor; action items can be converted to tasks.

![Meeting details](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/meeting-conclusion.png)

Timeline view: tasks and meetings by date, same-day tasks grouped, year index on the right.

![Timeline view](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/timeline-view.png)

One-click export: all tasks or a year-month range as Markdown, an HTML share page and attachments.

![Export dialog](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/export-dialog.png)

New task dialog: the title is focused on open; set description, dates, reminder and priority.

![New task dialog](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/create-task.png)

Native tasks in a daily note, the cross-day strip and a meeting record.

![Cross-day task strip](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/en/daily-note-strip.png)

## Releases

See [Releases](https://github.com/walkongrass/daily-todo-kanban/releases) for the notes of every version.

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.7.4/images/wechat-reward.png)

## License

This project is licensed under **GPL-3.0-only**. See [LICENSE](LICENSE). You may use, modify and redistribute it; derivative works must also be released under GPL-3.0.
