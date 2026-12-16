# Daily Todo Kanban

**Version 1.5.8** · Requires SiYuan 3.8.3 or later (desktop / browser desktop / mobile app)

Gathers the native task checkboxes scattered across your daily notes into one
kanban board. Tasks stay `- [ ]` list items in their daily notes; descriptions
and updates are ordinary child paragraphs, so the documents remain readable
without the plugin.

> Install: **Settings → Marketplace → Plugins**, search for **Daily Todo Kanban**, install and enable it; choose your daily-note notebook in the plugin settings on first use.
>
> **Open it**: after enabling, click the **Daily Todo Kanban** icon at the right end of the top bar; or search **Open task kanban** in the command palette (Alt+Shift+P; Option+Shift+P on macOS).

## Mobile app (Android / iOS)

The plugin also runs in the SiYuan mobile app. Install it from the mobile plugin marketplace and enable it; the **Daily Todo Kanban** entry appears in the main menu's plugin section and opens a full-screen board.

- **Three layouts**: the grouped view (default) lists the meeting group, then To do / In progress / Done / Cancelled with month subheadings inside a status; the paged view swipes between the same groups; the timeline lists tasks and meetings by date. The top-right button cycles through the three layouts and the choice is remembered on the device.
- **Touch actions**: tap a card for details, tap the circle to complete or restore, long-press a card to move it to another status or edit its dates, and use the floating + button to create a task.
- **Recent completions and month groups**: the Done group starts with the "Recently completed" pinned area for the last 7 days; other completed tasks fold by start month.
- **Meetings**: the meeting group keeps the sync status line and the "Sync now" action; the "Meeting history" entry (shown when a calendar is configured) sits next to the group title — at the top of the meeting page in the paged layout and at the top of the timeline layout.
- **Platform limits**: reminders only appear in-app while the app is open, system notifications are unavailable, and there is no background sync — the board syncs when you open it. Export opens the system save/share panel; when that bridge is unavailable, the Markdown is copied to the clipboard instead.

## Core features

- **Four-column board + meeting column**: To do / In progress / Done / Cancelled; drag cards or tick the circle to change status; the Cancelled column folds into a narrow bin by default. With a calendar configured, a meeting column on the left shows today's and upcoming meetings, today's and past pending notes, and the "Meeting history" entry.
- **Meeting calendar (CalDAV, read-only sync)**: meetings are synced read-only into the meeting column and the daily note of their date (configurable sync window: past N days + future N days, default 7 / 0). DingTalk: enter `https://calendar.dingtalk.com/dav/<CalDAV username>/primary/` — a bare domain or `/dav` is completed automatically and the trailing `/primary/` is required; other services: their CalDAV URL. Account credentials stay on this machine. Meeting records live in the daily notes: write conclusions and action items, convert action items to tasks, and record conclusions even before a meeting starts.
- **Meeting history**: the "Meeting history" entry in the meeting column header opens any past meeting recorded in the daily notes, not limited to the sync window: date groups newest first, title search, 20 meetings per page with "Load more", and badges for pending / recorded / cancelled / removed. Open an entry in the same meeting detail to add or edit its conclusion; the badge and the pending list update right away. The index is read on demand only when the panel opens, and today's and historical pending logic and counts are unchanged.
- **Markdown-rich descriptions and progress**: task descriptions and progress entries use a Markdown editor with a 7-button toolbar (heading / bold / italic / bullet list / ordered list / link / image); images can be uploaded, pasted or dragged into the body and opened in a lightbox, and you can switch between Edit and Preview. Descriptions are saved explicitly with an unsaved-changes prompt on leave; completed and cancelled tasks render descriptions and progress read-only; legacy descriptions, legacy progress entries and automatic updates remain fully compatible.
- **Task details**: title, description, start/end dates, status, priority, reminder and 0–100 progress; status or progress changes append automatic updates, with newest-first / oldest-first ordering; card previews show plain text without syntax and the first 3 images.
- **Progress drives status**: 100% completes the task; below 100% returns to In progress; completed tasks can still be dragged back.
- **Recently completed pinned area**: the Done column starts with a "Recently completed · last 7 days" area (expanded by default, collapsible), ordered by completion time and labelled "Today 10:30 / Yesterday 18:20 / Dec 14". Completing a task in any way auto-expands the area, pins the card with a 3-second highlight and scrolls it into view, with undo; it never duplicates the month groups; legacy data falls back to its original completion date without migration.
- **Month groups and column display**: Done and Cancelled are grouped by start month and collapsed by default; click a month header to expand. To do and In progress switch between flat, priority-grouped, start-date-grouped and due-date-grouped display, remembered per column and shared with the mobile layouts.
- **Timeline view**: tasks and meetings plotted on a serpentine timeline by date, with same-day tasks grouped and expandable; a year index for quick jumps, plus all / today / this week / overdue filters and a Today button.
- **Document-native storage**: tasks live in the daily note of their start date; searchable, exportable, no private database.
- **Quick create**: the new-task dialog focuses the title; set description, start/end dates, reminder and priority; the task is written to the daily note of its start date.
- **Due reminders**: a reminder bell on kanban cards, the cross-day strip and timeline cards until the task is opened; system notifications on desktop.
- **One-click export**: all tasks or a year-month range as a self-contained zip — the Markdown, a static HTML share page you can double-click, and every referenced image or file under `assets/`. Choose the update order and whether automatic updates are included; missing files are listed inside the zip instead of stopping the export. With no referenced files it stays a single Markdown file.
- **Cross-day strip**: tasks covering the day appear above the editor; toggling a checkbox writes back to the source note.
- **Monthly aggregation**: **Open this month's note** embeds every daily note of the month into the parent document.
- **Filters and search**: today / this week / overdue, priority, title search; Chinese and English UI.

