# Daily Todo Kanban

**Version V1.3.0** · Requires SiYuan 3.8.3 or later (desktop, including the browser desktop UI)

A SiYuan plugin that gathers the task checkboxes scattered across your daily
notes into one kanban board. Tasks stay in your documents as native
`- [ ]` list items, so they remain searchable, exportable and readable even
without the plugin.

## Screenshots

The screenshots show the Chinese UI; the plugin also ships an English interface.

### Four-column task board

![Four-column task board](images/kanban-board.png)

All tasks from your daily notes are grouped into **To do / In progress /
Done / Cancelled**. Cards show priority, a description excerpt, a progress
bar, date range and entry count; drag a card to another column to change
its status. Done and Cancelled cards are stacked by the month of their
start date; click a month header to expand or collapse it, with the most
recent month open by default. The same tab switches to a timeline view
that plots tasks by start date, with same-day titles and year markers.

### Task details

![Task details](images/task-detail.png)

Click a card to open the details: the description sits directly under the
title and saves automatically on blur (read-only once the task is done or
cancelled). Set start/end dates, status, priority and 0–100 progress; read
updates (finished tasks cannot add new ones). Status and progress changes
append an automatic update; manual updates are shown by default, with a
toggle to expand all. Open the source daily note; detach the task from
management; or delete it.

### Native tasks and the cross-day strip

![Native tasks and cross-day strip](images/daily-note-strip.png)

