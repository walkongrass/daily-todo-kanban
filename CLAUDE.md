# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is pnpm. Use pnpm 11: `pnpm-workspace.yaml` uses the pnpm 11-only `allowBuilds` field, and pnpm 9 fails with `packages field missing or empty`. The project was built and verified with Node 26.

```bash
pnpm install
pnpm dev          # vite build --watch into dev/ (inline sourcemaps, no zip)
pnpm build        # production build into dist/ and package.zip
pnpm test         # vitest run
pnpm test:watch   # vitest watch mode
pnpm check        # tsc --noEmit && svelte-check
pnpm make-link    # symlink dev/ into ${SIYUAN_PLUGIN_DIR:-~/SiYuan/data/plugins}/daily-todo-kanban
```

Run a single test file or test name:

```bash
pnpm test tests/model/tasks.test.ts
pnpm test -t "reconciles the checkbox marker"
```

There is no separate lint script. `pnpm check` is the type/Svelte validation gate. For manual testing, run `pnpm make-link` once, then `pnpm dev`, and reload the plugin in SiYuan (min version 3.8.3). `dev/`, `dist/`, and `package.zip` are gitignored.

## What this plugin does

A SiYuan plugin that presents native task list items (`- [ ]`) scattered across daily notes in a four-column kanban, plus a virtual cross-day strip above daily notes. The document remains the source of truth: disabling the plugin leaves ordinary, readable Markdown behind. There is no private task database.

## Code intelligence (MCP)

Two project-scoped MCP servers are configured in `.mcp.json` and already indexed for this repo. Use them before falling back to multi-file grep/read for structural questions.

- **code-graph** (`code-graph-mcp`) — AST call graph, impact analysis, affected-test lookup, semantic search. Index: `.code-graph/index.db` (local-only, auto-excluded via `.git/info/exclude`); embedding model: `~/.cache/code-graph/models-manual`.
- **codebase-memory** (`codebase-memory-mcp`) — persistent symbol/relationship graph, architecture overview, multi-hop queries, ADRs. Index: `~/.cache/codebase-memory-mcp`; project name: `Users-apple-workspace-claude-siyuan-todo-plugin` (check with `list_projects` if the path changes).

Both indexes stay fresh for the active session project. If results look stale after a large move or refactor, re-index (commands below).

### Which tool for which question

| Question | Use |
|---|---|
| Who calls X / what does X call? | `code-graph-mcp callgraph X` |
| What breaks if I change X? | `code-graph-mcp impact X` |
| Which tests should I re-run? | `code-graph-mcp affected <files...>` |
| Find a symbol by concept or fuzzy name | `semantic_code_search` (code-graph) or `search_graph` (codebase-memory) |
| Project map / module contents | `code-graph-mcp map`, `code-graph-mcp overview <dir>`, or `get_architecture` |
| Multi-hop relationships across files | codebase-memory `trace_path` / `query_graph` |
| Exact strings, regex, constants, config keys | Grep — graphs model symbols, not text |
| Read or edit a file | Read it; always read before editing |

`code-graph-mcp` also provides `refs` (rename/remove audit), `deps <file>`, `dead-code`, `cycles`, `centrality`, `tour`, and `grep` (ripgrep with AST context). These CLI commands are the fastest route for one-off queries — they need no deferred-tool loading.

### Best practices

- **Graph first, then verify.** Pull source with `code-graph-mcp show <symbol>` or `get_code_snippet`, and read the file before editing it.
- **Absence is not proof.** The graph stores only resolved edges; dynamic dispatch, reflection, string-keyed handlers, and unresolved imports leave no edge. Confirm with `grep` when "nothing calls X" matters.
- **Audit before rename/remove.** Run `code-graph-mcp refs X`, then `grep -w X` to catch string references.
- **Use `impact` before signature changes and `affected` before running tests.**
- **Use literals deliberately.** For exact strings/regex, use Grep (or code-graph `grep`); for coverage gaps, codebase-memory `search_code`.
- **Load MCP tools by need.** They are deferred (`mcp__code-graph__*`, `mcp__codebase-memory__*`); load them with ToolSearch when structured results are worth it, otherwise prefer the CLI.
- **Keep context small.** Scope queries by path, use `--limit` / `compact: true`, and paginate with `--offset` / `--semantic-offset`.
- **Health and staleness:** `code-graph-mcp health-check`; `codebase-memory-mcp cli index_status --project Users-apple-workspace-claude-siyuan-todo-plugin`.
- **Re-index after large refactors:**
  - `code-graph-mcp incremental-index`
  - `codebase-memory-mcp cli index_repository --repo-path /Users/apple/workspace/claude/siyuan/todo-plugin`
