import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { writable } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KanbanBoard from "@/ui/KanbanBoard.svelte";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task, TaskFilter, TaskStatus } from "@/model/tasks";
import { columnViewStore } from "@/stores/columnViewStore";
import { DEFAULT_COLUMN_VIEW_PREFS } from "@/ui/columnViewPreference";

vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 7, 12, 0, 0))
}));

setMessages(
    {
        topBarTitle: "任务看板",
        filterAll: "全部",
        filterToday: "今天",
        filterWeek: "本周",
        filterOverdue: "逾期",
        priorityAll: "全部优先级",
        priority0: "P0 高",
        priority1: "P1 中",
        priority2: "P2 低",
        searchPlaceholder: "搜索任务…",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        noTasks: "暂无任务",
        loading: "加载中…",
        loadFailed: "加载失败",
        retry: "重试",
        refresh: "刷新",
        export: "导出",
        newTask: "新建任务",
        notebookNotConfigured: "请先选择并配置日记笔记本",
        openSettings: "打开设置",
        monthCurrent: "本月",
        viewSwitch: "切换视图",
        viewBoard: "看板",
        viewTimeline: "时间线",
        timelineRecentFirst: "最近在前",
        timelineSameDay: "同日 {count} 项",
        timelineMore: "还有 {count} 项…",
        timelineExpand: "展开",
        timelineEmpty: "该时间段暂无任务",
        timelineTodayEmpty: "今天暂无任务",
        timelineItemCount: "{count} 项",
        timelineDayCount: "{count} 天",
        timelineRowCount: "{count} 行",
        timelineIndex: "时间索引",
        timelineYear: "{year}年",
        timelineCloseDay: "关闭任务展开层",
        timelineOpenDay: "展开 {date} 的 {count} 项任务",
        moveNotice: "已把「{title}」移入「{column} · {month}」",
        undo: "撤销",
        cancelledStripCount: "已取消 {count}",
        cancelledTasksAria: "已取消任务",
        recentDoneHeading: "最近完成",
        recentDoneRange: "近 7 天",
        recentDoneToday: "今天 {time} 完成",
        recentDoneYesterday: "昨天 {time} 完成",
        recentDoneDate: "{date} 完成",
        recentDoneTodayNoTime: "今天完成",
        recentDoneYesterdayNoTime: "昨天完成",
        recentDoneJustNow: "刚完成",
        doneLoadAll: "加载全部日期分组",
        doneLoadAllMore: "还有 {count} 个"
    },
    "zh-CN"
);

interface BoardProps {
    tasks: Task[];
    filter: TaskFilter;
    loading: boolean;
    error: string;
    notebookConfigured: boolean;
    onFilterChange: (patch: Partial<TaskFilter>) => void;
    onCreate: () => void;
    onOpenDetail: (taskId: string) => void;
    onCloseDetail: () => void;
    onCloseMeeting: () => void;
    onOpenSource: (taskId: string) => void;
    onStatusChange: (taskId: string, status: TaskStatus) => void;
    onUndoStatusChange: (
        taskId: string,
        status: TaskStatus,
        start: string,
        end: string,
        progress: number
    ) => void;
    onRefresh: () => void;
    onExport: () => void;
    onOpenSettings: () => void;
}

