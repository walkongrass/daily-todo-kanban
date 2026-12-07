# Daily Todo Kanban

A SiYuan plugin that gathers the task checkboxes scattered across your daily
notes into one kanban board. Tasks stay in your documents as native
`- [ ]` list items, so they remain searchable, exportable and readable even
without the plugin.

Requires SiYuan 3.8.3 or later (desktop, including the browser desktop UI).

## Features

- Kanban tab with four columns (To do / In progress / Done / Cancelled); drag
  cards between columns to change status.
- Tasks live in the daily note of their start date as native task list items.
- Start/end dates, priority (P0/P1/P2) and timestamped progress entries kept
  in block attributes and child blocks.
- Optional description and a manual 0–100 progress value per task; inline
  Markdown in the description is rendered (a line starting with block-level
  Markdown is rejected), cards show a progress bar, the detail drawer a
  slider, and the cross-day strip the percentage.
- A virtual cross-day strip above the editor in daily notes lists tasks that
  span the current day; nothing extra is written into the document.
- Adopt existing checkbox list items with a command, or automatically.
- Filters for today / this week / overdue, by priority, and title search.
- Chinese and English UI.

## Install and enable

Copy the contents of `package.zip` into
`<workspace>/data/plugins/siyuan-plugin-daily-todo/`, then enable
**Daily Todo Kanban** in Settings → Marketplace → Plugins and reload.

Local (non-marketplace) plugins may require enabling marketplace trust in
Settings first.

For development, `pnpm dev` plus `pnpm run make-link` links `dev/` into the
workspace instead.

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

\* The notebook is auto-detected only when exactly one open notebook has a
daily-note save path configured; otherwise choose it manually.

## Usage

- Open the board from the top bar icon or the **Open task kanban** command.
- **New task**: title, optional multi-line description, start date (default
  today), optional end date and priority. The task is appended to the daily
  note of the start date.
- **Drag** a card to another column to change status. Dropping on Done checks
  the checkbox; other columns uncheck it.
- **Click** a card to edit title, description, dates, status, priority and
  progress, add progress updates, open the source daily note, detach the task
  from management, or delete it.
- **Description and progress**: edit the description in the detail drawer's
  text area and click **Save description** (Enter inserts a newline); saving
  an empty value removes it. Drag the 0–100 slider to set progress.
  Completion is binary: Done sets progress to 100 and disables the slider,
  and moving a task back to To do resets progress to 0. In progress and
  Cancelled tasks keep the manual value.
- **Early start/completion**: dragging a task whose start date is in the
  future straight to In progress first moves it to today's daily note and
  sets its start date to today (an end date before today is raised to
  today). Dragging it to Done does the same, sets progress to 100, and sets
  the end date to today — the actual completion date — overwriting any
  planned end date. The planned end date can be set again in the detail
  drawer.
- **Adopt a checkbox**: place the cursor in a task list item in a daily note
  and run **Convert current block to task**. Detaching keeps the block and
  sets `custom-todo="0"`; run the command again to re-adopt it.
- Changing the start date moves the task block to the new day's daily note.
  When the kernel can move the block, its ID, progress children and block
  references are preserved; if the plugin has to fall back to rebuilding the
  task, the block ID may change and references are transferred to the new
  block.

## How data is stored

- A task is a native task list item (`- [ ] title`) in the start date's daily
  note with `custom-todo-*` block attributes (status, start, end, priority,
  created, progress).
- The manual progress value is the `custom-todo-progress` block attribute,
  an integer from 0 to 100; a done task always stores 100.
- Progress entries are paragraph child blocks under the task, marked with
  `custom-todo-log=1` and prefixed with a timestamp.
- An optional description is a paragraph child block marked
  `custom-todo-desc=1`. It is kept in a single paragraph: blank lines are
  folded, and a line that starts with block-level Markdown (such as a list
  marker, heading, blockquote, table or code fence) is rejected, while inline
  Markdown is rendered normally. Content added directly under the task as
  separate blocks without `custom-todo-desc=1` is outside the managed
  description and is not shown in the kanban.
- Other daily notes are not modified: the cross-day strip is plugin UI only.

If the plugin is disabled or removed, tasks and progress remain ordinary,
readable document content.

## Development

```bash
pnpm install
pnpm dev           # watch build into dev/
pnpm run make-link # symlink dev/ into the SiYuan plugins directory
pnpm check         # type-check
pnpm test          # run tests
pnpm build         # production build into dist/ and package.zip
```

## Limits (v1)

- One daily note notebook only; day granularity only.
- Automatically created non-today daily notes are blank and do not apply the
  daily note template.
- Daily note path templates outside the supported subset report an error
  instead of creating a document.
- Tasks must be task list items inside a daily note of the configured
  notebook; moving a block elsewhere removes it from the board.
- Task titles and progress entries are single-line markdown: line breaks are
  folded into spaces and blank values are rejected. Edit complex or
  multi-line content directly in the document.
- The description is a single managed paragraph: blank lines are folded,
  block-level Markdown line starts are rejected, and untagged child blocks are
  not part of it. Rich or multi-block content must be edited directly in the
  document.
