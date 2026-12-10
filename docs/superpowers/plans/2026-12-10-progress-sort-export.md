# Progress Sort & Task Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an ascending/descending sort switch to the task detail progress list and a top-bar export flow that writes all daily-note tasks to one Markdown file through the system save dialog.

**Architecture:** Sorting is view-only state inside `TaskDetail`. Export is split into a pure model module (`src/model/export.ts`) that filters by start-month range, groups by daily-note date and renders Markdown, a batch log loader, a browser/Electron save helper, and an `ExportDialog` owned by `KanbanTab`.

**Tech Stack:** Svelte 5 runes, TypeScript strict, Vitest + jsdom + @testing-library/svelte.

**Spec:** `docs/superpowers/specs/2026-12-10-progress-sort-export-design.md`

## Global Constraints

- Do not commit unless the user asks; this plan has no commit steps.
- `pnpm` on PATH is v9 and cannot read the pnpm 11 workspace config. Verify with local binaries: `./node_modules/.bin/vitest run`, `./node_modules/.bin/tsc --noEmit`, `./node_modules/.bin/svelte-check --tsconfig ./tsconfig.json`.
- 4-space indentation, 2-space JSON, TypeScript strict with `import type`, path alias `@/`.
- Every new UI string needs identical non-empty keys in `i18n/zh_CN.json` and `i18n/en_US.json`.
- Never change the block/log storage format; export only reads (`loadTasks`, one batch log SQL query).
- Export is client-side only: build Markdown in memory and save via Blob; do not call kernel document-export or create-doc APIs.
- No `{@html}` for user text.
- Existing `task.start` is the daily-note date (invariant); range filtering and grouping use `task.start`.

## Review Focus

- Multi-line descriptions must stay inside their Markdown list item: the description line is indented 4 spaces and every continuation line 6 spaces (Task 2 test).
- `loadLogsForTasks([])` must return an empty map without issuing `IN ()`, which is invalid SQL (Task 3 test).
- Year-wide ranges: an empty start month means January, an empty end month means December; inclusive boundaries (Task 1 test).
- The detail sort applies to the currently visible set, so expanding automatic updates must sort the combined list, not just manual entries (Task 5 test).
- Saving must skip the File System Access picker in Electron and still work when the picker is absent, aborts, or throws (Task 8 tests).

---

### Task 1: Export range, grouping, and file-name helpers

**Files:**
- Create: `src/model/export.ts`
- Test: `tests/model/export.test.ts`

**Interfaces:**
- Consumes: `Task`, `DateStr`, `sortTasks`, `t`.
- Produces:
  - `type ExportLogOrder = "desc" | "asc"`
  - `interface ExportRange { mode: "all" | "range"; startYear: string; startMonth: string; endYear: string; endMonth: string }`
  - `interface ExportTaskGroup { date: DateStr; tasks: Task[] }`
  - `rangeMonthBounds(range: ExportRange): { start: string; end: string } | null`
  - `isExportRangeInvalid(range: ExportRange): boolean`
  - `filterTasksByRange(tasks: Task[], range: ExportRange): Task[]`
  - `countExportNotes(tasks: Task[]): number`
  - `exportYearOptions(tasks: Task[], today: DateStr): string[]`
  - `exportFileName(range: ExportRange, today: DateStr): string`
  - `exportRangeLabel(range: ExportRange): string`
  - `groupTasksByStartDate(tasks: Task[]): ExportTaskGroup[]`

- [ ] **Step 1: Write the failing tests**

Create `tests/model/export.test.ts` with a `task()` factory (`id`, `title`, `start`, `end`, `status`, `priority`, `created`, `docId`, `docDate`, `logCount`, `marker`, `progress`, `description`) and these tests:

```ts
const RANGE_ALL: ExportRange = { mode: "all", startYear: "2026", startMonth: "", endYear: "2026", endMonth: "" };

it("returns null bounds for all tasks and normalizes empty months", () => {
    expect(rangeMonthBounds(RANGE_ALL)).toBeNull();
    expect(rangeMonthBounds({ mode: "range", startYear: "2025", startMonth: "", endYear: "2026", endMonth: "" }))
        .toEqual({ start: "2025-01", end: "2026-12" });
    expect(rangeMonthBounds({ mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "12" }))
        .toEqual({ start: "2025-11", end: "2025-12" });
});

it("detects a start month later than the end month", () => {
    expect(isExportRangeInvalid({ mode: "range", startYear: "2026", startMonth: "06", endYear: "2025", endMonth: "01" })).toBe(true);
    expect(isExportRangeInvalid({ mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "12" })).toBe(false);
    expect(isExportRangeInvalid(RANGE_ALL)).toBe(false);
});

it("filters tasks by inclusive start-month range", () => {
    const tasks = [
        task({ id: "a", start: "2025-10-31" }),
        task({ id: "b", start: "2025-11-01" }),
        task({ id: "c", start: "2025-12-31" }),
        task({ id: "d", start: "2026-01-01" })
    ];
    expect(filterTasksByRange(tasks, RANGE_ALL)).toHaveLength(4);
    expect(filterTasksByRange(tasks, { mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "12" }).map((t) => t.id))
        .toEqual(["b", "c"]);
    expect(filterTasksByRange(tasks, { mode: "range", startYear: "2025", startMonth: "", endYear: "2025", endMonth: "" }).map((t) => t.id))
        .toEqual(["a", "b", "c"]);
    expect(filterTasksByRange(tasks, { mode: "range", startYear: "2026", startMonth: "06", endYear: "2025", endMonth: "01" }))
        .toEqual([]);
});

it("counts distinct daily-note dates and lists task years descending", () => {
    const tasks = [task({ start: "2025-11-18" }), task({ start: "2026-12-08" }), task({ start: "2026-12-08" })];
    expect(countExportNotes(tasks)).toBe(2);
    expect(exportYearOptions(tasks, "2026-12-10")).toEqual(["2026", "2025"]);
});

it("builds the file name from the range", () => {
    expect(exportFileName(RANGE_ALL, "2026-12-10")).toBe("日记任务导出-2026-12-10.md");
    expect(exportFileName({ mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "" }, "2026-12-10"))
        .toBe("日记任务导出-2025-11_2025-12.md");
});

it("labels the range for the document header", () => {
    expect(exportRangeLabel(RANGE_ALL)).toBe("全部任务");
    expect(exportRangeLabel({ mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "12" }))
        .toBe("2025-11 → 2025-12");
});

it("groups by start date ascending and sorts inside each group", () => {
    const groups = groupTasksByStartDate([
        task({ id: "late", start: "2026-12-10", priority: "2" }),
        task({ id: "p0", start: "2026-12-08", priority: "0" }),
        task({ id: "p1", start: "2026-12-08", priority: "1" })
    ]);
    expect(groups.map((group) => group.date)).toEqual(["2026-12-08", "2026-12-10"]);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["p0", "p1"]);
});
```

Call `setMessages({ exportFileBase: "日记任务导出", exportRangeAll: "全部任务" }, "zh-CN")` at module top.

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/model/export.test.ts`
Expected: FAIL because `@/model/export` cannot be resolved.

- [ ] **Step 3: Implement the helpers in `src/model/export.ts`**

`exportFileName` uses `t("exportFileBase", "日记任务导出")` and `today` directly (it is already `YYYY-MM-DD`). `groupTasksByStartDate` buckets by `task.start`, sorts date keys ascending, and maps buckets through `sortTasks`. `filterTasksByRange` returns `[...tasks]` for `mode: "all"`, `[]` when invalid, otherwise keeps tasks whose `start.slice(0, 7)` is between the bounds inclusive. `exportYearOptions` unions `today.slice(0, 4)` with every task year and sorts descending with `localeCompare`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/model/export.test.ts`
Expected: PASS.

---

### Task 2: Markdown document builder

**Files:**
- Modify: `src/model/export.ts`
- Test: `tests/model/export.test.ts`

**Interfaces:**
- Consumes: `LogEntry`, `Priority`, `PriorityLabels`, `nowStamp`, `formatPriorityLabel`, `t`, `tf`, and Task 1 helpers.
- Produces:
  - `interface BuildExportInput { tasks: Task[]; logsByTask: Map<string, LogEntry[]>; range: ExportRange; logOrder: ExportLogOrder; includeAuto: boolean; priorityLabels: PriorityLabels; now?: Date }`
  - `buildExportMarkdown(input: BuildExportInput): string`

- [ ] **Step 1: Write the failing tests**

Append to `tests/model/export.test.ts`; extend `setMessages` with the document keys (`exportDocTitle: "日记任务导出"`, `exportedAt: "导出时间：{time}"`, `exportRangeLine: "范围：{range}"`, `exportSummary: "共 {count} 个任务：{breakdown}"`, `exportMetaStatus: "状态：{status}"`, `exportMetaPriority: "优先级：{priority}"`, `exportMetaDate: "日期：{date}"`, `exportMetaSpan: "起止：{start} → {end}"`, `exportMetaProgress: "进度：{progress}%"`, `exportDescription: "描述：{text}"`, `exportLogsHeading: "进展："`, status labels and priority defaults):