function task(
    id: string,
    status: TaskStatus,
    title: string,
    overrides: Partial<Task> = {}
): Task {
    return {
        id,
        title,
        start: "2026-12-07",
        end: "",
        status,
        priority: "2",
        created: "2026-12-07 10:00",
        docId: `doc-${id}`,
        docDate: "2026-12-07",
        logCount: 0,
        marker: status === "done" ? "x" : " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function filterWith(patch: Partial<TaskFilter> = {}): TaskFilter {
    return { scope: "all", priority: "all", search: "", today: "2026-12-07", ...patch };
}

function baseProps(tasks: Task[], patch: Partial<TaskFilter> = {}): BoardProps {
    return {
        tasks,
        filter: filterWith(patch),
        loading: false,
        error: "",
        notebookConfigured: true,
        onFilterChange: vi.fn(),
        onCreate: vi.fn(),
        onOpenDetail: vi.fn(),
        onCloseDetail: vi.fn(),
        onCloseMeeting: vi.fn(),
        onOpenSource: vi.fn(),
        onStatusChange: vi.fn(),
        onUndoStatusChange: vi.fn(),
        onRefresh: vi.fn(),
        onExport: vi.fn(),
        onOpenSettings: vi.fn()
    };
}

/** Done task completed today/within 7 days: lands in the recent-done area. */
function recentDone(id: string, doneAt = "2026-12-07 10:00", overrides: Partial<Task> = {}): Task {
    return task(id, "done", `最近-${id}`, {
        start: "2026-11-20",
        doneAt,
        ...overrides
    });
}

/** Done task completed in an earlier month: lands in its start-month group. */
function monthDone(id: string, month: string, overrides: Partial<Task> = {}): Task {
    return task(id, "done", `月份-${id}`, {
        start: `${month}-10`,
        doneAt: `${month}-10 09:00`,
        ...overrides
    });
}

// Recent (2) + six month groups: 2026-11 (2), 10 (1), 09 (2), 08 (1), 07 (1), 06 (1).
// Default (before "load all"): recent + 2026-11 + 2026-10 + load-all ("还有 4 个").
function fixture(): Task[] {
    return [
        recentDone("r1", "2026-12-07 11:05"),
        recentDone("r2", "2026-12-06 18:20"),
        monthDone("m11a", "2026-11"),
        monthDone("m11b", "2026-11"),
        monthDone("m10a", "2026-10"),
        monthDone("m09a", "2026-09"),
        monthDone("m09b", "2026-09"),
        monthDone("m08a", "2026-08"),
        monthDone("m07a", "2026-07"),
        monthDone("m06a", "2026-06")
    ];
}

function body(container: HTMLElement): HTMLElement {
    const el = container.querySelector(".kanban-column-body-monthly");
    if (el === null) {
        throw new Error("done column body missing");
    }
    return el as HTMLElement;
}

function childIds(el: HTMLElement): string[] {
    return Array.from(el.children).map((child) => child.getAttribute("data-testid") ?? "");
}

function monthHeaderIds(container: HTMLElement): string[] {
    return Array.from(
        container.querySelectorAll('[data-testid^="month-header-done-"]')
    ).map((el) => el.getAttribute("data-testid") ?? "");
}

function stubScrollIntoView(): {
    calls: Array<{ testId: string; options: unknown }>;
    restore: () => void;
} {
    const original = HTMLElement.prototype.scrollIntoView;
    const calls: Array<{ testId: string; options: unknown }> = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, options?: unknown) {
        calls.push({ testId: this.dataset.testid ?? "", options });
    } as typeof HTMLElement.prototype.scrollIntoView;
    return {
        calls,
        restore: () => {
            HTMLElement.prototype.scrollIntoView = original;
        }
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    columnViewStore.set({ ...DEFAULT_COLUMN_VIEW_PREFS });
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe("done column default rows and load-all entry (AC-44-01…06)", () => {
    it("shows recent completed + newest two months + load-all entry, at most 4 rows", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        const doneBody = body(container);
        // Spec 1.6.0 §10: default collapsed — every group is a flow row (recent first, then the
        // two newest months and the load-all entry); nothing is pinned and nothing is expanded.
        expect(doneBody.classList.contains("is-done-expanded")).toBe(false);
        expect(childIds(doneBody)).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "done-load-all"
        ]);
        expect(queryByTestId("done-pinned-footer")).toBeNull();

        const recentHeader = getByTestId("recent-done-header");
        expect(recentHeader.getAttribute("aria-expanded")).toBe("false");
        expect(recentHeader.textContent).toContain("最近完成");
        expect(recentHeader.textContent).toContain("近 7 天");
        expect(getByTestId("recent-done-count").textContent).toBe("2");

        const recentCards = getByTestId("recent-done-cards");
        expect(recentCards.getAttribute("aria-hidden")).toBe("true");
        expect(recentCards.getAttribute("role")).toBeNull();
        expect(recentCards.getAttribute("tabindex")).toBeNull();
        expect(recentCards.getAttribute("aria-labelledby")).toBeNull();
        expect(
            Array.from(recentCards.querySelectorAll(".task-card")).map((card) =>
                card.getAttribute("data-testid")
            )
        ).toEqual(["task-r1", "task-r2"]);

        for (const month of ["2026-11", "2026-10"]) {
            const header = getByTestId(`month-header-done-${month}`);
            expect(header.tagName).toBe("BUTTON");
            expect(header.getAttribute("type")).toBe("button");
            expect(header.getAttribute("aria-expanded")).toBe("false");
            expect(header.getAttribute("aria-controls")).toBe(`month-cards-done-${month}`);
            expect(getByTestId(`month-cards-done-${month}`).getAttribute("aria-hidden")).toBe(
                "true"
            );
        }

        const loadAll = getByTestId("done-load-all");
        expect(loadAll.tagName).toBe("BUTTON");
        expect(loadAll.getAttribute("type")).toBe("button");
        expect(loadAll.textContent).toContain("加载全部日期分组");
        expect(getByTestId("done-load-all-more").textContent).toBe("还有 4 个");

        // The remaining month groups are not rendered until "load all".
        for (const month of ["2026-09", "2026-08", "2026-07", "2026-06"]) {
            expect(queryByTestId(`month-header-done-${month}`)).toBeNull();
            expect(queryByTestId(`month-done-${month}`)).toBeNull();
        }
        expect(queryByTestId("task-m09a")).toBeNull();
        // The column count still counts every filtered done task.
        expect(
            getByTestId("column-done").querySelector(".kanban-column-count")?.textContent
        ).toBe("10");

        // Manually expanding the recent area pins the two newest months + load-all at the bottom.
        await fireEvent.click(recentHeader);
        expect(doneBody.classList.contains("is-done-expanded")).toBe(true);
        expect(childIds(doneBody)).toEqual(["recent-done-group", "done-pinned-footer"]);
        expect(recentHeader.getAttribute("aria-expanded")).toBe("true");
        expect(recentCards.getAttribute("aria-hidden")).toBe("false");
        expect(recentCards.getAttribute("role")).toBe("region");
        expect(recentCards.getAttribute("tabindex")).toBe("0");
        expect(recentCards.getAttribute("aria-labelledby")).toBe("recent-done-header");
        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual([
            "month-done-2026-11",
            "month-done-2026-10",
            "done-load-all"
        ]);
        expect(monthHeaderIds(footer)).toEqual([
            "month-header-done-2026-11",
            "month-header-done-2026-10"
        ]);
    });

    it("omits the entry when there are at most two month groups, whatever the mix", async () => {
        const cases: Array<{ tasks: Task[]; expected: string[] }> = [
            {
                tasks: [recentDone("r1"), monthDone("n1", "2026-11"), monthDone("d1", "2026-10")],
                // Default collapsed: recent first, then the two months as plain flow rows.
                expected: ["recent-done-group", "month-done-2026-11", "month-done-2026-10"]
            },
            {
                tasks: [recentDone("r1"), monthDone("n1", "2026-11")],
                expected: ["recent-done-group", "month-done-2026-11"]
            },
            {
                tasks: [recentDone("r1")],
                expected: ["recent-done-group"]
            }
        ];
        for (const item of cases) {
            const { queryByTestId, container } = render(KanbanBoard, {
                props: baseProps(item.tasks)
            });
            expect(queryByTestId("done-load-all")).toBeNull();
            expect(queryByTestId("done-pinned-footer")).toBeNull();
            expect(childIds(body(container))).toEqual(item.expected);
            cleanup();
        }

        // No recent completions + exactly two months: two collapsed rows, no entry.
        const twoMonths = render(KanbanBoard, {
            props: baseProps([monthDone("n1", "2026-11"), monthDone("d1", "2026-10")])
        });
        expect(childIds(body(twoMonths.container))).toEqual([
            "month-done-2026-11",
            "month-done-2026-10"
        ]);
        expect(twoMonths.queryByTestId("done-load-all")).toBeNull();
        expect(twoMonths.queryByTestId("done-pinned-footer")).toBeNull();
        expect(
            twoMonths.getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")
        ).toBe("false");
        expect(
            twoMonths.getByTestId("month-header-done-2026-10").getAttribute("aria-expanded")
        ).toBe("false");
    });

    it("without recent completions shows the two newest months collapsed plus the entry", async () => {
        const tasks = fixture().filter((item) => item.id !== "r1" && item.id !== "r2");
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        const doneBody = body(container);
        expect(doneBody.classList.contains("is-done-expanded")).toBe(false);
        expect(childIds(doneBody)).toEqual([
            "month-done-2026-11",
            "month-done-2026-10",
            "done-load-all"
        ]);
        expect(queryByTestId("recent-done-group")).toBeNull();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")).toBe(
            "true"
        );
        expect(getByTestId("done-load-all-more").textContent).toBe("还有 4 个");

        // Expanding the first month pins the next month and the load-all entry.
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(childIds(body(container))).toEqual([
            "month-done-2026-11",
            "done-pinned-footer"
        ]);
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")).toBe(
            "false"
        );
        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual(["month-done-2026-10", "done-load-all"]);
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();
    });

    it("keeps the empty state and shows no entry when there are no done tasks", () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps([task("t1", "todo", "待办")])
        });
        expect(getByTestId("column-done").textContent).toContain("暂无任务");
        expect(queryByTestId("done-load-all")).toBeNull();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(
            body(container).querySelectorAll(".task-month-group, .done-load-all").length
        ).toBe(0);
        expect(body(container).querySelector(".kanban-column-empty")?.textContent).toBe(
            "暂无任务"
        );
    });

    it("load-all reveals every month in place, collapses everything and focuses the first new month", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();

        expect(queryByTestId("done-load-all")).toBeNull();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(body(container).classList.contains("is-done-expanded")).toBe(false);
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09",
            "month-done-2026-08",
            "month-done-2026-07",
            "month-done-2026-06"
        ]);
        expect(monthHeaderIds(container)).toEqual([
            "month-header-done-2026-11",
            "month-header-done-2026-10",
            "month-header-done-2026-09",
            "month-header-done-2026-08",
            "month-header-done-2026-07",
            "month-header-done-2026-06"
        ]);
        for (const id of monthHeaderIds(container)) {
            const header = getByTestId(id);
            expect(header.getAttribute("aria-expanded")).toBe("false");
        }
        const recentHeader = getByTestId("recent-done-header");
        expect(recentHeader.getAttribute("aria-expanded")).toBe("false");
        const recentCards = getByTestId("recent-done-cards");
        expect(recentCards.getAttribute("aria-hidden")).toBe("true");
        expect(recentCards.getAttribute("role")).toBeNull();
        expect(recentCards.getAttribute("tabindex")).toBeNull();
        expect(recentCards.getAttribute("aria-labelledby")).toBeNull();
        // Focus lands on the first month that was hidden until now (the third).
        expect(document.activeElement).toBe(getByTestId("month-header-done-2026-09"));
    });

    it("reports a single hidden month as 还有 1 个 and reveals it on load-all", async () => {
        const tasks = [
            recentDone("r1"),
            monthDone("n1", "2026-11"),
            monthDone("d1", "2026-10"),
            monthDone("s1", "2026-09")
        ];
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        expect(getByTestId("done-load-all-more").textContent).toBe("还有 1 个");
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();

        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        expect(monthHeaderIds(container)).toEqual([
            "month-header-done-2026-11",
            "month-header-done-2026-10",
            "month-header-done-2026-09"
        ]);
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(document.activeElement).toBe(getByTestId("month-header-done-2026-09"));
    });

    it("load-all from the pinned footer enters the full collapsed list", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        // recent expanded → footer pins 2026-11, 2026-10 and the entry.
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(childIds(getByTestId("done-pinned-footer"))).toEqual([
            "month-done-2026-10",
            "done-load-all"
        ]);
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();

        expect(queryByTestId("done-load-all")).toBeNull();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09",
            "month-done-2026-08",
            "month-done-2026-07",
            "month-done-2026-06"
        ]);
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(document.activeElement).toBe(getByTestId("month-header-done-2026-09"));
    });

    it("keeps load-all as session state only: remounting returns to the default rows", async () => {
        const first = render(KanbanBoard, { props: baseProps(fixture()) });
        await fireEvent.click(first.getByTestId("done-load-all"));
        await tick();
        expect(first.getByTestId("month-header-done-2026-06")).toBeTruthy();
        first.unmount();

        const second = render(KanbanBoard, { props: baseProps(fixture()) });
        expect(second.getByTestId("done-load-all")).toBeTruthy();
        expect(second.getByTestId("done-load-all-more").textContent).toBe("还有 4 个");
        expect(second.queryByTestId("month-header-done-2026-09")).toBeNull();
        // Spec 1.6.0 §10: remounting returns to the default — the recent area stays collapsed.
        expect(second.getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
            "false"
        );
    });
});

