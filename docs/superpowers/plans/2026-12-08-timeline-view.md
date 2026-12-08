# Timeline View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a second "时间线" view to the task tab that lays tasks out on a serpentine thread by start date, with same-day title lists, year marker nodes, and the arrowhead at the future end.

**Architecture:** Pure timeline math lives in `src/model/timeline.ts` (grouping, serpentine rows, SVG spine geometry) and is unit-tested; `src/ui/TimelineView.svelte` renders it from the existing filtered task list; `KanbanBoard.svelte` gains a local board/timeline switch and keeps the shared topbar, filters, and store. No kernel or data-model changes.

**Tech Stack:** Svelte 5 runes, TypeScript (strict, `verbatimModuleSyntax`), Vitest + `@testing-library/svelte` + jsdom, dayjs, SiYuan theme CSS variables.

**Spec:** `docs/superpowers/specs/2026-12-08-timeline-view-design.md` (approved design mockup: `docs/mockups/2026-12-08-timeline-serpentine.html`; base architecture: `docs/superpowers/specs/2026-12-07-siyuan-daily-todo-plugin-design.md`)

## Global Constraints

- pnpm 11, Node 26. Test with `pnpm test`; gate with `pnpm check` (`tsc --noEmit && svelte-check`).
- 4-space indentation, TypeScript strict, `import type` for type-only imports, `@/` path alias.
- `src/model/` must not import DOM/Svelte; `siyuan` imports there must be type-only. Timeline model code is pure.
- Every user-visible string goes through `t()` or `tf()`; add each key to both `i18n/zh_CN.json` and `i18n/en_US.json` with identical key sets. No `{@html}` for user-entered text.
- Timeline reads existing tasks only: no SQL, no block attributes, no `loadTasks` changes. `task.start` is the only date used for placement.
- Components use Svelte 5 runes (`$props`, `$state`, `$derived`, `$effect`); no stores for local view state.
- Every commit message ends with: `Co-Authored-By: Claude Code <noreply@anthropic.com>`.
- Tests mirror the source layout. Component tests call `setMessages(..., "zh_CN")`; `tests/setup.ts` cleans up after each test.

## Review Focus

1. Empty period / no tasks: `timelineEmpty` shows, no broken spine (`buildTimelineSpine` returns `null`). Tests: Task 3 null geometry, Task 4 empty state.
2. Same-day counts 1, 2, 3, 4+: one task is a single card; 2–3 are listed in the day card; 4+ shows three titles plus `还有 N 项…`; the popover lists every task. Tests: Task 4, Task 6.
3. Year boundaries within one row, at a row wrap, with only one year, or with a missing first date: one node per crossing, never duplicated or misplaced. Tests: Task 3 geometry, Task 5 labels.
4. Today outside the selected period or shared filter: the "今天" button switches the period and highlights today's node without crashing. Test: Task 7.
5. Narrow or resized canvas: edge turns and the spine follow the canvas width; labels stay legible. Tests: Task 3 widths, Task 5 measurement.

---

### Task 1: i18n interpolation, date labels, and timeline strings

**Files:**
- Modify: `src/i18n.ts`, `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/i18n.test.ts`

**Interfaces:**
- Consumes: `parseDateStr` from `@/model/dates`.
- Produces: `tf(key: string, values: Record<string, string | number>): string`; `formatMonthShortLabel(month: string): string` (`"2026-12"` → `"12月"` / `"Dec"`); `formatMonthDayLabel(date: string): string` (`"2026-12-07"` → `"12月7日"` / `"December 7"`).

- [ ] **Step 1: Write the failing tests**

Replace the i18n import in `tests/i18n.test.ts` with the expanded import, then append:

```ts
import {
    formatMonthDayLabel,
    formatMonthLabel,
    formatMonthShortLabel,
    setMessages,
    t,
    tf
} from "@/i18n";

describe("tf", () => {
    it("interpolates named placeholders and leaves unknown placeholders", () => {
        setMessages({ greet: "Hi {name}", keep: "{missing}" });
        expect(tf("greet", { name: "Ada" })).toBe("Hi Ada");
        expect(tf("keep", {})).toBe("{missing}");
        expect(tf("absent", {})).toBe("absent");
    });
});

describe("timeline date labels", () => {
    it("formats short month and month-day labels by locale", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthShortLabel("2026-12")).toBe("12月");
        expect(formatMonthDayLabel("2026-12-07")).toBe("12月7日");
        setMessages({}, "en_US");
        expect(formatMonthShortLabel("2026-12")).toBe("Dec");
        expect(formatMonthDayLabel("2026-12-07")).toBe("December 7");
    });

    it("returns malformed values unchanged", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthShortLabel("2026-12-07")).toBe("2026-12-07");
        expect(formatMonthDayLabel("not-a-date")).toBe("not-a-date");
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/i18n.test.ts -t "tf"` and `pnpm test tests/i18n.test.ts -t "timeline date labels"`.
Expected: FAIL because the helpers are not exported.

- [ ] **Step 3: Implement the helpers and strings**

In `src/i18n.ts`, add `import { parseDateStr } from "@/model/dates";`. `tf` replaces `{name}` placeholders from `values` and leaves unknown names as-is. Both formatters use the existing `currentLocale()`; `formatMonthShortLabel` validates `/^(\d{4})-(\d{2})$/` and returns the input unchanged otherwise; `formatMonthDayLabel` wraps `parseDateStr`/`Intl` in try/catch and returns the input on failure. Use `Intl.DateTimeFormat(locale, { month: "short" })` and `{ month: "long", day: "numeric" }`.