```ts
const NOW = new Date(2026, 11, 10, 21, 30);

it("renders the header, ascending day groups, metadata and logs", () => {
    const tasks = [
        task({ id: "done", title: "清理旧版导出格式", start: "2025-11-18", end: "2025-11-19", status: "done", priority: "1", progress: 100 }),
        task({ id: "doing", title: "完善任务导出功能", start: "2026-12-09", end: "2026-12-12", status: "doing", priority: "0", progress: 60, description: "第一行\n第二行" })
    ];
    const logs = new Map<string, LogEntry[]>([
        ["done", [{ id: "l1", content: "2025-11-18 11:30 · 完成旧结构清理", created: "20251118113000-a" }]],
        ["doing", [
            { id: "l2", content: "2026-12-09 09:20 · 梳理导出文档结构", created: "20261209092000-b" },
            { id: "l3", content: "2026-12-09 08:30 · 状态：未开始 → 进行中", created: "20261209083000-c", auto: true }
        ]]
    ]);
    const markdown = buildExportMarkdown({
        tasks, logsByTask: logs, range: RANGE_ALL, logOrder: "desc", includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" }, now: NOW
    });

    expect(markdown).toBe(
        "# 日记任务导出\n\n" +
        "导出时间：2026-12-10 21:30\n" +
        "范围：全部任务\n" +
        "共 2 个任务：进行中 1 · 已完成 1\n\n" +
        "## 2025-11-18\n\n" +
        "- [x] 清理旧版导出格式\n" +
        "    - 状态：已完成 · 优先级：P1 中 · 起止：2025-11-18 → 2025-11-19\n" +
        "    - 进展：\n" +
        "        - 2025-11-18 11:30 · 完成旧结构清理\n\n" +
        "## 2026-12-09\n\n" +
        "- [ ] 完善任务导出功能\n" +
        "    - 状态：进行中 · 优先级：P0 高 · 起止：2026-12-09 → 2026-12-12 · 进度：60%\n" +
        "    - 描述：第一行\n      第二行\n" +
        "    - 进展：\n" +
        "        - 2026-12-09 09:20 · 梳理导出文档结构\n"
    );
});

it("includes automatic logs in the selected order", () => {
    const markdown = buildExportMarkdown({
        tasks: [task({ id: "t1", start: "2026-12-08" })],
        logsByTask: new Map([["t1", [
            { id: "m", content: "2026-12-08 10:00 · 手动", created: "1" },
            { id: "a", content: "2026-12-08 11:00 · 自动", created: "2", auto: true }
        ]]]),
        range: RANGE_ALL, logOrder: "asc", includeAuto: true,
        priorityLabels: { "0": "", "1": "", "2": "" }, now: NOW
    });
    expect(markdown).toContain("        - 2026-12-08 10:00 · 手动\n        - 2026-12-08 11:00 · 自动\n");
});

it("omits description, progress and log sections when empty", () => {
    const markdown = buildExportMarkdown({
        tasks: [task({ id: "t1", start: "2026-12-08", status: "todo", progress: 0 })],
        logsByTask: new Map(),
        range: RANGE_ALL, logOrder: "desc", includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" }, now: NOW
    });
    expect(markdown).toContain("    - 状态：未开始 · 优先级：P2 低 · 日期：2026-12-08\n");
    expect(markdown).not.toContain("描述：");
    expect(markdown).not.toContain("进度：");
    expect(markdown).not.toContain("进展：");
});

it("filters tasks and labels a custom range", () => {
    const markdown = buildExportMarkdown({
        tasks: [task({ id: "a", start: "2025-11-18" }), task({ id: "b", start: "2026-12-08" })],
        logsByTask: new Map(),
        range: { mode: "range", startYear: "2025", startMonth: "11", endYear: "2025", endMonth: "12" },
        logOrder: "desc", includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" }, now: NOW
    });
    expect(markdown).toContain("范围：2025-11 → 2025-12");
    expect(markdown).toContain("共 1 个任务：未开始 1");
    expect(markdown).toContain("## 2025-11-18");
    expect(markdown).not.toContain("2026-12-08");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `./node_modules/.bin/vitest run tests/model/export.test.ts`
Expected: FAIL because `buildExportMarkdown` is not exported.

- [ ] **Step 3: Implement `buildExportMarkdown`**

Header is `["# " + t("exportDocTitle", "日记任务导出"), "", tf("exportedAt", { time: nowStamp(input.now) }), tf("exportRangeLine", { range: exportRangeLabel(input.range) }), tf("exportSummary", { count, breakdown })].join("\n")`.

- Status breakdown: statuses in order `todo, doing, done, cancelled`, keep counts `> 0`, format each as `` `${t(labelKey)} ${count}` ``, join `" · "`; if empty use `t("noTasks", "暂无任务")`.
- Each task block: `- [x]` only for `done`, else `- [ ]`; metadata line indented 4 spaces; optional progress appended when `status !== "done" && progress > 0`; description line when `description.trim() !== ""`, with `\r?\n` replaced by `"\n      "` (6 spaces); logs filtered by `includeAuto || log.auto !== true`, reversed when `logOrder === "desc"`, rendered under `    - 进展：` at 8-space indent.
- Blocks joined with `"\n\n"`, groups joined with `"\n\n"`, and the final string ends with exactly one `"\n"`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `./node_modules/.bin/vitest run tests/model/export.test.ts`
Expected: PASS.

---

### Task 3: Batch progress-log loader

**Files:**
- Modify: `src/model/logs.ts`
- Test: `tests/model/logs.test.ts`

**Interfaces:**
- Produces: `loadLogsForTasks(taskIds: string[]): Promise<Map<string, LogEntry[]>>`; entries are ascending by `created` and keep the `auto` flag.

- [ ] **Step 1: Write the failing tests**

Append to `tests/model/logs.test.ts`:

```ts
describe("loadLogsForTasks", () => {
    it("returns an empty map without querying for no task ids", async () => {
        fakeKernel({});
        await expect(loadLogsForTasks([])).resolves.toEqual(new Map());
        expect(calls).toHaveLength(0);
    });

    it("queries all children in one statement and groups them by task", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("b.parent_id IN ('t1','t2')");
                expect(body.stmt).toContain("ORDER BY b.created ASC");
                expect(body.stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    { task_id: "t1", id: "p1", content: "a", created: "1", auto: null },
                    { task_id: "t2", id: "p2", content: "b", created: "2", auto: "1" },
                    { task_id: "t1", id: "p3", content: "c", created: "3", auto: null }
                ]);
            }
        });
        const result = await loadLogsForTasks(["t1", "t2"]);
        expect(result.get("t1")?.map((entry) => entry.id)).toEqual(["p1", "p3"]);
        expect(result.get("t2")).toEqual([{ id: "p2", content: "b", created: "2", auto: true }]);
    });

    it("escapes single quotes in task ids", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("b.parent_id IN ('t''1')");
                return ok([]);
            }
        });
        await loadLogsForTasks(["t'1"]);
    });
});
```

Import `loadLogsForTasks` from `@/model/logs`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/model/logs.test.ts`
Expected: FAIL because `loadLogsForTasks` is not exported.