## Screenshots

The screenshots show the English UI; a Chinese interface is also available.

Four-column board and meeting column: the meeting column shows today's and upcoming meetings, pending notes and the Meeting history entry; the Done column starts with the Recently completed area for the last 7 days.

![Board and meeting column](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/kanban-board.png)

Meeting history: browse every past meeting newest first with title search, status badges and load more; open an entry to add or edit its conclusion.

![Meeting history](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/meeting-history.png)

Task details: Markdown-rich description and progress with a toolbar, embedded images and thumbnails, explicit save and Edit / Preview.

![Task details](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/task-detail.png)

Meeting details: conclusions use the same Markdown editor with images and Edit / Preview; action items can be converted to tasks.

![Meeting details](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/meeting-conclusion.png)

Timeline view: tasks and meetings by date, same-day tasks grouped, year index on the right.

![Timeline view](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/timeline-view.png)

One-click export: all tasks or a year-month range as Markdown, an HTML share page and attachments.

![Export dialog](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/export-dialog.png)

New task dialog: the title is focused on open; set description, dates, reminder and priority.

![New task dialog](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/create-task.png)

Native tasks in a daily note, the cross-day strip and a meeting record.

![Cross-day task strip](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/en/daily-note-strip.png)

## Version history

| Version | Date | Highlights |
| --- | --- | --- |
| 1.5.8 | 2026-12-16 | Timeline: today always has a node — when no task or meeting falls on today, the timeline still shows a today node with a hollow red dot and a light dashed placeholder card ("No tasks today", not clickable), on desktop (only when the period filter includes today) and on mobile; an all-empty timeline shows just the today node, the Today button jumps to and highlights it, and the counts follow the displayed nodes. Done column: at most four rows by default (Recently completed + the two newest month groups + a "Load all date groups" entry showing how many are hidden); loading all shows every month group in place, all collapsed; expanding a group scrolls its cards in a window inside the column while the next two groups stay pinned at the bottom (clickable to switch); a newly completed task still auto-expands the recent area with a highlight and undo restores the previous expansion; filters recalculate rows and the entry; mobile and the cancelled column are unchanged |
| 1.5.7 | 2026-12-16 | The three task-detail action buttons stay pinned at the bottom and no longer cover content or progress notes (the detail body scrolls in its own region, and read-only previews size to their content); a new update reminder next to the settings gear shows "Update to vX.Y.Z" when the SiYuan marketplace has a newer version, updates in one click with auto-reload and retry on failure |
| 1.5.6 | 2026-12-16 | Timeline view fix: node cards count padding and borders inside their column width, so adjacent cards no longer overlap, and the number of nodes per row adapts to the board width (reflow on window resize or sidebar toggle, with the spine, dots and year index kept in sync); the Meeting history entry becomes a quiet pill in the meeting column header row 1 on the right, matching the column-view button, and the same 28px pill across the three mobile layouts; README images (zh/en) now use absolute jsDelivr URLs pinned to the release tag so the bazaar plugin details still show screenshots and the reward QR on restricted networks |
| 1.5.5 | 2026-12-16 | New Meeting history: the entry in the meeting column header (and in the three mobile layouts) opens any past meeting recorded in the daily notes, not limited to the sync window; date groups newest first, title search across pages, 20 meetings per page with load more, pending / recorded / cancelled / removed badges; open an entry in the existing meeting detail and the badge and pending counts update right away after saving or clearing; the index is queried on demand when the panel opens and released on close; follows the enabled-account and selected-calendar filter; Chinese and English READMEs refreshed with matching-language screenshots |
| 1.5.4 | 2026-12-15 | Meeting conclusions are editable at any time (upcoming meetings too) and become a Markdown rich-text editor with image upload, paste and drag plus preview; task descriptions and progress entries get the same Markdown editor with explicit save, embedded images, legacy-format compatibility and updated exports; the done column gains a "Recently completed" pinned area for the last 7 days with a 3-second "just completed" highlight, auto-expand, scroll-into-view and undo (desktop and mobile) |
| 1.5.3 | 2026-12-14 | Settings entry on the filter bar as a gear button (desktop and mobile header share the same cog); task/meeting detail drawers start below SiYuan's tab bar, so on Windows the close button no longer overlaps the window/tab controls, and meeting detail closes with the same Close text button as task detail; meeting-column date group headings use the primary text colour while the count stays secondary; todo and doing columns switch between flat, priority-grouped, start-date-grouped and due-date-grouped display, remembered per column and shared with the mobile layouts |
| 1.5.2 | 2026-12-12 | Configurable calendar sync window (past N days + future N days, 0–90, defaults 7/0) with future meetings written to daily notes and shown in the meeting column; meetings now appear in the timeline (desktop shows meetings before tasks per day; mobile gains a third timeline layout cycling through grouped/paged/timeline); meetings are no longer duplicated when insertion fails midway |

## WeChat support

If this plugin helps you, you can scan the QR code to support the author.

![WeChat reward QR](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.8/images/wechat-reward.png)

## License

This project is licensed under **GPL-3.0-only**. See [LICENSE](LICENSE). You may use, modify and redistribute it; derivative works must also be released under GPL-3.0.