Add these keys to both locale files (`zh_CN` / `en_US` values):

```json
"viewSwitch": "切换视图" / "Switch view"
"viewBoard": "看板" / "Board"
"viewTimeline": "时间线" / "Timeline"
"timelineRecentFirst": "最近在前" / "Most recent first"
"timelineSameDay": "同日 {count} 项" / "Same day · {count} tasks"
"timelineMore": "还有 {count} 项…" / "{count} more…"
"timelineExpand": "展开" / "Open"
"timelineOpenDay": "展开 {date} 的 {count} 项任务" / "Open the {count} tasks on {date}"
"timelineCloseDay": "关闭任务展开层" / "Close the task list"
"timelineIndex": "时间索引" / "Time index"
"timelineEmpty": "该时间段暂无任务" / "No tasks in this period"
"timelineItemCount": "{count} 项" / "{count} items"
"timelineDayCount": "{count} 天" / "{count} days"
"timelineRowCount": "{count} 行" / "{count} rows"
"timelineYear": "{year}年" / "{year}"
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/i18n.test.ts`. Expected: PASS, including locale parity.

- [ ] **Step 5: Commit**

```bash
git add src/i18n.ts i18n/zh_CN.json i18n/en_US.json tests/i18n.test.ts
git commit -m "feat: add timeline i18n helpers and strings" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: Group tasks by day and pack serpentine rows

**Files:**
- Create: `src/model/timeline.ts`
- Create: `tests/model/timeline.test.ts`

**Interfaces:**
- Consumes: `Task`, `sortTasks` from `@/model/tasks`; `DateStr`, `compareDates` from `@/model/dates`.
- Produces: `TimelineDayGroup { date: DateStr; tasks: Task[] }`; `groupTasksByDay(tasks: Task[]): TimelineDayGroup[]`; `TimelineRow { ltr: boolean; days: TimelineDayGroup[] }`; `buildTimelineRows(days: TimelineDayGroup[]): TimelineRow[]`; `TimelineMonthBucket { month: string; count: number }`; `TimelineYearGroup { year: string; count: number; months: TimelineMonthBucket[] }`; `groupTasksByYear(tasks: Task[]): TimelineYearGroup[]`.

- [ ] **Step 1: Write the failing tests**

Create `tests/model/timeline.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Task } from "@/model/tasks";
import { buildTimelineRows, groupTasksByDay, groupTasksByYear } from "@/model/timeline";

function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `Task ${id}`,
        start,
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-01-01 00:00",
        docId: `doc-${id}`,
        docDate: start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function day(date: string) {
    return { date, tasks: [] as Task[] };
}

describe("groupTasksByDay", () => {
    it("groups by start date, newest first, priority-sorted within a day", () => {
        const groups = groupTasksByDay([
            task("a", "2026-12-07", { priority: "2" }),
            task("b", "2026-12-08", { priority: "0" }),
            task("c", "2026-12-07", { priority: "0" })
        ]);
        expect(groups.map((group) => group.date)).toEqual(["2026-12-08", "2026-12-07"]);
        expect(groups[1].tasks.map((item) => item.id)).toEqual(["c", "a"]);
    });
});

describe("buildTimelineRows", () => {
    it("returns no rows for no days", () => {
        expect(buildTimelineRows([])).toEqual([]);
    });

    it("packs 20 days into four serpentine rows of five", () => {
        const days = Array.from({ length: 20 }, (_, index) =>
            day(`2026-12-${String(20 - index).padStart(2, "0")}`)
        );
        const rows = buildTimelineRows(days);
        expect(rows.map((row) => row.days.length)).toEqual([5, 5, 5, 5]);
        expect(rows.map((row) => row.ltr)).toEqual([true, false, true, false]);
    });

    it("splits seven days into two rows", () => {
        const days = Array.from({ length: 7 }, (_, index) =>
            day(`2026-12-${String(10 - index).padStart(2, "0")}`)
        );
        expect(buildTimelineRows(days).map((row) => row.days.length)).toEqual([4, 3]);
    });
});