- [ ] **Step 3: Implement `loadLogsForTasks` in `src/model/logs.ts`**

Add a local `quoteSqlList` (single quotes doubled). Return early with an empty `Map` for `taskIds.length === 0`. One SQL statement selects `b.parent_id AS task_id, b.id, b.content, b.created` plus the `custom-todo-log-auto` subquery, filters `b.parent_id IN (...)`, marked log children, `ORDER BY b.created ASC LIMIT ${SQL_ROW_LIMIT}`. Map each row to a `LogEntry` and push into its task bucket, preserving row order.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/model/logs.test.ts`
Expected: PASS.

---

### Task 4: i18n keys

**Files:**
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/i18n.test.ts` (existing parity check)

**Interfaces:**
- Produces keys consumed by Tasks 2, 5, 6, 7, 9.

- [ ] **Step 1: Add the keys to both locale files**

Add exactly these keys with matching values:

| Key | zh_CN | en_US |
|---|---|---|
| `export` | 导出 | Export |
| `exportDialogTitle` | 导出日记任务 | Export daily tasks |
| `exportDialogSubtitle` | 按任务所在日记的日期筛选，导出为单个 Markdown 文件。 | Filter by the date of each task's daily note and export everything to one Markdown file. |
| `exportRangeSection` | 范围 | Range |
| `exportRangeAll` | 全部任务 | All tasks |
| `exportRangeCustom` | 指定范围 | Custom range |
| `exportRangeFrom` | 从 | From |
| `exportRangeTo` | 至 | To |
| `exportStartYear` | 开始年份 | Start year |
| `exportStartMonth` | 开始月份 | Start month |
| `exportEndYear` | 结束年份 | End year |
| `exportEndMonth` | 结束月份 | End month |
| `exportWholeYear` | 全年 | Whole year |
| `exportYearOption` | {year} 年 | {year} |
| `exportRangeInvalid` | 开始年月不能晚于结束年月 | The start month cannot be later than the end month |
| `exportRangeEmpty` | 该范围内没有任务 | No tasks in this range |
| `exportCount` | 将导出 {tasks} 个任务，来自 {notes} 篇日记 | Will export {tasks} tasks from {notes} daily notes |
| `exportConfirm` | 导出 {count} 个任务 | Export {count} tasks |
| `exportInvalidButton` | 范围无效 | Invalid range |
| `exportEmptyButton` | 范围为空 | No tasks |
| `exportLogSection` | 任务进展记录 | Task updates |
| `exportLogOrder` | 排序 | Order |
| `orderNewest` | 最新在前 | Newest first |
| `orderOldest` | 最早在前 | Oldest first |
| `logSortLabel` | 进展排序 | Sort updates |
| `exportLogOrderLabel` | 导出进展排序 | Update order in export |
| `exportIncludeAuto` | 包含自动记录 | Include automatic updates |
| `exportIncludeAutoHint` | 状态变化、进度调整时自动生成的进展 | Updates generated automatically when status or progress changes |
| `exportSaveSection` | 保存 | Save |
| `exportSaveHint` | 点击导出后会弹出系统保存对话框，可选择保存位置和文件名。 | After you click Export, the system save dialog opens so you can choose the location and file name. |
| `exportFileNameLabel` | 文件名 | File name |
| `exporting` | 正在导出… | Exporting… |
| `exportDocTitle` | 日记任务导出 | Daily task export |
| `exportedAt` | 导出时间：{time} | Exported at: {time} |
| `exportRangeLine` | 范围：{range} | Range: {range} |
| `exportSummary` | 共 {count} 个任务：{breakdown} | {count} tasks: {breakdown} |
| `exportMetaStatus` | 状态：{status} | Status: {status} |
| `exportMetaPriority` | 优先级：{priority} | Priority: {priority} |
| `exportMetaDate` | 日期：{date} | Date: {date} |
| `exportMetaSpan` | 起止：{start} → {end} | Dates: {start} → {end} |
| `exportMetaProgress` | 进度：{progress}% | Progress: {progress}% |
| `exportDescription` | 描述：{text} | Description: {text} |
| `exportLogsHeading` | 进展： | Updates: |
| `exportFileBase` | 日记任务导出 | Daily-Tasks-Export |
| `exportSuccess` | 已导出 {count} 个任务：{fileName} | Exported {count} tasks: {fileName} |
| `exportFailed` | 导出失败 | Export failed |