- **Caveats.** code-graph's AST tiers cover TypeScript/JavaScript, not Svelte components: read `.svelte` internals directly. Four test files produce tree-sitter parse warnings (`tests/model/settings.test.ts`, `tests/model/taskActions.test.ts`, `tests/stores/taskStore.test.ts`, `tests/ui/KanbanTab.test.ts`); symbols there may be incomplete. Never commit `.code-graph/`; `CODE_GRAPH_NO_AUTO_UPDATE=1` is set in `.mcp.json`, so update the tool manually when needed.

Configuration lives in `.mcp.json` (project scope, pre-approved in `.claude/settings.local.json`). Restart Claude Code after changing it.

## Architecture

Layer boundaries are deliberate:

- `src/index.ts` — the `Plugin` subclass: lifecycle, top bar/commands/tab registration, settings panel, protyle and websocket events. It calls `configureApi(fetchSyncPost)` once and `setMessages(this.i18n, lang)` at startup.
- `src/api.ts` — the only kernel HTTP transport. It never imports the `siyuan` package; `configureApi` injects the transport so tests can fake the kernel. `SQL_ROW_LIMIT` exists because the kernel silently appends its search limit (default 64) to unbounded SELECTs.
- `src/model/` — data model + kernel calls. No DOM/Svelte; `siyuan` imports must be type-only (erased at runtime). `tasks.ts` owns the loader/normalization/filtering; `taskActions.ts` owns mutations; `dailyNote.ts` owns daily-note lookup/creation and block movement; `monthNote.ts` owns monthly aggregation; `dates.ts` owns date/Go-layout/template logic.
- `src/stores/taskStore.ts` — single shared task state and refresh scheduling. All views (board, strip, detail) read from here.
- `src/ui/` — Svelte 5 runes components (`$props`, `$state`, `$derived`). `KanbanTab.svelte` is the container that wires store + actions + dialogs; `KanbanBoard.svelte`, `TaskCard`, `TaskDetail`, `Strip`, `StripHost`, `CreateTaskDialog` are presentational and communicate through callbacks. `.svelte` files are mounted manually with `mount()`/`unmount()`.
- `src/strip.ts` — mounts/removes the cross-day strip DOM container (before `.protyle-wysiwyg`, outside the editable area) per document; the strip copies no content into notes.

Data flow: `loadTasks()` in `model/tasks.ts` is the single loader. It SQL-queries blocks tagged `custom-todo=1`, validates they are task list items inside a daily note of the configured notebook, normalizes/repairs attributes, reconciles the document checkbox with the stored status, and batch-persists repairs. `index.ts` listens to `loaded-protyle-static` / `switch-protyle` / `destroy-protyle` (strip injection, auto-adoption, monthly-note sync) and to `ws-main` transactions + window focus (debounced refresh).

## Data model invariants

- A task is a native task list item (`blocks.type === "i"`) in the daily note of its **start date**. The list item's block ID is the task ID, not the enclosing list block's ID.
- Metadata lives in block attributes: `custom-todo` (`"1"` managed / `"0"` detached), `custom-todo-start`, `custom-todo-end`, `custom-todo-status` (`todo|doing|done|cancelled`), `custom-todo-priority` (`"0"|"1"|"2"`), `custom-todo-progress` (`"0"`–`"100"`), `custom-todo-created`.
- The containing daily note's date is the source of truth for `start`; `custom-todo-start` is a synchronized projection (dragging the block to another day changes its start).
- Descriptions are one optional child paragraph tagged `custom-todo-desc=1` (multi-line within a single `p`). Progress updates are child paragraphs tagged `custom-todo-log=1` with a `YYYY-MM-DD HH:mm · text` prefix.
- Daily notes are recognized by the kernel-managed `custom-dailynote-YYYYMMDD` attribute on the document.
- The cross-day strip is virtual UI only; never write embedded/shadow blocks into other daily notes.
- Monthly notes aggregate into the **parent document** derived from the daily-note path (e.g. `/daily note/2026/12`), never into a new `YYYY-MM` document. Only blocks tagged `custom-todo-month-section` / `custom-todo-month-day` / `custom-todo-month-doc` are managed; untagged descendants are moved out before any rebuild, and user content outside the managed section is preserved.

## Kernel behavior that the code depends on