describe("done column single expansion, pinned footer and scroll window (AC-44-07…13, 21)", () => {
    it("expanding a pinned month collapses recent into the upper area and pins the rest", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        await fireEvent.click(getByTestId("month-header-done-2026-11"));

        const doneBody = body(container);
        expect(doneBody.classList.contains("is-done-expanded")).toBe(true);
        expect(childIds(doneBody)).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "done-pinned-footer"
        ]);
        // Recent is now an upper collapsed row.
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(getByTestId("recent-done-cards").getAttribute("aria-hidden")).toBe("true");

        // The expanded month is the focusable scroll region labelled by its header.
        const header = getByTestId("month-header-done-2026-11");
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(header.getAttribute("id")).toBe("month-header-done-2026-11");
        const windowEl = getByTestId("month-cards-done-2026-11");
        expect(windowEl.getAttribute("aria-hidden")).toBe("false");
        expect(windowEl.getAttribute("role")).toBe("region");
        expect(windowEl.getAttribute("tabindex")).toBe("0");
        expect(windowEl.getAttribute("aria-labelledby")).toBe("month-header-done-2026-11");
        expect(
            Array.from(windowEl.querySelectorAll(".task-card")).map((card) =>
                card.getAttribute("data-testid")
            )
        ).toEqual(["task-m11a", "task-m11b"]);

        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual(["month-done-2026-10", "done-load-all"]);
        expect(getByTestId("month-header-done-2026-10").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("done-load-all-more").textContent).toBe("还有 4 个");
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();
        expect(queryByTestId("task-m09a")).toBeNull();
    });

    it("expanding the last visible month before load-all pins only the load-all entry", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        await fireEvent.click(getByTestId("month-header-done-2026-10"));

        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "done-pinned-footer"
        ]);
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-header-done-2026-10").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-10").getAttribute("aria-hidden")).toBe(
            "false"
        );
        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual(["done-load-all"]);
        expect(monthHeaderIds(footer)).toEqual([]);
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();
    });

    it("after load-all, expanding a middle month shows upper groups and pins only the next two", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        await fireEvent.click(getByTestId("month-header-done-2026-09"));

        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09",
            "done-pinned-footer"
        ]);
        for (const month of ["2026-11", "2026-10"]) {
            expect(getByTestId(`month-header-done-${month}`).getAttribute("aria-expanded")).toBe(
                "false"
            );
        }
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "true"
        );
        const windowEl = getByTestId("month-cards-done-2026-09");
        expect(windowEl.getAttribute("aria-hidden")).toBe("false");
        expect(
            Array.from(windowEl.querySelectorAll(".task-card")).map((card) =>
                card.getAttribute("data-testid")
            )
        ).toEqual(["task-m09a", "task-m09b"]);

        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual(["month-done-2026-08", "month-done-2026-07"]);
        expect(getByTestId("month-header-done-2026-08").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-header-done-2026-07").getAttribute("aria-expanded")).toBe(
            "false"
        );
        // Months below the pinned two are not rendered while 2026-09 is expanded.
        expect(queryByTestId("month-header-done-2026-06")).toBeNull();
        expect(queryByTestId("month-done-2026-06")).toBeNull();
        expect(queryByTestId("task-m06a")).toBeNull();

        // Clicking the expanded header collapses it: every row is back in order.
        await fireEvent.click(getByTestId("month-header-done-2026-09"));
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09",
            "month-done-2026-08",
            "month-done-2026-07",
            "month-done-2026-06"
        ]);
        for (const id of monthHeaderIds(container)) {
            expect(getByTestId(id).getAttribute("aria-expanded")).toBe("false");
        }
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
    });

    it("clicking a pinned header switches the expansion and re-derives the footer", async () => {
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(fixture())
        });
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        await fireEvent.click(getByTestId("month-header-done-2026-09"));
        expect(childIds(getByTestId("done-pinned-footer"))).toEqual([
            "month-done-2026-08",
            "month-done-2026-07"
        ]);

        // Switch to the pinned 2026-08: it becomes E, 2026-09 moves to the upper area.
        await fireEvent.click(getByTestId("month-header-done-2026-08"));
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09",
            "month-done-2026-08",
            "done-pinned-footer"
        ]);
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-cards-done-2026-09").getAttribute("aria-hidden")).toBe(
            "true"
        );
        expect(getByTestId("month-header-done-2026-08").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-08").getAttribute("aria-hidden")).toBe(
            "false"
        );
        expect(childIds(getByTestId("done-pinned-footer"))).toEqual([
            "month-done-2026-07",
            "month-done-2026-06"
        ]);

        // Switch to an upper header (2026-11): earlier rows stay above it.
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "done-pinned-footer"
        ]);
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(childIds(getByTestId("done-pinned-footer"))).toEqual([
            "month-done-2026-10",
            "month-done-2026-09"
        ]);
        expect(queryByTestId("month-header-done-2026-08")).toBeNull();
        expect(queryByTestId("month-header-done-2026-07")).toBeNull();
        expect(queryByTestId("month-header-done-2026-06")).toBeNull();

        // Collapsing the expansion removes the pinned footer entirely.
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-header-done-2026-06")).toBeTruthy();
    });

    it("starts the window at the top on expansion and keeps scrollTop across data refreshes", async () => {
        const tasks = [
            monthDone("n0", "2026-11"),
            monthDone("n1", "2026-11"),
            monthDone("n2", "2026-11"),
            monthDone("n3", "2026-11"),
            monthDone("n4", "2026-11"),
            monthDone("d1", "2026-10"),
            monthDone("s1", "2026-09")
        ];
        const { getByTestId, queryByTestId, rerender } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        const windowEl = getByTestId("month-cards-done-2026-11");
        expect(windowEl.classList.contains("done-expanded-cards")).toBe(true);
        windowEl.scrollTop = 150;

        // Data refresh while the same group stays expanded keeps the element
        // and its scroll position.
        await rerender(baseProps([...tasks, monthDone("n5", "2026-11")]));
        await tick();
        const refreshedWindow = getByTestId("month-cards-done-2026-11");
        expect(refreshedWindow).toBe(windowEl);
        expect(refreshedWindow.scrollTop).toBe(150);

        // Collapse and expand the same group again: the window starts at 0.
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        await tick();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        await tick();
        const reopened = getByTestId("month-cards-done-2026-11");
        expect(reopened).toBe(windowEl);
        expect(reopened.scrollTop).toBe(0);

        // Switching to another group starts that group's window at the top.
        expect(getByTestId("month-cards-done-2026-11").scrollTop).toBe(0);
        await fireEvent.click(getByTestId("month-header-done-2026-10"));
        await tick();
        const switched = getByTestId("month-cards-done-2026-10");
        expect(switched.classList.contains("done-expanded-cards")).toBe(true);
        expect(switched.scrollTop).toBe(0);
        expect(
            getByTestId("month-cards-done-2026-11").classList.contains("done-expanded-cards")
        ).toBe(false);
    });

    it("keeps the current-month chip and counts on pinned headers", async () => {
        const tasks = [
            recentDone("r1"),
            // Completed before the recent window but started in December.
            task("decLegacy", "done", "十二月旧完成", {
                start: "2026-12-01",
                doneAt: "2026-11-30 23:59"
            }),
            monthDone("n1", "2026-11"),
            monthDone("d1", "2026-10")
        ];
        const { getByTestId, queryByTestId } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        // Spec 1.6.0 §10: expand the recent area manually so the months are pinned in the footer.
        await fireEvent.click(getByTestId("recent-done-header"));
        const footer = getByTestId("done-pinned-footer");
        expect(childIds(footer)).toEqual([
            "month-done-2026-12",
            "month-done-2026-11",
            "done-load-all"
        ]);
        const decHeader = getByTestId("month-header-done-2026-12");
        expect(decHeader.textContent).toContain("2026年12月");
        expect(decHeader.textContent).toContain("本月");
        expect(decHeader.textContent).toContain("1");
        const novHeader = getByTestId("month-header-done-2026-11");
        expect(novHeader.textContent).not.toContain("本月");
        expect(getByTestId("done-load-all-more").textContent).toBe("还有 1 个");
        expect(queryByTestId("month-header-done-2026-10")).toBeNull();
    });
});