- [ ] **Step 2: Run the i18n test**

Run: `./node_modules/.bin/vitest run tests/i18n.test.ts`
Expected: PASS (identical keys, all non-empty).

---

### Task 5: Detail progress sort switch

**Files:**
- Modify: `src/ui/TaskDetail.svelte`
- Test: `tests/ui/TaskDetail.test.ts`

**Interfaces:**
- Produces: `data-testid="log-sort-desc"` / `log-sort-asc` toggle buttons and `.task-log-controls` row; no external API.

- [ ] **Step 1: Write the failing tests**

Add `orderNewest: "最新在前"`, `orderOldest: "最早在前"`, `logSortLabel: "进展排序"` to the test `setMessages`. Append:

```ts
it("shows updates newest first by default and switches order", async () => {
    const { getAllByTestId, getByTestId } = render(TaskDetail, { props: baseProps() });
    const texts = () => getAllByTestId("log-entry").map((el) => el.textContent);
    expect(texts()).toEqual(["整理提纲", "调研竞品"]);

    await fireEvent.click(getByTestId("log-sort-asc"));
    expect(texts()).toEqual(["调研竞品", "整理提纲"]);
    expect(getByTestId("log-sort-asc").getAttribute("aria-pressed")).toBe("true");

    await fireEvent.click(getByTestId("log-sort-desc"));
    expect(texts()).toEqual(["整理提纲", "调研竞品"]);
});

it("hides the sort switch with fewer than two visible updates", () => {
    const { queryByTestId } = render(TaskDetail, {
        props: baseProps({ logs: [logEntries()[0]], task: task({ logCount: 1 }) })
    });
    expect(queryByTestId("log-sort-desc")).toBeNull();
});

it("sorts automatic updates together with manual ones after expanding", async () => {
    const entries: LogEntry[] = [
        { id: "l1", content: "手动一", created: "1" },
        { id: "a1", content: "自动一", created: "2", auto: true },
        { id: "a2", content: "自动二", created: "3", auto: true }
    ];
    const { getAllByTestId, getByTestId } = render(TaskDetail, {
        props: baseProps({ logs: entries, task: task({ logCount: 3 }) })
    });
    expect(getAllByTestId("log-entry").map((el) => el.textContent)).toEqual(["手动一"]);
    expect(queryByTestId("log-sort-desc")).toBeNull();

    await fireEvent.click(getByTestId("toggle-logs-button"));
    expect(getAllByTestId("log-entry").map((el) => el.textContent)).toEqual(["自动二", "自动一", "手动一"]);

    await fireEvent.click(getByTestId("log-sort-asc"));
    expect(getAllByTestId("log-entry").map((el) => el.textContent)).toEqual(["手动一", "自动一", "自动二"]);
});
```

`queryByTestId` must be destructured in the third test.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `./node_modules/.bin/vitest run tests/ui/TaskDetail.test.ts`
Expected: FAIL because the sort buttons do not exist.

- [ ] **Step 3: Implement the sort state and layout**

- Add `let sortOrder = $state<"desc" | "asc">("desc");` and reset it to `"desc"` inside the existing `if (taskChanged)` branch.
- Replace `orderedLogs` with `const orderedLogs = $derived(sortOrder === "desc" ? [...visibleLogs].reverse() : visibleLogs);`
- Wrap the existing show-all toggle and a new sort group in `<div class="task-log-controls">` when `autoLogCount > 0 || visibleLogs.length > 1`; render the toggle only when `autoLogCount > 0`, and the sort group only when `visibleLogs.length > 1`.
- Sort group: `role="group"`, `aria-label={t("logSortLabel")}`, two `type="button"` buttons with `aria-pressed`, `class:is-active`, labels `t("orderNewest")` / `t("orderOldest")`.
- CSS: controls row is `display: flex; align-items: center; gap: 8px;`; `.task-log-toggle { margin-right: auto; }` (drop its `align-self`); segmented switch uses theme surface background, active option uses `var(--b3-theme-background)` with `color: var(--b3-theme-primary, #3b82f6)` and a 1px shadow; 12px font.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `./node_modules/.bin/vitest run tests/ui/TaskDetail.test.ts`
Expected: PASS.

---

### Task 6: Board export button

**Files:**
- Modify: `src/ui/KanbanBoard.svelte`
- Test: `tests/ui/KanbanBoard.test.ts`

**Interfaces:**
- Produces: `onExport(): void` prop; `data-testid="export-button"` rendered between refresh and create.

