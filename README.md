# Daily Todo Kanban

**Version 1.5.4** · Requires SiYuan 3.8.3 or later (desktop / browser desktop / mobile app)

Gathers the native task checkboxes scattered across your daily notes into one
kanban board. Tasks stay `- [ ]` list items in their daily notes; descriptions
and updates are ordinary child paragraphs, so the documents remain readable
without the plugin.

> Install: **Settings → Marketplace → Plugins**, search for **Daily Todo Kanban**, install and enable it; choose your daily-note notebook in the plugin settings on first use.
>
> **Open it**: after enabling, click the **Daily Todo Kanban** icon at the right end of the top bar; or search **Open task kanban** in the command palette (Alt+Shift+P; Option+Shift+P on macOS).

## Mobile app (Android / iOS)

The plugin also runs in the SiYuan mobile app. Install it from the mobile plugin marketplace and enable it; the **Daily Todo Kanban** entry appears in the main menu's plugin section and opens a full-screen board.

- **Two layouts**: the grouped view (default) lists the meeting group, then To do / In progress / Done / Cancelled with month subheadings inside a status; the paged view swipes between the same groups. The choice is remembered on the device.
- **Touch actions**: tap a card for details, tap the circle to complete or restore, long-press a card to move it to another status or edit its dates, and use the floating + button to create a task.
- **Meetings**: the meeting group keeps the sync status line and the "Sync now" action.
- **Platform limits**: reminders only appear in-app while the app is open, system notifications are unavailable, and there is no background sync — the board syncs when you open it. Export opens the system save/share panel; when that bridge is unavailable, the Markdown is copied to the clipboard instead.

## Core features

- **Four-column board**: To do / In progress / Done / Cancelled; drag cards to change status.
- **Timeline view**: tasks plotted by start date on a serpentine timeline, with same-day tasks grouped and expandable; a year index for quick jumps, plus all / today / this week / overdue filters and a Today button.
- **Document-native storage**: tasks live in the daily note of their start date; searchable, exportable, no private database.
- **Task details**: title, description, start/end dates, priority and 0–100 progress; status/progress changes append automatic updates.
- **Progress drives status**: 100% completes the task; below 100% returns to In progress; completed tasks can still be dragged back.
- **Collapsed finished months**: Done and Cancelled are grouped by start month and all collapsed by default; click a month header to expand.
- **Update ordering**: newest-first / oldest-first in the detail drawer, newest first by default.
- **Quick create**: the new-task dialog focuses the title; the task is written to the daily note of its start date.
- **One-click export**: all tasks or a year-month range as a self-contained zip — the Markdown, a static HTML share page you can double-click, and every referenced image or file under `assets/`. Choose the update order and whether automatic updates are included; missing files are listed inside the zip instead of stopping the export. With no referenced files it stays a single Markdown file.
- **Meeting calendar (CalDAV)**: read-only sync of meetings into a dedicated board column and the daily note for their date. DingTalk: enter `https://calendar.dingtalk.com/dav/<CalDAV username>/primary/` — a bare domain or `/dav` is completed automatically and the trailing `/primary/` is required; other services: their CalDAV URL. Account credentials stay on this machine.
- **Cross-day strip**: tasks covering the day appear above the editor; toggling a checkbox writes back to the source note.
- **Monthly aggregation**: **Open this month's note** embeds every daily note of the month into the parent document.
- **Filters and search**: today / this week / overdue, priority, title search; Chinese and English UI.

## Screenshots

The screenshots show the Chinese UI; the plugin also ships an English interface.

Four-column board: drag to change status; filter by overdue, priority or title.

![Four-column task board](images/kanban-board.png)

Timeline view: tasks by start date, same-day tasks grouped, year index on the right.

![Timeline view](images/timeline-view.png)

Task details: dates, priority, progress and update history.

![Task details](images/task-detail.png)

One-click export: all tasks or a year-month range, with update order and automatic-update options.

![Export dialog](images/export-dialog.png)

New task dialog: the title is focused on open, and the task is written to the start date's daily note.

![New task dialog](images/create-task.png)

Native tasks in a daily note and the cross-day strip.

![Cross-day task strip](images/daily-note-strip.png)

## Version history

| Version | Date | Highlights |
| --- | --- | --- |
| 1.5.4 | 2026-12-15 | Meeting conclusions are editable at any time (upcoming meetings too) and become a Markdown rich-text editor with image upload, paste and drag plus preview; task descriptions and progress entries get the same Markdown editor with explicit save, embedded images, legacy-format compatibility and updated exports; the done column gains a "Recently completed" pinned area for the last 7 days with a 3-second "just completed" highlight, auto-expand, scroll-into-view and undo (desktop and mobile) |
| 1.5.3 | 2026-12-14 | Settings entry on the filter bar as a gear button (desktop and mobile header share the same cog); task/meeting detail drawers start below SiYuan's tab bar, so on Windows the close button no longer overlaps the window/tab controls, and meeting detail closes with the same Close text button as task detail; meeting-column date group headings use the primary text colour while the count stays secondary; todo and doing columns switch between flat, priority-grouped, start-date-grouped and due-date-grouped display, remembered per column and shared with the mobile layouts |
| 1.5.2 | 2026-12-12 | Configurable calendar sync window (past N days + future N days, 0–90, defaults 7/0) with future meetings written to daily notes and shown in the meeting column; meetings now appear in the timeline (desktop shows meetings before tasks per day; mobile gains a third timeline layout cycling through grouped/paged/timeline); meetings are no longer duplicated when insertion fails midway |
| 1.5.1 | 2026-12-12 | Historical meetings that still need notes are listed inside the meeting column/group (click a row to fill in), replacing the top pending banner; today's and historical pending counts are labeled separately |
| 1.5.0 | 2026-12-12 | Mobile app support: full-screen board with grouped and paged layouts, touch long-press actions, full-screen details/dialogs and export through the system save/share bridge. Read-only CalDAV meeting sync: today's meetings in a dedicated column, meeting records in daily notes, conclusions and action items (convertible to tasks) |
| 1.4.3 | 2026-12-11 | Export packages images and file attachments with a shareable HTML page; missing files listed |
| 1.4.2 | 2026-12-10 | Due-reminder bell on kanban cards, the cross-day strip and timeline cards until the task is opened; reminder state checked immediately when the board opens |
| 1.4.1 | 2026-12-10 | Description and images separated in task details; card description thumbnails; image-only progress entries; no image cap and separate description/progress counters; minimum input height |
| 1.4.0 | 2026-12-10 | Images in task descriptions and progress (paste/upload, lightbox, delete with undo); image references in Markdown export |
| 1.3.2 | 2026-12-10 | Due reminders with system notifications; reminder decoupled from end date; reminder when creating a task; archived drag no longer expands months |
| 1.3.1 | 2026-12-10 | Title autofocus; collapsed finished months; progress/status linkage; update ordering; Markdown export; concise README and reward QR |
| 1.3.0 | 2026-12-09 | Read-only finished task details; status/progress changes write automatic updates |
| 1.2.1 | 2026-12-08 | Line-leading block Markdown in titles and descriptions |
| 1.2.0 | 2026-12-08 | Timeline view; finished columns grouped by month |
| 1.1.0 | 2026-12-07 | Monthly-note aggregation into the parent document |
| 1.0.0 | 2026-12-07 | First release: four-column board, native tasks, details and cross-day strip |

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](images/wechat-reward.png)

## License

This project is licensed under **GPL-3.0-only**. See [LICENSE](LICENSE). You may use, modify and redistribute it; derivative works must also be released under GPL-3.0.