describe("done column completion, drag and undo (AC-44-14, 15)", () => {
    it("a new completion no longer expands recent (the user's expanded month stays); undo restores it", async () => {
        const scroll = stubScrollIntoView();
        try {
            const onStatusChange = vi.fn();
            const onUndoStatusChange = vi.fn();
            const moving = task("moving", "todo", "刚做完", {
                start: "2026-12-07",
                end: "2026-12-07"
            });
            const tasks = [...fixture(), moving];
            const { getByTestId, queryByTestId, rerender } = render(KanbanBoard, {
                props: { ...baseProps(tasks), onStatusChange, onUndoStatusChange }
            });
            // The user expanded 2026-11 manually; the recent area stays collapsed (default).
            await fireEvent.click(getByTestId("month-header-done-2026-11"));
            expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
                "true"
            );
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );

            await fireEvent.dragStart(getByTestId("task-moving"));
            await fireEvent.drop(getByTestId("column-done"));
            expect(onStatusChange).toHaveBeenCalledWith("moving", "done");

            await rerender({
                ...baseProps([
                    ...fixture(),
                    {
                        ...moving,
                        status: "done",
                        marker: "x",
                        progress: 100,
                        doneAt: "2026-12-07 12:00"
                    }
                ]),
                onStatusChange,
                onUndoStatusChange
            });
            await tick();

            // Spec 1.6.0 §10: the completion does NOT expand the recent area and does NOT scroll
            // while it is collapsed — only the count badge flashes and the card is highlighted.
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );
            const recentCards = getByTestId("recent-done-cards");
            expect(recentCards.getAttribute("aria-hidden")).toBe("true");
            expect(
                Array.from(recentCards.querySelectorAll(".task-card")).map((card) =>
                    card.getAttribute("data-testid")
                )[0]
            ).toBe("task-moving");
            const card = getByTestId("task-moving");
            expect(card.classList.contains("is-just-done")).toBe(true);
            expect(getByTestId("just-done-tag").textContent).toBe("刚完成");
            expect(scroll.calls).toEqual([]);
            // The user's November expansion is untouched.
            expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
                "true"
            );
            expect(getByTestId("recent-done-count").textContent).toBe("3");
            expect(getByTestId("recent-done-count").classList.contains("is-flashing")).toBe(true);

            // Undo restores the expansion that was open before the drop (November).
            await fireEvent.click(getByTestId("undo-move"));
            expect(onUndoStatusChange).toHaveBeenCalledWith(
                "moving",
                "todo",
                "2026-12-07",
                "2026-12-07",
                0
            );
            expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
                "true"
            );
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );
            expect(queryByTestId("just-done-tag")).toBeNull();

            await rerender({
                ...baseProps(tasks),
                onStatusChange,
                onUndoStatusChange
            });
            await tick();
            expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
                "true"
            );
            expect(getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")).toBe(
                "false"
            );
            expect(getByTestId("recent-done-count").textContent).toBe("2");
        } finally {
            scroll.restore();
        }
    });

    it("undo restores a pre-drop collapsed state as well", async () => {
        const scroll = stubScrollIntoView();
        try {
            const moving = task("moving", "todo", "移动任务", { start: "2026-12-07" });
            const { getByTestId, rerender } = render(KanbanBoard, {
                props: baseProps([recentDone("r0", "2026-12-07 09:00"), moving])
            });
            // Default: collapsed (spec 1.6.0 §10); no click needed.
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );

            await fireEvent.dragStart(getByTestId("task-moving"));
            await fireEvent.drop(getByTestId("column-done"));
            await rerender(
                baseProps([
                    recentDone("r0", "2026-12-07 09:00"),
                    {
                        ...moving,
                        status: "done",
                        marker: "x",
                        end: "2026-12-07",
                        doneAt: "2026-12-07 11:05"
                    }
                ])
            );
            await tick();
            // Completing does not auto-expand the recent area.
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );
            // The user expands it manually after the drop…
            await fireEvent.click(getByTestId("recent-done-header"));
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "true"
            );
            // …and undo restores the state captured at drop time (collapsed).
            await fireEvent.click(getByTestId("undo-move"));
            expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
                "false"
            );
        } finally {
            scroll.restore();
        }
    });

    it("dragging into done does not expand the target month group", async () => {
        const moving = task("moving", "todo", "移动任务", { start: "2026-11-20" });
        const { getByTestId, queryByTestId, rerender, container } = render(KanbanBoard, {
            props: baseProps([
                monthDone("n1", "2026-11"),
                monthDone("d1", "2026-10"),
                monthDone("s1", "2026-09"),
                moving
            ])
        });
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );

        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-done"));
        // No completion stamp: the card lands in its start month (2026-11).
        await rerender(
            baseProps([
                monthDone("n1", "2026-11"),
                monthDone("d1", "2026-10"),
                monthDone("s1", "2026-09"),
                { ...moving, status: "done", marker: "x" }
            ])
        );
        await tick();

        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")).toBe(
            "true"
        );
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(getByTestId("task-moving").classList.contains("is-just-done")).toBe(true);
        // Still capped at recent + 2 months + load-all (no recent → 2 months + entry).
        expect(childIds(body(container))).toEqual([
            "month-done-2026-11",
            "month-done-2026-10",
            "done-load-all"
        ]);
    });

    it("dragging into cancelled leaves the done column's expansion untouched", async () => {
        const moving = task("moving", "todo", "移动任务", { start: "2026-11-20" });
        const cancelled = task("c1", "cancelled", "已取消", { start: "2026-12-02" });
        const { getByTestId, rerender, container } = render(KanbanBoard, {
            props: baseProps([...fixture(), cancelled, moving])
        });
        await fireEvent.click(getByTestId("cancelled-bin"));
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "true"
        );

        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-cancelled"));
        await rerender(
            baseProps([
                ...fixture(),
                cancelled,
                { ...moving, status: "cancelled", marker: " " }
            ])
        );
        await tick();

        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")).toBe(
            "false"
        );
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "done-pinned-footer"
        ]);
        expect(childIds(getByTestId("done-pinned-footer"))).toEqual([
            "month-done-2026-10",
            "done-load-all"
        ]);
    });
});