- [ ] **Step 1: Write the failing tests**

Add `onExport: vi.fn()` to `BoardProps`/`baseProps`, `export: "导出"` to `setMessages`, and:

```ts
it("places the export button between refresh and new task", () => {
    const { getByTestId } = render(KanbanBoard, { props: baseProps([]) });
    const refresh = getByTestId("refresh-button");
    const exportButton = getByTestId("export-button");
    const create = getByTestId("create-button");
    expect(refresh.nextElementSibling).toBe(exportButton);
    expect(exportButton.nextElementSibling).toBe(create);
});

it("calls onExport when clicked and disables it while loading", async () => {
    const onExport = vi.fn();
    const { getByTestId } = render(KanbanBoard, { props: { ...baseProps([]), onExport } });
    await fireEvent.click(getByTestId("export-button"));
    expect(onExport).toHaveBeenCalledTimes(1);

    const loading = render(KanbanBoard, {
        props: { ...baseProps([]), loading: true, onExport }
    });
    expect((loading.getByTestId("export-button") as HTMLButtonElement).disabled).toBe(true);
});
```

For the disabled check, render with `{ ...baseProps([]), loading: true, onExport }` in a separate assertion (or `rerender`) and expect `(getByTestId("export-button") as HTMLButtonElement).disabled` to be `true`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanBoard.test.ts`
Expected: FAIL because no `export-button` test id exists.

- [ ] **Step 3: Implement the button**

Add `onExport` to the props type/destructuring. Insert before the create button:

```svelte
<button class="kanban-button kanban-button-export" data-testid="export-button" type="button" disabled={loading} onclick={onExport}>
    <svg class="kanban-button-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2.2v7.2m0 0L5 6.6m3 2.8 3-2.8M3.2 11.2v2.2h9.6v-2.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <span>{t("export", "导出")}</span>
</button>
```

Scoped style: `.kanban-button-export { display: inline-flex; align-items: center; gap: 4px; }`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanBoard.test.ts`
Expected: PASS.

---

### Task 7: Export confirmation dialog

**Files:**
- Create: `src/ui/ExportDialog.svelte`
- Test: `tests/ui/ExportDialog.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers, Task 2 types (`ExportRange`, `ExportLogOrder`), `formatMonthShortLabel`, `parseDateStr` not needed, `t`, `tf`.
- Produces:
  - Props `{ open: boolean; tasks: Task[]; today: DateStr; onSubmit(options: { range: ExportRange; logOrder: ExportLogOrder; includeAuto: boolean }): Promise<boolean>; onCancel(): void }`
  - Test ids: `export-dialog`, `export-range-all`, `export-range-custom`, `export-range-details`, `export-start-year`, `export-start-month`, `export-end-year`, `export-end-month`, `export-range-count`, `export-order-desc`, `export-order-asc`, `export-include-auto`, `export-filename`, `export-confirm-button`, `export-cancel-button`.

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/ExportDialog.test.ts`; call `setMessages` with the dialog keys and `columnTodo`/`columnDoing`/`columnDone`/`columnCancelled`, priority labels, `cancel: "取消"`. Use a `task()` factory with `start` overrides. Tests:

```ts
const TODAY = "2026-12-10";
const tasks = [
    task({ id: "a", start: "2025-11-18" }),
    task({ id: "b", start: "2026-12-08" }),
    task({ id: "c", start: "2026-12-09" })
];

it("defaults to all tasks and shows live counts and file name", () => {
    const { getByTestId, getByText } = render(ExportDialog, { props: { open: true, tasks, today: TODAY, onSubmit: vi.fn(), onCancel: vi.fn() } });
    expect((getByTestId("export-range-all") as HTMLInputElement).checked).toBe(true);
    expect(getByText("将导出 3 个任务，来自 3 篇日记")).toBeTruthy();
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.md");
    expect(getByTestId("export-confirm-button").textContent).toContain("导出 3 个任务");
});

it("filters by the selected month pair", async () => {
    const { getByTestId, getByText } = render(...);
    await fireEvent.click(getByTestId("export-range-custom"));
    await fireEvent.change(getByTestId("export-start-year"), { target: { value: "2025" } });
    await fireEvent.change(getByTestId("export-start-month"), { target: { value: "11" } });
    await fireEvent.change(getByTestId("export-end-year"), { target: { value: "2025" } });
    await fireEvent.change(getByTestId("export-end-month"), { target: { value: "12" } });
    expect(getByText("将导出 1 个任务，来自 1 篇日记")).toBeTruthy();
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2025-11_2025-12.md");
});

it("disables export for an invalid or empty range", async () => {
    // range 2026-06 → 2025-01: count text = 开始年月不能晚于结束年月, button disabled
    // range 2026-01 → 2026-01 with no January tasks: 该范围内没有任务, button disabled
});

it("submits the selected options", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const { getByTestId } = render(...);
    await fireEvent.click(getByTestId("export-order-asc"));
    await fireEvent.click(getByTestId("export-include-auto"));
    await fireEvent.click(getByTestId("export-confirm-button"));
    expect(onSubmit).toHaveBeenCalledWith({
        range: { mode: "all", startYear: "2026", startMonth: "01", endYear: "2026", endMonth: "12" },
        logOrder: "asc",
        includeAuto: true
    });
});

it("offers the task years plus the current year, newest first", () => {
    // options text: ["2026 年", "2025 年"]
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/ui/ExportDialog.test.ts`
Expected: FAIL because the component does not exist.