describe("groupTasksByYear", () => {
    it("groups years and months newest first with counts", () => {
        expect(
            groupTasksByYear([
                task("a", "2026-12-01"),
                task("b", "2026-12-08"),
                task("c", "2026-11-03"),
                task("d", "2027-01-04")
            ])
        ).toEqual([
            { year: "2027", count: 1, months: [{ month: "01", count: 1 }] },
            {
                year: "2026",
                count: 3,
                months: [
                    { month: "12", count: 2 },
                    { month: "11", count: 1 }
                ]
            }
        ]);
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/model/timeline.test.ts`. Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the grouping functions**

In `src/model/timeline.ts`:

- `groupTasksByDay`: bucket tasks by `task.start` in a `Map<DateStr, Task[]>`, sort the entries with `compareDates(b, a)`, and map each bucket through `sortTasks`.
- `buildTimelineRows`: return `[]` for no days. `rowCount = Math.min(4, Math.max(1, Math.ceil(days.length / 5)))`; `perRow = Math.max(1, Math.min(6, Math.ceil(days.length / rowCount)))`; slice `days` into rows; `ltr = rowIndex % 2 === 0`.
- `groupTasksByYear`: count years and months from `task.start.slice(0, 4)` / `slice(5, 7)`; sort years descending, then each year's months descending; emit `{ year, count, months: [{ month, count }] }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/model/timeline.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/timeline.ts tests/model/timeline.test.ts
git commit -m "feat: group timeline tasks by day, rows, and year" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: Build the serpentine spine geometry, year nodes, and future arrow

**Files:**
- Modify: `src/model/timeline.ts`
- Modify: `tests/model/timeline.test.ts`

**Interfaces:**
- Produces:

```ts
export interface TimelineDot { x: number; y: number; date: DateStr }
export interface TimelineRowLayout { ltr: boolean; dots: TimelineDot[] }
export interface TimelineYearNode { x: number; y: number; year: string; atStart: boolean; labelX: number }
export interface TimelineSpine {
    path: string;
    futureArrowPath: string;
    terminal: { x: number; y: number };
    yearNodes: TimelineYearNode[];
}
export const TIMELINE_EXTENSION = 30;
export const TIMELINE_ARROW_LENGTH = 26;
export const TIMELINE_EDGE_INSET = 20;
export const TIMELINE_YEAR_LABEL_OFFSET = 18;
export function buildTimelineSpine(rows: TimelineRowLayout[], width: number): TimelineSpine | null;
```

- [ ] **Step 1: Write the failing tests**

Add `buildTimelineSpine` to the existing `@/model/timeline` import, then append to `tests/model/timeline.test.ts`:

```ts
const dot = (x: number, y: number, date: string) => ({ x, y, date });

describe("buildTimelineSpine", () => {
    it("starts at the future end and closes with a terminal dot at the oldest end", () => {
        const spine = buildTimelineSpine(
            [{ ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] }],
            400
        );
        expect(spine).not.toBeNull();
        expect(spine!.path).toBe("M 70 50 L 100 50 L 200 50 L 230 50");
        expect(spine!.futureArrowPath).toBe("M 70 50 L 44 50");
        expect(spine!.terminal).toEqual({ x: 230, y: 50 });
        expect(spine!.yearNodes).toEqual([
            { x: 70, y: 50, year: "2026", atStart: true, labelX: 52 }
        ]);
    });

    it("marks the start year and puts a year node between years", () => {
        const spine = buildTimelineSpine(
            [{ ltr: true, dots: [dot(100, 50, "2027-01-04"), dot(200, 50, "2026-12-29")] }],
            400
        );
        expect(spine!.yearNodes).toEqual([
            { x: 70, y: 50, year: "2027", atStart: true, labelX: 52 },
            { x: 150, y: 50, year: "2026", atStart: false, labelX: 150 }
        ]);
    });

    it("turns at the canvas edge and ends left on an rtl row", () => {
        const spine = buildTimelineSpine(
            [
                { ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] },
                { ltr: false, dots: [dot(300, 150, "2026-12-05"), dot(100, 150, "2026-12-04")] }
            ],
            400
        );
        expect(spine!.path).toContain("Q 380 50 380 60");
        expect(spine!.path).toContain("Q 380 150 380 140");
        expect(spine!.terminal).toEqual({ x: 70, y: 150 });
    });

    it("recomputes edge turns for a narrower canvas", () => {
        const rows = [
            { ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] },
            { ltr: false, dots: [dot(300, 150, "2026-12-05"), dot(100, 150, "2026-12-04")] }
        ];
        expect(buildTimelineSpine(rows, 1200)!.path).toContain("Q 1180 50 1180 60");
        expect(buildTimelineSpine(rows, 400)!.path).toContain("Q 380 50 380 60");
    });

    it("returns null when there are no dots", () => {
        expect(buildTimelineSpine([], 400)).toBeNull();
        expect(buildTimelineSpine([{ ltr: true, dots: [] }], 400)).toBeNull();
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/model/timeline.test.ts -t "buildTimelineSpine"`. Expected: FAIL because the function is not exported.

- [ ] **Step 3: Implement the geometry**

Translate the mockup's `drawSpine` into a pure function (no DOM, no input mutation):

- Filter to rows with dots; return `null` if none.
- Start at `startX = first.x + startDir * TIMELINE_EXTENSION`, where `startDir = firstRow.ltr ? -1 : 1`; begin the path there and line to the first dot.
- Walk every row in order; connect dots. Between rows, turn at `edgeX = ltr ? width - TIMELINE_EDGE_INSET : TIMELINE_EDGE_INSET` with a 10px corner radius: line to `edgeX - direction * 10`, quadratic through `(edgeX, end.y)`, vertical to `next.y - 10`, quadratic through `(edgeX, next.y)`, line to the next dot.
- End the path at `endX = last.x + (lastRow.ltr ? 1 : -1) * TIMELINE_EXTENSION`; the terminal is `{ x: endX, y: last.y }`.
- Year nodes: if the first dot has a date, push `{ x: startX, y: first.y, year: firstYear, atStart: true, labelX: startX + startDir * TIMELINE_YEAR_LABEL_OFFSET }`. Walk consecutive dots in path order (each paired with its row index); when the year changes, push `{ x: sameRow ? midpointX : edgeX, y: midpointY, year: currentYear, atStart: false, labelX: x }`. Skip empty dates. Same row uses `(previous.x + current.x) / 2`; a row wrap uses the `edgeX` of the previous row.
- `futureArrowPath` is a separate spur: `M ${startX} ${first.y} L ${startX + startDir * TIMELINE_ARROW_LENGTH} ${first.y}`.
- Return `{ path, futureArrowPath, terminal, yearNodes }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/model/timeline.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/timeline.ts tests/model/timeline.test.ts
git commit -m "feat: build serpentine timeline spine geometry" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: Render the timeline view, day nodes, and same-day title lists

**Files:**
- Create: `src/ui/TimelineView.svelte`
- Create: `tests/ui/TimelineView.test.ts`

**Interfaces:**
- Props: `{ tasks: Task[]; filter: TaskFilter; onOpenDetail(taskId: string): void }`. `tasks` is already filtered by the shared filters; the component only applies its local period later (Task 7).
- Produces testids: `timeline-view`, `timeline-stats`, `timeline-task-{id}`, `timeline-day-{date}`; class hooks `.timeline-node[data-date]`, `.node-dot`, `.node-card`, `.day-card`, `.timeline-empty`.

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/TimelineView.test.ts`:

```ts
import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { Task, TaskFilter } from "@/model/tasks";
import TimelineView from "@/ui/TimelineView.svelte";

setMessages(
    {
        filterAll: "全部",
        filterToday: "今天",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        timelineRecentFirst: "最近在前",
        timelineSameDay: "同日 {count} 项",
        timelineMore: "还有 {count} 项…",
        timelineExpand: "展开",
        timelineEmpty: "该时间段暂无任务",
        timelineItemCount: "{count} 项",
        timelineDayCount: "{count} 天",
        timelineRowCount: "{count} 行",
        timelineIndex: "时间索引",
        timelineYear: "{year}年",
        monthCurrent: "本月",
        timelineCloseDay: "关闭任务展开层",
        timelineOpenDay: "展开 {date} 的 {count} 项任务"
    },
    "zh_CN"
);

const filter: TaskFilter = {
    scope: "all",
    priority: "all",
    search: "",
    today: "2026-12-07"
};

function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `Task ${id}`,
        start,
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-01-01 00:00",
        docId: `doc-${id}`,
        docDate: start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

describe("TimelineView", () => {
    it("lists every title in a same-day card", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("Task a");
        expect(card.textContent).toContain("Task b");
        expect(card.textContent).toContain("同日 2 项");
    });

    it("shows three titles plus the remaining count on a busy day", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: ["a", "b", "c", "d"].map((id) => task(id, "2026-12-07")),
                filter,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("Task a");
        expect(card.textContent).toContain("Task b");
        expect(card.textContent).toContain("Task c");
        expect(card.textContent).not.toContain("Task d");
        expect(card.textContent).toContain("还有 1 项…");
    });

    it("opens a single task's detail on click and keyboard", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TimelineView, {
            props: { tasks: [task("a", "2026-12-07")], filter, onOpenDetail }
        });
        await fireEvent.click(getByTestId("timeline-task-a"));
        expect(onOpenDetail).toHaveBeenCalledWith("a");
        await fireEvent.keyDown(getByTestId("timeline-task-a"), { key: "Enter" });
        expect(onOpenDetail).toHaveBeenCalledTimes(2);
    });

    it("shows the empty state when there are no tasks", () => {
        const { getByText } = render(TimelineView, {
            props: { tasks: [], filter, onOpenDetail: vi.fn() }
        });
        expect(getByText("该时间段暂无任务")).toBeTruthy();
    });

    it("marks today and renders item, day, and row stats", () => {
        const { container, getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-06")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        expect(container.querySelector(".timeline-node.is-today")).toBeTruthy();
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("2 项");
        expect(stats.textContent).toContain("2 天");
        expect(stats.textContent).toContain("1 行");
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/ui/TimelineView.test.ts`. Expected: FAIL because the component does not exist.

- [ ] **Step 3: Implement the view skeleton**

Script: `t`, `tf`, `formatMmDd`; `groupTasksByDay`, `buildTimelineRows`, `type TimelineDayGroup`; `$props` as above. Derive `days`, `rows`. Helpers:

- `dayLabel(group)` → `formatMmDd(date).replace("-", "/")`, prefixed with `今天 · ` when `group.date === filter.today`.
- `statusLabel(status)` → `t("column" + status[0].toUpperCase() + status.slice(1))`.
- `openSingle(task)` → `onOpenDetail(task.id)`; `handleTaskKeydown` handles Enter/Space.

Markup structure (classes/testids are the contract; styling comes from the mockup):

```
div.timeline-view[data-testid=timeline-view]
  div.timeline-toolbar
    div.timeline-toolbar-left
      span.timeline-filter[data-testid=timeline-filter]  → t("filterAll")
      span.timeline-order                                → t("timelineRecentFirst")
      div.timeline-stats[data-testid=timeline-stats]     → tf item/day/row counts
    div.timeline-legend  → 4 status dots + today
  div.timeline-layout > main.timeline-canvas
    section.timeline-row[.is-rtl] > div.timeline-row-inner
      per day: div.timeline-node[data-date][.is-today][.is-stack]
        span.node-date[.is-today]  → dayLabel
        span.node-dot-wrap > span.node-dot.status-{status}[.is-stack][.is-today]
        span.node-stem
        one task: article.node-card.status-{status}.prio-{priority}[role=button][tabindex=0][data-testid=timeline-task-{id}]
          .card-head: .card-title (title attr) + .prio-pill "P{priority}"
          .card-foot: .status-label + .progress-text (when doing/done/progress>0)
          .card-progress > .card-progress-fill (width {progress}%)
        many tasks: div.node-card.day-card[role=button][tabindex=0][data-testid=timeline-day-{date}][aria-haspopup=dialog]
          .day-card-head: .day-card-count (tf timelineSameDay) + .day-card-hint (展开 ›)
          ul.day-title-list: up to 3 li (day-title-dot + day-title-text + day-title-prio "P{n}")
          if more: li.day-title-more → tf timelineMore
    if no days: div.timeline-empty → t("timelineEmpty")
```

The single card's click and Enter/Space call `openSingle`; the stack card gets its handler in Task 6. Style by translating the mockup's classes into the component's scoped `<style>`; map custom properties per the design doc (canvas → `--b3-theme-surface`, card → `--b3-theme-background`, text → `--b3-theme-on-*`, borders → `--b3-border-color`, thread/doing → `--daily-todo-accent`, done `#4b876a`, cancelled `#8d9896`, today `#e5534b`, priorities `#e5534b/#e8a33d/#6b8cae`). Keep node max-width 244px, single card min-height 84px, day card min-height 76px, canvas dot grid 22px, row gap 18px. The view fills the tab: `.timeline-view` flex column, `flex: 1`, `min-height: 0`; `.timeline-layout` and `.timeline-canvas` flex with `min-height: 0`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/ui/TimelineView.test.ts` and `pnpm test tests/i18n.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/TimelineView.svelte tests/ui/TimelineView.test.ts
git commit -m "feat: render timeline day cards and same-day title lists" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: Draw the spine, year nodes, future arrow, and terminal dot

**Files:**
- Modify: `src/ui/TimelineView.svelte`
- Modify: `tests/ui/TimelineView.test.ts`

**Interfaces:**
- Consumes: `buildTimelineSpine`, `TimelineSpine`, `TimelineRowLayout` from Task 3; rendered `.timeline-row`, `.node-dot`, `.timeline-node[data-date]`.
- Produces classes: `.spine-glow`, `.spine-line`, `.spine-future-arrow`, `.spine-terminal`, `.spine-year-ring`, `.spine-year-label`; the future arrow carries `marker-end="url(#timeline-spine-arrow)"`.

- [ ] **Step 1: Write the failing tests**

Update the test import to `import { fireEvent, render, waitFor } from "@testing-library/svelte";`, then append:

```ts
it("draws the future arrow at the future end and the terminal at the oldest end", async () => {
    const { container } = render(TimelineView, {
        props: { tasks: [task("a", "2027-01-04"), task("b", "2026-12-29")], filter, onOpenDetail: vi.fn() }
    });
    await waitFor(() => expect(container.querySelector(".spine-future-arrow")).toBeTruthy());
    const arrow = container.querySelector(".spine-future-arrow");
    expect(arrow?.getAttribute("marker-end")).toBe("url(#timeline-spine-arrow)");
    const main = container.querySelector(".spine-line:not(.spine-future-arrow)");
    expect(main?.getAttribute("marker-end")).toBeNull();
    expect(container.querySelector(".spine-terminal")).toBeTruthy();
});

it("renders the start year and the boundary year as ring nodes", async () => {
    const { container } = render(TimelineView, {
        props: { tasks: [task("a", "2027-01-04"), task("b", "2026-12-29")], filter, onOpenDetail: vi.fn() }
    });
    await waitFor(() =>
        expect(container.querySelectorAll(".spine-year-label")).toHaveLength(2)
    );
    const labels = [...container.querySelectorAll(".spine-year-label")].map((label) => label.textContent);
    expect(labels).toEqual(["2027年", "2026年"]);
    expect(container.querySelectorAll(".spine-year-ring")).toHaveLength(2);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/ui/TimelineView.test.ts -t "future arrow"`. Expected: FAIL because the SVG is absent.

- [ ] **Step 3: Implement measurement and the SVG**

- Bind the canvas: `let canvasEl = $state<HTMLElement>();` with `bind:this={canvasEl}` on `.timeline-canvas`.
- State: `spine: TimelineSpine | null`, `spineWidth`, `spineHeight`.
- `measureSpine()`: read the canvas rect; map each `.timeline-row` to `{ ltr: rowIndex % 2 === 0, dots: [...] }`, reading each `.node-dot`'s canvas-relative center (`rect.left - canvasRect.left + width/2`, same for y) and its date from `dot.closest(".timeline-node")?.dataset.date ?? ""`; drop empty rows; set the size state; `spine = buildTimelineSpine(layouts, rect.width)`.
- Call `measureSpine` from an `$effect` that reads `rows` (so it reruns after period/row changes), and from a second `$effect` that adds a `window` resize listener plus a `ResizeObserver` on the canvas when available (`typeof ResizeObserver !== "undefined"`), with cleanup.
- Render the SVG as the first child of `.timeline-canvas`, `aria-hidden="true"`, `viewBox="0 0 {spineWidth} {spineHeight}"`, width/height bound. Inside `{#if spine}`: the marker defs (`id="timeline-spine-arrow"`, `viewBox 0 0 8 8`, `refX 6.5`, `refY 4`, `markerWidth/Height 5`, `orient auto`, path `M0 0 L8 4 L0 8 Z`); `.spine-glow` with `d={spine.path}`; `.spine-line` with `d={spine.path}` (no marker); `.spine-line.spine-future-arrow` with `d={spine.futureArrowPath}` and the marker-end; `.spine-terminal` circle at `spine.terminal` with `r="3.5"`; then each `spine.yearNodes` as a `.spine-year` group with a `.spine-year-ring` circle (`r="7.5"`) and a `.spine-year-label` text at `x={node.labelX}`, `y={node.y - 12}`, `text-anchor="middle"`, content `tf("timelineYear", { year: node.year })`.
- Styles: translate the mockup's spine styles. `.timeline-spine` absolute inset 0, pointer-events none, overflow visible. Glow: accent stroke 9, opacity 0.07. Line: accent stroke 2, opacity 0.75. Arrowhead: accent fill, opacity 0.85. Terminal: accent fill, opacity 0.8. Year ring: canvas fill, `--timeline-thread-strong` stroke 2.5. Year label: `--timeline-thread-strong`, 10px, weight 700, letter-spacing 0.08em, `paint-order: stroke`, canvas-colored 3px halo. Define `--timeline-thread-strong: color-mix(in srgb, var(--daily-todo-accent, #409eba) 75%, var(--b3-theme-on-background, #1f2328));` on the view.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/ui/TimelineView.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/TimelineView.svelte tests/ui/TimelineView.test.ts
git commit -m "feat: draw timeline spine with year nodes and future arrow" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: Expand a same-day card into the full task list

**Files:**
- Create: `src/ui/TimelineDayPopover.svelte`
- Create: `tests/ui/TimelineDayPopover.test.ts`
- Modify: `src/ui/TimelineView.svelte`, `tests/ui/TimelineView.test.ts`

**Interfaces:**
- Popover props: `{ group: TimelineDayGroup; today: DateStr; anchor: { left: number; top: number; bottom: number }; onClose(): void; onOpenTask(taskId: string): void }`.
- Consumes `formatMonthDayLabel` from Task 1.

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/TimelineDayPopover.test.ts`:

```ts
import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { Task } from "@/model/tasks";
import TimelineDayPopover from "@/ui/TimelineDayPopover.svelte";

setMessages(
    {
        filterToday: "今天",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        timelineCloseDay: "关闭任务展开层",
        timelineItemCount: "{count} 项"
    },
    "zh_CN"
);

function task(id: string, title: string): Task {
    return {
        id, title, start: "2026-12-07", end: "", status: "todo", priority: "2",
        created: "2026-01-01 00:00", docId: `doc-${id}`, docDate: "2026-12-07",
        logCount: 0, marker: " ", progress: 0, description: ""
    };
}

describe("TimelineDayPopover", () => {
    it("lists every task and opens one", async () => {
        const onOpenTask = vi.fn();
        const { getByRole, getByText } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", tasks: [task("a", "Alpha"), task("b", "Beta")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose: vi.fn(),
                onOpenTask
            }
        });
        expect(getByRole("dialog")).toBeTruthy();
        expect(getByText("Alpha")).toBeTruthy();
        expect(getByText("Beta")).toBeTruthy();
        await fireEvent.click(getByText("Alpha"));
        expect(onOpenTask).toHaveBeenCalledWith("a");
    });

    it("closes from the close button, the backdrop, and Escape", async () => {
        const onClose = vi.fn();
        const { getByRole, getByTestId } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", tasks: [task("a", "Alpha")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose,
                onOpenTask: vi.fn()
            }
        });
        await fireEvent.click(getByRole("button", { name: "关闭任务展开层" }));
        expect(onClose).toHaveBeenCalledTimes(1);
        await fireEvent.click(getByTestId("timeline-popover-backdrop"));
        expect(onClose).toHaveBeenCalledTimes(2);
        await fireEvent.keyDown(document, { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(3);
    });
});
```

Append to `tests/ui/TimelineView.test.ts`:

```ts
it("opens the day popover from a same-day card", async () => {
    const onOpenDetail = vi.fn();
    const { getByTestId, getByRole } = render(TimelineView, {
        props: {
            tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
            filter,
            onOpenDetail
        }
    });
    await fireEvent.click(getByTestId("timeline-day-2026-12-07"));
    expect(getByRole("dialog")).toBeTruthy();
    await fireEvent.click(getByRole("button", { name: /Task a/ }));
    expect(onOpenDetail).toHaveBeenCalledWith("a");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/ui/TimelineDayPopover.test.ts` (component missing) and `pnpm test tests/ui/TimelineView.test.ts -t "day popover"` (no handler). Expected: FAIL.

- [ ] **Step 3: Implement the popover and wire it in**

Popover: backdrop (`data-testid="timeline-popover-backdrop"`, click closes) plus a fixed 304px panel with `role="dialog"`, `aria-modal="false"`; header with `formatMonthDayLabel(group.date)`, a today chip when `group.date === today`, `tf("timelineItemCount", { count })`, and a close button (`aria-label={t("timelineCloseDay")}`); a list of task buttons showing status dot, title, priority pill, status label, and progress; each click calls `onOpenTask(task.id)`. Position from `anchor` + viewport size: above when it fits, below otherwise, clamped to 12px margins. Focus the close button on mount; Escape on `document` closes; clean up the listener on destroy. Style from the mockup's `.stack-popover` classes; serif date header.

TimelineView wiring: add `let openDay = $state<TimelineDayGroup | null>(null)`, `anchor` state, and `openDayFromElement(element, group)` (rect → anchor, set group). Add `onclick` and `onkeydown` (Enter/Space) to the day-card div. Render after the layout:

```svelte
{#if openDay}
    <TimelineDayPopover
        group={openDay}
        today={filter.today}
        {anchor}
        onClose={() => (openDay = null)}
        onOpenTask={(taskId) => { openDay = null; onOpenDetail(taskId); }}
    />
{/if}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/ui/TimelineDayPopover.test.ts tests/ui/TimelineView.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/TimelineView.svelte src/ui/TimelineDayPopover.svelte tests/ui/TimelineDayPopover.test.ts tests/ui/TimelineView.test.ts
git commit -m "feat: expand same-day timeline cards into a task popover" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: Year rail, period filter, and jump-to-today

**Files:**
- Modify: `src/ui/TimelineView.svelte`
- Modify: `tests/ui/TimelineView.test.ts`

**Interfaces:**
- Consumes `groupTasksByYear`, `formatMonthShortLabel`, `formatMonthLabel`, `tick`.
- Produces testids `rail-all`, `rail-year-{year}`, `rail-month-{year}-{month}`, `timeline-today-button`; local `period` state.

- [ ] **Step 1: Write the failing tests**

Append to `tests/ui/TimelineView.test.ts`:

```ts
it("filters the timeline by year and month from the rail", async () => {
    const { getByTestId, getByText, queryByText } = render(TimelineView, {
        props: {
            tasks: [task("a", "2026-12-07"), task("b", "2026-11-03"), task("c", "2027-01-04")],
            filter,
            onOpenDetail: vi.fn()
        }
    });
    await fireEvent.click(getByTestId("rail-year-2026"));
    expect(getByTestId("timeline-filter").textContent).toContain("2026年");
    expect(getByText("Task a")).toBeTruthy();
    expect(getByText("Task b")).toBeTruthy();
    expect(queryByText("Task c")).toBeNull();

    await fireEvent.click(getByTestId("rail-month-2026-11"));
    expect(getByText("Task b")).toBeTruthy();
    expect(queryByText("Task a")).toBeNull();

    await fireEvent.click(getByTestId("rail-all"));
    expect(getByText("Task c")).toBeTruthy();
});

it("jumps to today's month and highlights the today node", async () => {
    const { getByTestId, container } = render(TimelineView, {
        props: {
            tasks: [task("a", "2026-12-07"), task("b", "2026-11-03")],
            filter,
            onOpenDetail: vi.fn()
        }
    });
    await fireEvent.click(getByTestId("rail-month-2026-11"));
    expect(container.querySelector(".timeline-node.is-today")).toBeNull();

    await fireEvent.click(getByTestId("timeline-today-button"));
    await waitFor(() =>
        expect(container.querySelector(".timeline-node.is-today")).toBeTruthy()
    );
    expect(getByTestId("timeline-filter").textContent).toContain("2026年12月");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/ui/TimelineView.test.ts -t "rail"`. Expected: FAIL because the rail does not exist.

- [ ] **Step 3: Implement the period filter, rail, and today jump**

- Add `let period = $state("all")`; derive `periodTasks = period === "all" ? tasks : tasks.filter(t => t.start.startsWith(period))`; derive `days`, `rows`, `years = groupTasksByYear(tasks)` from `periodTasks` / `tasks` as appropriate. Use `periodTasks.length` for the item stat. `periodLabel` = `t("filterAll")` for all; `tf("timelineYear", { year })` for `"YYYY"`; `formatMonthLabel(period)` otherwise.
- `setPeriod(next)` sets `period` and closes `openDay`.
- `jumpToToday()`: if `period !== "all"` and `!filter.today.startsWith(period)`, set `period = filter.today.slice(0, 7)`; `await tick()`; find `.timeline-node.is-today`; guard `scrollIntoView` with `typeof` + try/catch (jsdom), then add `.is-flash` to its `.node-card` and remove it after 900ms.
- Toolbar: render `{periodLabel}` in `.timeline-filter` and add a `data-testid="timeline-today-button"` button calling `jumpToToday`.
- Rail: an `<aside class="year-rail" aria-label={t("timelineIndex")}>` with a header (`timelineIndex` + total item count) and a body containing:
  - `button[data-testid=rail-all]` → `setPeriod("all")`, active when `period === "all"`.
  - per `years`: a `.rail-group` with `button[data-testid=rail-year-{year}]` → `setPeriod(year)`, label `tf("timelineYear", { year })`, count `group.count`; active when `period === year`, ancestor-styled when `period.startsWith(year)`.
  - per month: `button[data-testid=rail-month-{year}-{month}]` → `setPeriod(key)`, label `formatMonthShortLabel(key)`, `本月` chip when `key === filter.today.slice(0, 7)`, count `month.count`.
  - All rail buttons set `aria-pressed`.
- Style the toolbar and rail from the mockup (`.year-rail`, `.rail-head`, `.rail-body`, `.rail-item`, `.rail-node`, `.rail-count`, `.rail-month-chip`, `.today-button`), using the same theme mapping.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm test tests/ui/TimelineView.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/TimelineView.svelte tests/ui/TimelineView.test.ts
git commit -m "feat: add timeline year rail, period filter, and today jump" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 8: Add the board/timeline view switch and verify

**Files:**
- Modify: `src/ui/KanbanBoard.svelte`, `src/index.scss`, `tests/ui/KanbanBoard.test.ts`
- Modify: `README.md`, `README.zh-CN.md` (feature list)
- Test: `tests/ui/KanbanBoard.test.ts`

**Interfaces:**
- Consumes `TimelineView` (Task 4).
- Produces `view: "board" | "timeline"` local state, `visibleTasks` derived, testids `view-board` / `view-timeline`.

- [ ] **Step 1: Write the failing tests**

Add the new keys to the test's `setMessages` call: `viewSwitch`, `viewBoard`, `viewTimeline`, `timelineRecentFirst`, `timelineSameDay`, `timelineMore`, `timelineExpand`, `timelineEmpty`, `timelineItemCount`, `timelineDayCount`, `timelineRowCount`, `timelineIndex`, `timelineYear`, `timelineCloseDay`, `timelineOpenDay` (Chinese values from Task 1). Then append:

```ts
it("switches from the board to the timeline and back", async () => {
    const { getByTestId, queryByTestId } = render(KanbanBoard, {
        props: baseProps([task("t1", "todo", "写周报")])
    });
    expect(getByTestId("column-todo")).toBeTruthy();
    await fireEvent.click(getByTestId("view-timeline"));
    expect(getByTestId("timeline-view")).toBeTruthy();
    expect(queryByTestId("column-todo")).toBeNull();
    await fireEvent.click(getByTestId("view-board"));
    expect(getByTestId("column-todo")).toBeTruthy();
    expect(queryByTestId("timeline-view")).toBeNull();
});

it("keeps the shared filter when switching views", async () => {
    const { getByTestId } = render(KanbanBoard, {
        props: {
            ...baseProps([task("t1", "todo", "写周报")]),
            filter: { ...baseProps([]).filter, search: "周报" }
        }
    });
    await fireEvent.click(getByTestId("view-timeline"));
    expect((getByTestId("filter-search") as HTMLInputElement).value).toBe("周报");
    expect(getByTestId("timeline-task-t1")).toBeTruthy();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test tests/ui/KanbanBoard.test.ts -t "timeline"`. Expected: FAIL because the switch does not exist.

- [ ] **Step 3: Implement the switch and integration**

In `KanbanBoard.svelte`:

- Import `TimelineView`.
- Add `let view = $state<"board" | "timeline">("board")` and `const visibleTasks = $derived(filterTasks(tasks, filter))`; make the `columns` derived read `visibleTasks` instead of calling `filterTasks` itself.
- Wrap the title in `<div class="kanban-topbar-left">` and add the switch:

```svelte
<nav class="view-switch" aria-label={t("viewSwitch")}>
    <button class="view-option" class:is-active={view === "board"} type="button"
        data-testid="view-board" aria-current={view === "board" ? "page" : undefined}
        onclick={() => (view = "board")}>{t("viewBoard")}</button>
    <button class="view-option" class:is-active={view === "timeline"} type="button"
        data-testid="view-timeline" aria-current={view === "timeline" ? "page" : undefined}
        onclick={() => (view = "timeline")}>{t("viewTimeline")}</button>
</nav>
```

- Move `onclick={handleBoardClick}` from the `.kanban-board` root to the `.kanban-columns` container. Render the columns only when `view === "board"`, otherwise:

```svelte
<TimelineView tasks={visibleTasks} {filter} onOpenDetail={onOpenDetail} />
```

- Add to `src/index.scss`:

```css
.kanban-topbar-left { display: flex; align-items: center; gap: 12px; min-width: 0; }

.view-switch {
    display: inline-flex; gap: 2px; padding: 2px; border-radius: 6px;
    background: var(--b3-theme-surface, #f2f3f5);
}

.view-option {
    padding: 2px 8px; border: 0; border-radius: 4px; background: transparent;
    color: var(--b3-theme-on-surface, #6b7280); font: inherit; font-size: 12px; cursor: pointer;
}

.view-option.is-active {
    background: var(--b3-theme-background, #fff); color: var(--daily-todo-accent);
    font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.view-option:focus-visible { outline: 2px solid var(--daily-todo-accent); outline-offset: 1px; }
```

- Add one sentence to both READMEs' feature lists: the task tab switches between the status board and a date timeline.

- [ ] **Step 4: Run the full tests and the type/Svelte gate**

Run: `pnpm test` → PASS all suites. Run: `pnpm check` → PASS with no TS/Svelte errors.

- [ ] **Step 5: Manual smoke check**

`pnpm dev`, reload the plugin in SiYuan 3.8.3: switch views with filters set; verify same-day lists and the 3-title cap + `还有 1 项…`; open a day popover; confirm year rings, the future-end arrow, the oldest-end terminal, the today jump, and light/dark themes; narrow the window and confirm the spine redraws.

- [ ] **Step 6: Commit**

```bash
git add src/ui/KanbanBoard.svelte src/index.scss tests/ui/KanbanBoard.test.ts README.md README.zh-CN.md
git commit -m "feat: add board and timeline view switch" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage:** design integration (view switch, shared filters, local period, popover, today jump, year rail, visual mapping) → Tasks 4–8; approved refinements (same-day title list; year nodes; future arrow + oldest-end terminal) → Tasks 4, 3/5. Foundations → Tasks 1–3.

**Type consistency:** `TimelineDayGroup`, `TimelineRow`, `TimelineYearGroup`, `TimelineDot`, `TimelineRowLayout`, `TimelineYearNode` (`year`, `atStart`, `labelX`), `TimelineSpine` (`path`, `futureArrowPath`, `terminal`, `yearNodes`) are defined once in Tasks 2–3 and used unchanged. `TimelineView` props are `{ tasks, filter, onOpenDetail }` throughout; popover props are `{ group, today, anchor, onClose, onOpenTask }` in both the component and the view.

**Review Focus tests:** empty state / null spine (Tasks 3/4); same-day 1–4+ (Tasks 4/6); year boundaries in-row, row-wrap, single-year (Task 3); today jump (Task 7); narrow-width edge turns (Task 3).