describe("done column filter and search boundaries (AC-44-16, 18)", () => {
    it("drops the load-all entry when the filter leaves at most two month groups", () => {
        const tasks = [
            recentDone("r1", "2026-12-07 11:05", { priority: "2" }),
            recentDone("r2", "2026-12-06 18:20", { priority: "0" }),
            monthDone("n1", "2026-11", { priority: "0" }),
            monthDone("n2", "2026-11", { priority: "2" }),
            monthDone("d1", "2026-10", { priority: "0" }),
            monthDone("s1", "2026-09", { priority: "2" }),
            monthDone("a1", "2026-08", { priority: "2" }),
            monthDone("j1", "2026-07", { priority: "2" }),
            monthDone("u1", "2026-06", { priority: "2" })
        ];

        // Priority P0: recent (r2) + two months (11, 10) → no entry to show.
        const p0 = render(KanbanBoard, {
            props: baseProps(tasks, { priority: "0" })
        });
        expect(p0.queryByTestId("done-load-all")).toBeNull();
        // Default collapsed: recent first, then the two months as plain flow rows.
        expect(childIds(body(p0.container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10"
        ]);
        expect(p0.queryByTestId("done-pinned-footer")).toBeNull();
        expect(p0.getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(p0.queryByTestId("month-header-done-2026-09")).toBeNull();
        cleanup();

        // Priority P1: no done tasks match at all → empty done state.
        const p1 = render(KanbanBoard, {
            props: baseProps(tasks, { priority: "1" })
        });
        expect(p1.queryByTestId("done-load-all")).toBeNull();
        expect(p1.getByTestId("column-done").textContent).toContain("暂无任务");
        cleanup();

        // Priority P2: one recent completion + five months remain → the entry
        // reappears and reports the hidden months (the three beyond the newest two).
        const p2 = render(KanbanBoard, {
            props: baseProps(tasks, { priority: "2" })
        });
        expect(p2.getByTestId("done-load-all-more").textContent).toBe("还有 3 个");
        expect(childIds(body(p2.container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-09",
            "done-load-all"
        ]);
        expect(p2.queryByTestId("done-pinned-footer")).toBeNull();
    });

    it("falls back to the default state when a filter empties the expanded month and restores it when cleared", async () => {
        const tasks = [
            recentDone("r1", "2026-12-07 11:05", { title: "保留 最近" }),
            monthDone("n1", "2026-11", { title: "保留 十一月" }),
            monthDone("d1", "2026-10", { title: "保留 十月" }),
            monthDone("s1", "2026-09", { title: "隐藏 九月一" }),
            monthDone("s2", "2026-09", { title: "隐藏 九月二" })
        ];
        const { getByTestId, queryByTestId, rerender, container } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        await fireEvent.click(getByTestId("month-header-done-2026-09"));
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "true"
        );

        // Search hides every task in the expanded month; recent + 2 months remain.
        // Spec 1.6.0 §10: the fallback is "everything collapsed" (no expansion), not "recent".
        await rerender(baseProps(tasks, { search: "保留" }));
        await tick();
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();
        expect(queryByTestId("done-load-all")).toBeNull();
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10"
        ]);

        // Clearing the search brings the month back and restores its expansion.
        await rerender(baseProps(tasks));
        await tick();
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-09").getAttribute("aria-hidden")).toBe(
            "false"
        );
        expect(getByTestId("recent-done-header").getAttribute("aria-expanded")).toBe("false");
        expect(childIds(body(container))).toEqual([
            "recent-done-group",
            "month-done-2026-11",
            "month-done-2026-10",
            "month-done-2026-09"
        ]);
        expect(queryByTestId("done-pinned-footer")).toBeNull();
    });

    it("without recent completions an emptied expanded month falls back to no expansion, then restores", async () => {
        const tasks = [
            monthDone("n1", "2026-11", { title: "保留 十一月" }),
            monthDone("d1", "2026-10", { title: "保留 十月" }),
            monthDone("s1", "2026-09", { title: "隐藏 九月" })
        ];
        const { getByTestId, queryByTestId, rerender, container } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        await fireEvent.click(getByTestId("month-header-done-2026-09"));
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "true"
        );

        await rerender(baseProps(tasks, { search: "保留" }));
        await tick();
        expect(queryByTestId("month-header-done-2026-09")).toBeNull();
        expect(queryByTestId("done-load-all")).toBeNull();
        expect(queryByTestId("done-pinned-footer")).toBeNull();
        expect(childIds(body(container))).toEqual([
            "month-done-2026-11",
            "month-done-2026-10"
        ]);
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(getByTestId("month-header-done-2026-10").getAttribute("aria-expanded")).toBe(
            "false"
        );

        await rerender(baseProps(tasks));
        await tick();
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "true"
        );
        expect(getByTestId("month-cards-done-2026-09").getAttribute("aria-hidden")).toBe(
            "false"
        );
        expect(queryByTestId("done-pinned-footer")).toBeNull();
    });
});