These were verified against SiYuan 3.8.3 and are documented in `docs/superpowers/spikes/2026-12-07-kernel-probe-findings.md`; bullets that name 3.8.12 come from `docs/superpowers/spikes/2026-12-08-description-escape-probe.md`.

- **SQL index lag (~1.5–3 s).** After a write, SQL may return stale/no data. Use immediate APIs (`getChildBlocks`, `getBlockAttrs`) for reads that must follow a write, update the store optimistically, and reconcile via `scheduleRefresh(notebook, 3500)`.
- **Every unbounded SELECT needs an explicit `LIMIT`** (`SQL_ROW_LIMIT` from `api.ts`); otherwise the kernel truncates at the user's search limit and repairs can corrupt data.
- **Every SELECT that reads blocks/attributes uses explicit limits and `b.type='d'` when locating documents** — child blocks inherit the document's hpath, so an unfiltered hpath query returns non-documents.
- **`appendBlock("- [ ] title")` returns the list block ID (`l`), not the task item.** Resolve the `i` child via `getChildBlocks`.
- **Task title comes from the first line of `blocks.markdown`**, never `blocks.content` (which has a leading space and concatenates child text).
- **Line-leading block Markdown in paragraph markdown becomes a separate block.** The kernel parses paragraph markdown as a block document: unescaped `1. ` becomes an ordered list (`l`), unescaped `- ` a bullet list, and an unescaped title line (`- [ ] 1. title`) a nested list/heading/quote child instead of the item's content paragraph. Descriptions and titles therefore escape each line's leading marker with a backslash before writing (`1.`→`1\.`, `- `→`\- `; all title write paths in `taskActions.ts` and the `dailyNote.ts` rebuild, verified on 3.8.12, see `docs/superpowers/spikes/2026-12-08-description-escape-probe.md`), and the loader (`loadTasks` descriptions, `parseTaskTitle`) unescapes it on read.
- **Checkbox markers are stored uppercase (`- [X]`)**; the marker API accepts `" "` / `"x"`, but parsing must be case-insensitive.
- **Never call `updateBlock` on the list item itself** — it deletes child blocks and clears `custom-todo-*` attributes. Rename via the first content paragraph. After `updateBlock` on a description paragraph, re-write `custom-todo-desc=1` because the kernel clears block attributes on update.
- **`createDocWithMd` is not idempotent** — check `getIDsByHPath` first. `createDailyNote` is only valid for today (no `date` param) and does not backfill `custom-dailynote-*` when reusing an existing hpath document, so write the attribute afterward.
- **List items cannot be attached directly to a document.** Moving a task to another date: move the single-item list container; for shared lists, append a placeholder list in the target doc, move the item into it, delete the placeholder; last resort rebuild (same marker/attrs, migrate logs and descriptions, transfer refs, delete old item) and abort before deleting if any marked child failed to move.
- **`getBlockAttrs` returns code 0 with empty data for a missing block on 3.8.3** — use `getHPathByID` when document existence must be distinguished. Monthly-note doc ids are cached in localStorage per notebook+month and serialized across windows with Web Locks (in-flight promise fallback).

## Testing

- Vitest + jsdom + `@testing-library/svelte`. `tests/setup.ts` runs `cleanup()` after each test.
- `@/` aliases `src/`. The `siyuan` package ships types only, so `vitest.config.ts` aliases it to `tests/stubs/siyuan.ts`; component tests replace its exports with `vi.mock("siyuan", ...)`.
- Model tests fake the kernel through `configureApi(async (url, body) => ...)`; do not mock `@/api` module functions when transport injection is enough.
- Tests mirror the source layout (`tests/model/*`, `tests/stores/*`, `tests/ui/*`).
- `tests/i18n.test.ts` enforces identical non-empty keys in `i18n/zh_CN.json` and `i18n/en_US.json`. Every new UI string needs keys in both files, and Svelte components read them through `t()` (no `{@html}` for user-entered text).

## Conventions and references

- Svelte 5 runes; TypeScript strict with `verbatimModuleSyntax` (use `import type`). Path alias `@/*`; 4-space indentation in source.
- Release versions are duplicated in `package.json` and `plugin.json`; bump both together. The production build zips `dist/` into `package.zip`.
- The authoritative design spec is `docs/superpowers/specs/2026-12-07-siyuan-daily-todo-plugin-design.md`; the implementation plan and task history live in `docs/superpowers/plans/`. Read the spec and kernel findings before changing the data model or kernel interactions.