- [ ] **Step 3: Implement `ExportDialog.svelte`**

- Reset on open with an `$effect` that only reads `open`/`today`: `mode = "all"`, both years = `today.slice(0, 4)`, start month `"01"`, end month `"12"`, `logOrder = "desc"`, `includeAuto = false`.
- `range = $derived<ExportRange>({ mode, startYear, startMonth, endYear, endMonth })`; `filtered = $derived(filterTasksByRange(tasks, range))`; `invalid = $derived(isExportRangeInvalid(range))`; `years = $derived(exportYearOptions(tasks, today))`; `notes = $derived(countExportNotes(filtered))`; `fileName = $derived(exportFileName(range, today))`.
- Count text: invalid → `t("exportRangeInvalid")`; `filtered.length === 0` → `t("exportRangeEmpty")`; else `tf("exportCount", { tasks: filtered.length, notes })`.
- Confirm text: `exporting` → `t("exporting")`; invalid → `t("exportInvalidButton")`; empty → `t("exportEmptyButton")`; else `tf("exportConfirm", { count })`; disabled while submitting/invalid/empty.
- Use `bind:group` for the radio pair with a module-level unique name (`let dialogSeq = 0; const radioName = \`export-range-${++dialogSeq}\`;`). Month `<option value="">{t("exportWholeYear")}</option>` plus `01`–`12` labeled by `formatMonthShortLabel(\`2026-${month}\`)`.
- Escape closes only when open and not submitting (`<svelte:window onkeydown={...} />` at top level); backdrop click cancels; form submit calls `onSubmit` and guards with a local `submitting` flag.
- Layout: fixed backdrop z-index 30, `min(460px, calc(100vw - 32px))`, max-height `calc(100vh - 32px)`, scrollable; section label 12px bold; sort switch reuses the detail segmented style; disabled confirm at 0.55 opacity.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/ui/ExportDialog.test.ts`
Expected: PASS.

---

### Task 8: Cross-environment file save helper

**Files:**
- Create: `src/ui/saveFile.ts`
- Test: `tests/ui/saveFile.test.ts`

**Interfaces:**
- Produces: `type SaveResult = "saved" | "cancelled"`; `isElectron(): boolean`; `saveTextFile(fileName: string, text: string): Promise<SaveResult>`.

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/saveFile.test.ts`. Stub `URL.createObjectURL`/`revokeObjectURL` and spy `HTMLAnchorElement.prototype.click` in `beforeEach`, restore in `afterEach`:

```ts
it("uses the file picker in a browser and writes the blob", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    (window as any).showSaveFilePicker = vi.fn().mockResolvedValue({ createWritable: async () => ({ write, close }) });
    await expect(saveTextFile("a.md", "# hi")).resolves.toBe("saved");
    expect(write).toHaveBeenCalledWith(expect.any(Blob));
    expect(clickSpy).not.toHaveBeenCalled();
});

it("falls back to an anchor when no picker exists", async () => {
    await expect(saveTextFile("a.md", "# hi")).resolves.toBe("saved");
    expect(clickSpy).toHaveBeenCalledTimes(1);
});

it("reports a cancelled picker without downloading", async () => {
    const error = new DOMException("aborted", "AbortError");
    (window as any).showSaveFilePicker = vi.fn().mockRejectedValue(error);
    await expect(saveTextFile("a.md", "x")).resolves.toBe("cancelled");
    expect(clickSpy).not.toHaveBeenCalled();
});

it("skips the picker in Electron", async () => {
    Object.defineProperty(window.navigator, "userAgent", { value: "Mozilla/5.0 Electron/44", configurable: true });
    const picker = vi.fn();
    (window as any).showSaveFilePicker = picker;
    await saveTextFile("a.md", "x");
    expect(picker).not.toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/ui/saveFile.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement `src/ui/saveFile.ts`**

- `isElectron` tests `/electron/i` against `navigator.userAgent` (guard for missing `navigator`).
- Build `new Blob([text], { type: "text/markdown;charset=utf-8" })`.
- Browser + `showSaveFilePicker`: call with `{ suggestedName: fileName, types: [{ description: "Markdown", accept: { "text/markdown": [".md"] } }] }`; write and close; return `"saved"`. On `DOMException` named `AbortError` return `"cancelled"`; on any other error fall through to the anchor.
- Anchor fallback: `URL.createObjectURL(blob)`, hidden anchor with `download = fileName`, append/click/remove, revoke in a `setTimeout(..., 0)`; return `"saved"`.
- Declare minimal local interfaces for the picker/handle so no DOM lib version assumptions are needed.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/ui/saveFile.test.ts`
Expected: PASS.