describe("cancelled column stays independent (AC-44-18)", () => {
    it("keeps multi-month expansion in cancelled while done stays single-expanded", async () => {
        const tasks = [
            task("c11", "cancelled", "取消十一月", {
                start: "2026-11-10",
                doneAt: "2026-11-10 09:00"
            }),
            task("c10", "cancelled", "取消十月", {
                start: "2026-10-10",
                doneAt: "2026-10-10 09:00"
            }),
            monthDone("n1", "2026-11"),
            monthDone("d1", "2026-10"),
            monthDone("s1", "2026-09")
        ];
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: baseProps(tasks)
        });
        await fireEvent.click(getByTestId("cancelled-bin"));
        await fireEvent.click(getByTestId("month-header-cancelled-2026-11"));
        await fireEvent.click(getByTestId("month-header-cancelled-2026-10"));
        expect(
            getByTestId("month-header-cancelled-2026-11").getAttribute("aria-expanded")
        ).toBe("true");
        expect(
            getByTestId("month-header-cancelled-2026-10").getAttribute("aria-expanded")
        ).toBe("true");
        expect(getByTestId("month-cards-cancelled-2026-11").getAttribute("aria-hidden")).toBe(
            "false"
        );
        expect(getByTestId("month-cards-cancelled-2026-10").getAttribute("aria-hidden")).toBe(
            "false"
        );

        // Done column default: 2 months + load-all, nothing expanded.
        expect(childIds(body(container))).toEqual([
            "month-done-2026-11",
            "month-done-2026-10",
            "done-load-all"
        ]);
        expect(getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(queryByTestId("done-pinned-footer")).toBeNull();

        // Loading all done months does not disturb the cancelled expansions.
        await fireEvent.click(getByTestId("done-load-all"));
        await tick();
        expect(getByTestId("month-header-done-2026-09").getAttribute("aria-expanded")).toBe(
            "false"
        );
        expect(
            getByTestId("month-header-cancelled-2026-11").getAttribute("aria-expanded")
        ).toBe("true");
        expect(
            getByTestId("month-header-cancelled-2026-10").getAttribute("aria-expanded")
        ).toBe("true");
    });
});