Tasks remain native task list items in the daily note, with readable child
paragraphs for the description and updates. Tasks spanning the current day
appear in a virtual cross-day strip above the editor; the strip itself does
not copy content into other notes. Its checkbox updates the task in its own
daily note (and may move the task to today's note when completed early);
click the title or ↗ to open the source note. Use the arrow at the top-right
to collapse or expand the strip.

### New task dialog

![New task dialog](images/create-task.png)

Enter a title, an optional multi-line description, start/end dates and a
priority. The task is appended to the daily note of its start date.

## Features

- A kanban tab with four columns; drag cards between columns to change status.
- Tasks live in the daily note of their start date as native task list items.
- Start/end dates, priority (P0/P1/P2, renameable in settings) and timestamped updates.
- Automatic updates on status/progress changes; manual updates shown by default with an expand-all toggle.
- Optional multi-line description, manual 0–100 progress and progress bars.
- A virtual cross-day strip above daily notes, listing tasks that span the day.
- Monthly-note aggregation: the parent document above the daily notes (e.g. `/daily note/2026/12`) embeds every daily note of that month; open it with the **Open this month's note** command.
- Adopt existing checkbox list items with a command, or automatically.
- Filters for today / this week / overdue, by priority, and title search.
- Chinese and English UI; tasks remain readable when the plugin is disabled.

## Install and enable

Search for **Daily Todo Kanban** in **Settings → Marketplace → Plugins**,
install it, enable it and reload the app. Follow **First-time setup** below
to choose the daily-note notebook.

If you use a local package, extract its contents into
`<workspace>/data/plugins/daily-todo-kanban/` and enable it in the
marketplace plugin list. Local (non-marketplace) plugins may require enabling
marketplace trust in Settings first.

## First-time setup

Open the plugin settings and choose the notebook whose daily notes should be
managed (v1 manages one notebook). That notebook must have a daily note save
path configured in its notebook settings.

| Setting | Default | Meaning |
| --- | --- | --- |
| Daily note notebook | auto-detected* | Notebook whose daily notes are managed |
| Show cross-day task strip in daily notes | on | Show spanning tasks above daily notes |
| Show completed/cancelled tasks in cross-day task strip | off | Include finished tasks in the strip |
| Automatically adopt unmanaged task list items in daily notes | off | Turn existing checkboxes into tasks on open |
| Default priority | P2 | Priority for new and adopted tasks |
| Priority labels | Default P0 high / P1 medium / P2 low | Rename the three levels; leave blank for defaults |

\* The notebook is auto-detected only when exactly one open notebook has a
daily-note save path configured; otherwise choose it manually.

## Usage

- Open the board from the top bar icon or the **Open task kanban** command.
- **New task**: title, optional description, start date (default today),
  optional end date and priority. The task is appended to the daily note of
  the start date.
- **Drag** a card to another column to change status. Dropping on Done checks
  the checkbox; other columns uncheck it.
- **Click** a card to open the details; **double-click** a card to open its
  source daily note and focus the task.
- **Double-click blank space in the To do column** (below the cards or on an
  empty column) to open the new-task dialog.
- **Cross-day strip**: the strip above a daily note lists tasks from other
  notes that cover the day. Toggle its checkbox to complete/reopen a task,
  click the title or ↗ to open the source note, and use the arrow at the
  top-right to collapse/expand it. Toggling writes to the task's own daily
  note and may trigger the early-completion date correction.
- **Monthly note**: run **Open this month's note** to open the parent
  document above the current daily notes (e.g. `/daily note/2026/12`). The
  plugin maintains a "Monthly notes (auto-generated)" managed section at the
  end, embedding each daily note of the month by date. Daily-note content
  stays live; reopening the parent document adds newly appeared days, and
  user content outside the managed section is preserved. No `2026-12`-style
  document is created.
- **Description and progress**: the description box sits directly under the
  title and saves automatically when it loses focus; the **Save description**
  button is also available. A failed save keeps the draft for another try;
  saving an empty value removes the description. Drag the 0–100 slider to set
  progress. Completion is binary: Done sets progress to 100 and disables the
  slider, and moving a task back to To do resets progress to 0. In progress
  and Cancelled tasks keep the manual value. Once a task is done or
  cancelled, the description is read-only and the update composer is hidden.
  A status change or progress adjustment appends an automatic update
  (`Status: old → new` / `Progress: old% → new%`). Manual updates are shown
  by default; expand to see all, newest first.
- **Early start/completion**: dragging a task whose start date is in the
  future straight to In progress first moves it to today's daily note and
  sets its start date to today (an end date before today is raised to
  today). Dragging it to Done does the same, sets progress to 100, and sets
  the end date to today — the actual completion date — overwriting any
  planned end date. The planned end date can be set again in the details.
- **Adopt a checkbox**: place the cursor in a task list item in a daily note
  and run **Convert current block to task**. Detaching keeps the block and
  sets `custom-todo="0"`; run the command again to re-adopt it.
- Changing the start date moves the task block to the new day's daily note.
  When the kernel can move the block, its ID, progress children and block
  references are preserved; if the plugin has to fall back to rebuilding the
  task, the block ID may change and references are transferred to the new
  block.
- **Filters**: the top bar filters by today / this week / overdue, priority
  and title search. Filters only affect the board display, not the data.

## How data is stored

- A task is a native task list item (`- [ ] title`) in the start date's daily
  note with `custom-todo-*` block attributes (status, start, end, priority,
  created, progress). A title that starts with block-level Markdown is
  backslash-escaped when written so it stays the item's content paragraph and
  renders literally.
- The manual progress value is the `custom-todo-progress` block attribute,
  an integer from 0 to 100; a done task always stores 100.
- Updates are paragraph child blocks under the task, marked with
  `custom-todo-log=1` and prefixed with a timestamp. Automatic updates also
  carry `custom-todo-log-auto=1`; the detail view shows manual updates by
  default and can expand to all.
- An optional description is a paragraph child block marked
  `custom-todo-desc=1`. It is kept in a single paragraph: blank lines are
  folded, and a line that starts with block-level Markdown (such as a list
  marker, heading, blockquote, table or code fence) is backslash-escaped
  before it is written, so the note shows the typed text literally while the
  raw Markdown keeps the escape. Inline Markdown is rendered normally.
  Content added directly under the task as
  separate blocks without `custom-todo-desc=1` is outside the managed
  description and is not shown in the kanban.
- The cross-day strip is rendered by the plugin and copies no task content
  into other notes; toggling its checkbox updates the task in its own daily
  note (and may move the task when completed early).
- The monthly summary lives in the parent document above the daily notes
  (e.g. `/daily note/2026/12`), not in a new month-named document. Blocks
  tagged `custom-todo-month-section`, `custom-todo-month-day` and
  `custom-todo-month-doc` are maintained by the plugin; it never writes
  monthly aggregation content into daily notes.
- If the daily-note template puts every note under one shared parent (e.g.
  `/daily/YYYY-MM-DD` → `/daily`), that parent document's attribute and
  managed section describe one month at a time. The default year/month
  template gives each month its own parent and is unaffected.

If the plugin is disabled or removed, tasks and updates remain ordinary,
readable document content.

## Limits (v1)

- One daily note notebook only; day granularity only.
- Automatically created non-today daily notes are blank and do not apply the
  daily note template.
- Daily note path templates outside the supported subset report an error
  instead of creating a document.
- Tasks must be task list items inside a daily note of the configured
  notebook; moving a block elsewhere removes it from the board.
- Task titles and updates are single-line markdown: line breaks are folded
  into spaces, blank values are rejected, and line-leading block markers are
  escaped so they render literally. Edit complex or multi-line content
  directly in the document.
- The description is a single managed paragraph: blank lines are folded,
  line-leading block Markdown is escaped so it renders literally, inline
  Markdown is rendered, and untagged child blocks are not part of it. Rich or
  multi-block content must be edited directly in the document.
- A monthly note's whole-note embeds grow with the month and render more
  heavily than a normal document; do not nest personal content inside the
  managed section, since it is moved out or rebuilt on update.