---

### Task 9: Wire export into the container

**Files:**
- Modify: `src/ui/KanbanTab.svelte`
- Test: `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `ExportDialog`, `buildExportMarkdown`, `filterTasksByRange`, `exportFileName`, `loadLogsForTasks`, `saveTextFile`, `tf`, `showMessage`.
- Produces: export orchestration; no exported symbols.

- [ ] **Step 1: Write the failing tests**

In `tests/ui/KanbanTab.test.ts`:

1. Add `loadLogsForTasks: vi.fn()` to the `@/model/logs` mock factory and import it.
2. Add `vi.mock("@/ui/saveFile", () => ({ saveTextFile: vi.fn() }))` and import `saveTextFile`.
3. In `beforeEach`, `vi.mocked(loadLogsForTasks).mockResolvedValue(new Map())` and `vi.mocked(saveTextFile).mockResolvedValue("saved")`.
4. Add `export: "导出"`, `exportDialogTitle: "导出日记任务"`, `exportConfirm: "导出 {count} 个任务"`, `exportCount: "将导出 {tasks} 个任务，来自 {notes} 篇日记"`, `exportRangeAll: "全部任务"`, `exportRangeCustom: "指定范围"`, `exportSuccess: "已导出 {count} 个任务：{fileName}"`, `exportFailed: "导出失败"` to `setMessages`.
5. Tests:

```ts
it("opens the export dialog and saves the generated Markdown", async () => {
    vi.mocked(loadTasks).mockResolvedValue([task({ title: "写周报" })]);
    const { getByTestId } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

    await fireEvent.click(getByTestId("export-button"));
    await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
    expect(getByTestId("export-range-count").textContent).toContain("1 个任务");

    await fireEvent.click(getByTestId("export-confirm-button"));
    await waitFor(() => expect(saveTextFile).toHaveBeenCalledTimes(1));
    expect(loadLogsForTasks).toHaveBeenCalledWith(["t1"]);
    const [fileName, markdown] = vi.mocked(saveTextFile).mock.calls[0];
    expect(fileName).toBe(`日记任务导出-${todayStr()}.md`);
    expect(markdown).toContain("- [ ] 写周报");
    await waitFor(() => expect(showMessage).toHaveBeenCalled());
});

it("keeps the dialog open when saving fails", async () => {
    vi.mocked(loadTasks).mockResolvedValue([task()]);
    vi.mocked(saveTextFile).mockRejectedValue(new Error("disk full"));
    const { getByTestId } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("export-button"));
    await fireEvent.click(getByTestId("export-confirm-button"));
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining("导出失败"), 5000, "error"));
    expect(getByTestId("export-dialog")).toBeTruthy();
});

it("refuses to open export without a configured notebook", async () => {
    settingsStore.set({ ...DEFAULT_SETTINGS });
    const { getByTestId, queryByTestId } = renderTab();
    await fireEvent.click(getByTestId("export-button"));
    expect(queryByTestId("export-dialog")).toBeNull();
    expect(showMessage).toHaveBeenCalledWith("请先选择并配置日记笔记本", 4000, "error");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts`
Expected: FAIL because the container does not open the dialog or call the saver.

- [ ] **Step 3: Implement the orchestration in `KanbanTab.svelte`**

- Add `let exportOpen = $state(false);` and `let exporting = $state(false);`.
- `handleExportOpen()`: show `notebookNotConfigured` when no notebook, else `exportOpen = true`.
- `handleExportSubmit({ range, logOrder, includeAuto })`: guard `exporting`; `const filtered = filterTasksByRange(board.tasks, range)`; load `loadLogsForTasks(filtered.map((task) => task.id))`; build with `buildExportMarkdown({ tasks: board.tasks, logsByTask, range, logOrder, includeAuto, priorityLabels: settings.priorityLabels })`; `const fileName = exportFileName(range, filter.today)`; `await saveTextFile(fileName, markdown)`; close the dialog; on `"saved"` show `tf("exportSuccess", { count: filtered.length, fileName })`; return `true`. On error show `` `${t("exportFailed")}: ${String(err)}` `` with 5000 ms error and return `false`. Reset `exporting` in `finally`.
- Pass `onExport={handleExportOpen}` to `KanbanBoard`; render `<ExportDialog open={exportOpen} tasks={board.tasks} today={filter.today} onSubmit={handleExportSubmit} onCancel={() => (exportOpen = false)} />` after `CreateTaskDialog`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts`
Expected: PASS.

---

### Task 10: Full verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full test suite**

Run: `./node_modules/.bin/vitest run`
Expected: all tests pass (previously 615; new tests increase the count).

- [ ] **Step 2: Run type and Svelte checks**

Run: `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/svelte-check --tsconfig ./tsconfig.json`
Expected: 0 errors, 0 warnings.

- [ ] **Step 3: Build production artifacts**

Run: `./node_modules/.bin/vite build`
Expected: build succeeds and writes `dist/`.

- [ ] **Step 4: Report results**

State the test count, check output, and build result. Do not claim success without pasting the actual command output.
