import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { writable } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KanbanBoard from "@/ui/KanbanBoard.svelte";
import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task, TaskFilter, TaskStatus } from "@/model/tasks";
import { columnViewStore } from "@/stores/columnViewStore";
import { COLUMN_VIEW_STORAGE_KEY, DEFAULT_COLUMN_VIEW_PREFS } from "@/ui/columnViewPreference";

// Pin the live clock so the meeting fixtures stay "today" as real time moves.
vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 11, 12, 0, 0))
}));

setMessages({
    topBarTitle: "任务看板",
    kanbanTitle: "日记任务看板",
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
    logs: "进展",
    monthCurrent: "本月",
    viewSwitch: "切换视图",
    viewBoard: "看板",
    viewTimeline: "时间线",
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
    timelineCloseDay: "关闭任务展开层",
    timelineOpenDay: "展开 {date} 的 {count} 项任务",
    moveNotice: "已把「{title}」移入「{column} · {month}」",
    undo: "撤销",
    meetingColumnTitle: "会议",
    meetingColumnSubtitle: "今日 · 按时间 · 不计入任务统计",
    meetingEmpty: "今天没有会议",
    meetingSyncNormal: "日历同步正常",
    meetingSyncNow: "立即同步",
    meetingPendingBanner: "过去 7 天有 {count} 场会议待补结论：{title}",
    meetingPendingEntry: "今日待补 {count}",
    meetingPendingHistory: "历史待补 {count}",
    cancelledStripCount: "已取消 {count}",
    cancelledTasksAria: "已取消任务",
    meetingStatsMeetings: "会议",
    meetingStatsPending: "待补结论",
    meetingUntitled: "（无标题会议）",
    meetingAllDay: "全天",
    columnViewAll: "全部展示",
    columnViewPriority: "按优先级",
    columnViewStart: "按开始日期",
    columnViewDue: "按到期日期",
    columnViewNoDue: "无到期日",
    columnViewAria: "显示方式"
}, "zh-CN");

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

function baseProps(tasks: Task[]): BoardProps {
    return {
        tasks,
        filter: { scope: "all", priority: "all", search: "", today: "2026-12-07" },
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
        onRefresh: vi.fn(),
        onExport: vi.fn(),
        onOpenSettings: vi.fn()
    };
}

// Card clicks open the detail after a short delay so that a double-click can
// cancel the pending open and open the source note instead.
const OPEN_DELAY_MS = 250;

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
    vi.useRealTimers();
});

describe("KanbanBoard", () => {
    it("renders custom priority names in the filter and on cards", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([task("t1", "todo", "高优任务", { priority: "0" })])
        });

        const filter = getByTestId("filter-priority") as HTMLSelectElement;
        expect(filter.options[0].textContent).toBe("全部优先级");
        expect(filter.options[1].textContent).toBe("紧急");
        expect(
            getByTestId("task-t1").querySelector(".task-card-priority-label")?.textContent
        ).toBe("紧急");
    });

    it("renders three columns and hides the empty cancelled bin", () => {
        const { getByTestId, queryByTestId, getByText } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "todo", "写周报"),
                task("t2", "doing", "评审")
            ])
        });
        expect(getByTestId("column-todo").textContent).toContain("1");
        expect(getByTestId("column-doing").textContent).toContain("1");
        expect(getByTestId("column-done").textContent).toContain("0");
        expect(queryByTestId("column-cancelled")).toBeNull();
        expect(queryByTestId("cancelled-bin")).toBeNull();
        expect(getByText("写周报")).toBeTruthy();
        expect(getByText("评审")).toBeTruthy();
    });

    it("folds the cancelled column into a bin that expands and collapses", async () => {
        const { getByTestId, queryByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("c1", "cancelled", "取消一", { start: "2026-10-09" }),
                task("c2", "cancelled", "取消二", { start: "2026-11-09" })
            ])
        });
        const bin = getByTestId("cancelled-bin");
        expect(bin.textContent).toContain("已取消 2");
        expect(bin.getAttribute("aria-expanded")).toBe("false");
        expect(queryByTestId("column-cancelled")).toBeNull();

        await fireEvent.click(bin);
        expect(queryByTestId("cancelled-bin")).toBeNull();
        expect(getByTestId("column-cancelled")).toBeTruthy();
        expect(getByTestId("cancelled-collapse").getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(getByTestId("cancelled-collapse"));
        expect(getByTestId("month-cancelled-2026-10").textContent).toContain("取消一");

        await fireEvent.keyDown(getByTestId("column-cancelled"), { key: "Escape" });
        expect(queryByTestId("column-cancelled")).toBeNull();
        expect(getByTestId("cancelled-bin")).toBeTruthy();
        expect(document.activeElement).toBe(getByTestId("cancelled-bin"));
    });

    it("counts only the filtered cancelled tasks in the bin", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("c1", "cancelled", "保留"),
                    task("c2", "cancelled", "别的")
                ]),
                filter: { scope: "all", priority: "all", search: "保留", today: "2026-12-07" }
            }
        });
        expect(getByTestId("cancelled-bin").textContent).toContain("已取消 1");
    });

    it("hides the bin when no cancelled task matches the filter", () => {
        const { queryByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("c1", "cancelled", "保留")]),
                filter: { scope: "all", priority: "all", search: "不存在", today: "2026-12-07" }
            }
        });
        expect(queryByTestId("cancelled-bin")).toBeNull();
        expect(queryByTestId("column-cancelled")).toBeNull();
    });

    it("does not accept a drop on the folded bin", async () => {
        const onStatusChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("t1", "todo", "写周报"),
                    task("c1", "cancelled", "取消的任务")
                ]),
                onStatusChange
            }
        });
        await fireEvent.dragStart(getByTestId("task-t1"));
        await fireEvent.drop(getByTestId("cancelled-bin"));
        expect(onStatusChange).not.toHaveBeenCalled();
    });

    it("opens the detail only after the click delay", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail
            }
        });
        await fireEvent.click(getByTestId("task-t1"));
        expect(onOpenDetail).not.toHaveBeenCalled();
        vi.advanceTimersByTime(OPEN_DELAY_MS - 1);
        expect(onOpenDetail).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onOpenDetail).toHaveBeenCalledTimes(1);
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("opens the detail when the click lands on a nested card element", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报", { description: "描述" })]),
                onOpenDetail
            }
        });

        // The nested description/progress testids also start with `task-`, so
        // card delegation must still resolve the enclosing card id.
        await fireEvent.click(getByTestId("task-description-t1"));
        expect(onOpenDetail).not.toHaveBeenCalled();
        vi.advanceTimersByTime(OPEN_DELAY_MS);
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("opens the detail when a description thumbnail on a card is clicked", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("t1", "todo", "写周报", { description: "![](assets/a.png)" })
                ]),
                onOpenDetail
            }
        });

        await fireEvent.click(getByTestId("card-desc-thumb"));
        expect(onOpenDetail).not.toHaveBeenCalled();

        vi.advanceTimersByTime(OPEN_DELAY_MS);
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("closes the detail on a blank board click and cancels a pending card open", async () => {
        const onOpenDetail = vi.fn();
        const onCloseDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail,
                onCloseDetail
            }
        });
        await fireEvent.click(getByTestId("task-t1"));
        const body = getByTestId("column-todo").querySelector(
            ".kanban-column-body"
        ) as HTMLElement;
        await fireEvent.click(body);
        vi.advanceTimersByTime(OPEN_DELAY_MS);
        expect(onCloseDetail).toHaveBeenCalledTimes(1);
        expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("does not close the detail when clicking a card or the top bar", async () => {
        const onCloseDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onCloseDetail
            }
        });
        await fireEvent.click(getByTestId("task-t1"));
        await fireEvent.click(getByTestId("filter-search"));
        expect(onCloseDetail).not.toHaveBeenCalled();
    });

    it("does not close the detail when clicking a month header", async () => {
        const onCloseDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("dec", "done", "十二月完成", { start: "2026-12-02" }),
                    task("nov", "done", "十一月完成", { start: "2026-11-15" })
                ]),
                onCloseDetail
            }
        });
        await fireEvent.click(getByTestId("month-header-done-2026-11"));
        expect(onCloseDetail).not.toHaveBeenCalled();
    });

    it("opens the source note on double-click instead of the detail", async () => {
        const onOpenDetail = vi.fn();
        const onOpenSource = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail,
                onOpenSource
            }
        });
        const card = getByTestId("task-t1");
        // A real double-click dispatches two clicks before the dblclick; the
        // second click replaces the first click's pending timer.
        await fireEvent.click(card);
        await fireEvent.click(card);
        await fireEvent.dblClick(card);
        vi.advanceTimersByTime(OPEN_DELAY_MS * 2);
        expect(onOpenDetail).not.toHaveBeenCalled();
        expect(onOpenSource).toHaveBeenCalledTimes(1);
        expect(onOpenSource).toHaveBeenCalledWith("t1");
    });

    it("opens the source note from a double-click on a nested card element", async () => {
        const onOpenDetail = vi.fn();
        const onOpenSource = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报", { description: "描述" })]),
                onOpenDetail,
                onOpenSource
            }
        });
        const nested = getByTestId("task-description-t1");
        // Real browser order: mousedown/mouseup/click twice, then dblclick.
        // The double-click must still resolve the enclosing card.
        await fireEvent.click(nested);
        await fireEvent.click(nested);
        await fireEvent.dblClick(nested);
        vi.advanceTimersByTime(OPEN_DELAY_MS * 2);
        expect(onOpenDetail).not.toHaveBeenCalled();
        expect(onOpenSource).toHaveBeenCalledTimes(1);
        expect(onOpenSource).toHaveBeenCalledWith("t1");
    });

    it("does not create a task when a card is double-clicked", async () => {
        const onCreate = vi.fn();
        const onOpenSource = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onCreate,
                onOpenSource
            }
        });
        await fireEvent.dblClick(getByTestId("task-t1"));
        expect(onCreate).not.toHaveBeenCalled();
        expect(onOpenSource).toHaveBeenCalledWith("t1");
    });

    it("calls onCreate on double-clicking the empty state of the todo column", async () => {
        const onCreate = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "doing", "评审")]),
                onCreate
            }
        });
        const todoColumn = getByTestId("column-todo");
        const empty = todoColumn.querySelector(".kanban-column-empty") as HTMLElement;
        expect(empty).not.toBeNull();
        await fireEvent.dblClick(empty);
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it("calls onCreate on double-clicking blank space in the todo column body", async () => {
        const onCreate = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onCreate
            }
        });
        const body = getByTestId("column-todo").querySelector(".kanban-column-body") as HTMLElement;
        await fireEvent.dblClick(body);
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it("ignores double-clicks on other column bodies and the todo header", async () => {
        const onCreate = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onCreate
            }
        });
        const doingBody = getByTestId("column-doing").querySelector(
            ".kanban-column-body"
        ) as HTMLElement;
        await fireEvent.dblClick(doingBody);
        const todoHeader = getByTestId("column-todo").querySelector(
            ".kanban-column-header"
        ) as HTMLElement;
        await fireEvent.dblClick(todoHeader);
        expect(onCreate).not.toHaveBeenCalled();
    });

    it("keeps a single pending timer when both clicks arrive", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail
            }
        });
        const card = getByTestId("task-t1");
        await fireEvent.click(card);
        await fireEvent.click(card);
        vi.advanceTimersByTime(OPEN_DELAY_MS);
        expect(onOpenDetail).toHaveBeenCalledTimes(1);
    });

    it("clears the pending click timer when the board is destroyed", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId, unmount } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail
            }
        });
        await fireEvent.click(getByTestId("task-t1"));
        unmount();
        vi.advanceTimersByTime(OPEN_DELAY_MS);
        expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("shows a setup banner when no notebook is configured", async () => {
        const onOpenSettings = vi.fn();
        const { getByTestId, getByText } = render(KanbanBoard, {
            props: { ...baseProps([]), notebookConfigured: false, onOpenSettings }
        });
        expect(getByTestId("notebook-banner")).toBeTruthy();
        await fireEvent.click(getByText("打开设置"));
        expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });

    it("does not show the setup banner when a notebook is configured", () => {
        const { queryByTestId } = render(KanbanBoard, { props: baseProps([]) });
        expect(queryByTestId("notebook-banner")).toBeNull();
    });

    it("emits filter changes", async () => {
        const onFilterChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([]), onFilterChange }
        });
        await fireEvent.change(getByTestId("filter-scope"), { target: { value: "today" } });
        expect(onFilterChange).toHaveBeenCalledWith({ scope: "today" });
    });

    it("emits priority and search filter changes", async () => {
        const onFilterChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([]), onFilterChange }
        });
        await fireEvent.change(getByTestId("filter-priority"), { target: { value: "1" } });
        expect(onFilterChange).toHaveBeenCalledWith({ priority: "1" });
        await fireEvent.input(getByTestId("filter-search"), { target: { value: "周报" } });
        expect(onFilterChange).toHaveBeenCalledWith({ search: "周报" });
    });

    it("calls onCreate and onRefresh from the top bar", async () => {
        const onCreate = vi.fn();
        const onRefresh = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([]), onCreate, onRefresh }
        });
        await fireEvent.click(getByTestId("create-button"));
        expect(onCreate).toHaveBeenCalledTimes(1);
        await fireEvent.click(getByTestId("refresh-button"));
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it("shows loading, error and retry states", async () => {
        const onRefresh = vi.fn();
        const { getByTestId, getByText } = render(KanbanBoard, {
            props: {
                ...baseProps([]),
                loading: true,
                error: "boom",
                onRefresh
            }
        });
        expect(getByTestId("board-loading").textContent).toContain("加载中…");
        expect(getByTestId("board-error").textContent).toContain("boom");
        await fireEvent.click(getByTestId("retry-button"));
        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(getByText("重试")).toBeTruthy();
    });

    it("shows the empty state in every rendered empty column", () => {
        const { getAllByText, queryByTestId } = render(KanbanBoard, {
            props: baseProps([])
        });
        expect(getAllByText("暂无任务")).toHaveLength(3);
        expect(queryByTestId("column-cancelled")).toBeNull();
        expect(queryByTestId("cancelled-bin")).toBeNull();
    });

    it("applies the priority filter to all columns", () => {
        const { queryByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("p0", "todo", "高优", { priority: "0" }),
                    task("p2", "doing", "低优", { priority: "2" })
                ]),
                filter: {
                    scope: "all",
                    priority: "0",
                    search: "",
                    today: "2026-12-07"
                }
            }
        });
        expect(queryByTestId("task-p0")).toBeTruthy();
        expect(queryByTestId("task-p2")).toBeNull();
    });

    it("applies the search filter to all columns", () => {
        const { queryByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("a", "todo", "写周报"),
                    task("b", "done", "评审材料")
                ]),
                filter: {
                    scope: "all",
                    priority: "all",
                    search: "周报",
                    today: "2026-12-07"
                }
            }
        });
        expect(queryByTestId("task-a")).toBeTruthy();
        expect(queryByTestId("task-b")).toBeNull();
    });

    it("sorts cards inside a column by priority then start date", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("low", "todo", "低优", { priority: "2", start: "2026-12-01" }),
                task("high", "todo", "高优", { priority: "0", start: "2026-12-09" }),
                task("mid", "todo", "中优", { priority: "1", start: "2026-12-05" })
            ])
        });
        const ids = Array.from(
            getByTestId("column-todo").querySelectorAll(".task-card")
        ).map((element) => element.getAttribute("data-testid"));
        expect(ids).toEqual(["task-high", "task-mid", "task-low"]);
    });

    it("renders a description snippet only when the description is non-empty", () => {
        const { getByTestId, queryByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("with-desc", "todo", "有描述", { description: "第一行\n第二行" }),
                task("no-desc", "todo", "无描述")
            ])
        });

        const snippet = getByTestId("task-description-with-desc");
        expect(snippet.textContent).toContain("第一行");
        expect(snippet.textContent).toContain("第二行");
        expect(queryByTestId("task-description-no-desc")).toBeNull();
    });

    it("shows the progress percentage and fills the progress bar", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "doing", "写周报", { progress: 45 }),
                task("t2", "todo", "评审", { progress: 0 })
            ])
        });

        const progress = getByTestId("task-progress-t1");
        expect(progress.textContent).toContain("45%");
        expect(progress.getAttribute("aria-valuenow")).toBe("45");
        expect(
            (progress.querySelector(".task-card-progress-fill") as HTMLElement).style.width
        ).toBe("45%");
        expect(getByTestId("task-progress-t2").textContent).toContain("0%");
    });

    it("renders card details: priority bar, date range, log count and source date", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                // Far-future dates keep the "not overdue" assertion stable
                // regardless of the real clock: TaskCard only receives `task`
                // and derives overdue from todayStr().
                task("t1", "todo", "写周报", {
                    priority: "1",
                    start: "2999-12-05",
                    end: "2999-12-08",
                    docDate: "2999-12-05",
                    logCount: 3
                })
            ])
        });
        const card = getByTestId("task-t1");
        expect(card.className).toContain("priority-1");
        expect(card.getAttribute("draggable")).toBe("true");
        expect(card.querySelector(".task-card-dates")?.textContent).toBe("12-05 → 12-08");
        expect(card.querySelector(".task-card-logs")?.textContent).toContain("3");
        expect(card.querySelector(".task-card-source")?.textContent).toBe("12-05");
        expect(card.querySelector(".task-card-dates.overdue")).toBeNull();
    });

    it("shows a single date for tasks without an end date", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([task("t1", "todo", "单日任务", { start: "2026-12-07" })])
        });
        expect(getByTestId("task-t1").querySelector(".task-card-dates")?.textContent).toBe(
            "12-07"
        );
    });

    it("marks card dates as overdue", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "todo", "逾期任务", {
                    start: "2020-01-01",
                    end: "2020-01-02"
                })
            ])
        });
        expect(getByTestId("task-t1").querySelector(".task-card-dates.overdue")).toBeTruthy();
    });

    it("does not mark dates as overdue for finished tasks", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "done", "已完成任务", {
                    start: "2020-01-01",
                    end: "2020-01-02"
                }),
                task("t2", "cancelled", "已取消任务", {
                    start: "2020-01-01",
                    end: "2020-01-02"
                })
            ])
        });
        await fireEvent.click(getByTestId("cancelled-bin"));
        expect(getByTestId("task-t1").querySelector(".task-card-dates.overdue")).toBeNull();
        expect(getByTestId("task-t2").querySelector(".task-card-dates.overdue")).toBeNull();
    });

    it("does not emit onStatusChange without drag and drop", () => {
        const onStatusChange = vi.fn();
        render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onStatusChange }
        });
        expect(onStatusChange).not.toHaveBeenCalled();
    });

    it("moves a card to another column on drop", async () => {
        const onStatusChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onStatusChange }
        });
        await fireEvent.dragStart(getByTestId("task-t1"));
        await fireEvent.drop(getByTestId("column-doing"));
        expect(onStatusChange).toHaveBeenCalledWith("t1", "doing");
    });

    it("ignores a drop on the same column", async () => {
        const onStatusChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onStatusChange }
        });
        await fireEvent.dragStart(getByTestId("task-t1"));
        await fireEvent.drop(getByTestId("column-todo"));
        expect(onStatusChange).not.toHaveBeenCalled();
    });

    it("groups done tasks by start month, newest month first", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("dec", "done", "十二月完成", { start: "2026-12-02", end: "2026-12-05" }),
                task("nov", "done", "十一月完成", { start: "2026-11-15", end: "2026-12-01" })
            ])
        });
        const groups = Array.from(
            getByTestId("column-done").querySelectorAll(".task-month-group")
        );
        expect(groups.map((group) => group.getAttribute("data-month"))).toEqual([
            "2026-12",
            "2026-11"
        ]);
        expect(getByTestId("month-done-2026-12").textContent).toContain("2026年12月");
        expect(getByTestId("month-done-2026-11").textContent).toContain("2026年11月");
        expect(getByTestId("month-done-2026-12").textContent).toContain("十二月完成");
        expect(getByTestId("month-done-2026-11").textContent).toContain("十一月完成");
    });

    it("groups cancelled tasks by start month as well", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("cancelled", "cancelled", "取消的任务", { start: "2026-10-09" })
            ])
        });
        await fireEvent.click(getByTestId("cancelled-bin"));
        expect(getByTestId("month-cancelled-2026-10").textContent).toContain("取消的任务");
    });

    it("leaves the todo and doing columns ungrouped", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("todo", "todo", "待办"),
                task("doing", "doing", "进行中")
            ])
        });
        expect(getByTestId("column-todo").querySelector(".task-month-group")).toBeNull();
        expect(getByTestId("column-doing").querySelector(".task-month-group")).toBeNull();
    });

    it("collapses every month by default, including the newest", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("dec", "done", "十二月完成", { start: "2026-12-02" }),
                task("nov", "done", "十一月完成", { start: "2026-11-15" })
            ])
        });
        expect(
            getByTestId("month-header-done-2026-12").getAttribute("aria-expanded")
        ).toBe("false");
        expect(
            getByTestId("month-cards-done-2026-12").getAttribute("aria-hidden")
        ).toBe("true");
        expect(
            getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")
        ).toBe("false");
        expect(
            getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")
        ).toBe("true");
    });

    it("marks the current month group", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("dec", "done", "十二月完成", { start: "2026-12-02" }),
                task("nov", "done", "十一月完成", { start: "2026-11-15" })
            ])
        });
        expect(getByTestId("month-done-2026-12").textContent).toContain("本月");
        expect(getByTestId("month-done-2026-11").textContent).not.toContain("本月");
    });

    it("toggles a month group when its header is clicked", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("dec", "done", "十二月完成", { start: "2026-12-02" }),
                task("nov", "done", "十一月完成", { start: "2026-11-15" })
            ])
        });
        const header = getByTestId("month-header-done-2026-11");
        const cards = getByTestId("month-cards-done-2026-11");
        await fireEvent.click(header);
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(cards.getAttribute("aria-hidden")).toBe("false");
        await fireEvent.click(header);
        expect(header.getAttribute("aria-expanded")).toBe("false");
        expect(cards.getAttribute("aria-hidden")).toBe("true");
    });

    it("hides month groups that have no tasks after filtering", () => {
        const { getByTestId, queryByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([
                    task("dec", "done", "高优完成", { start: "2026-12-02", priority: "0" }),
                    task("nov", "done", "低优完成", { start: "2026-11-15", priority: "2" })
                ]),
                filter: {
                    scope: "all",
                    priority: "0",
                    search: "",
                    today: "2026-12-07"
                }
            }
        });
        expect(getByTestId("month-done-2026-12")).toBeTruthy();
        expect(queryByTestId("month-done-2026-11")).toBeNull();
        expect(getByTestId("column-done").textContent).toContain("1");
    });

    it("keeps the target month collapsed when a task is dropped into a grouped column", async () => {
        const onStatusChange = vi.fn();
        const existing = task("existing", "done", "已有完成", { start: "2026-12-02" });
        const moving = task("moving", "todo", "移动任务", { start: "2026-11-20" });
        const { getByTestId, queryByTestId, rerender } = render(KanbanBoard, {
            props: { ...baseProps([existing, moving]), onStatusChange }
        });
        expect(queryByTestId("month-header-done-2026-11")).toBeNull();

        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-done"));
        expect(onStatusChange).toHaveBeenCalledWith("moving", "done");

        await rerender({
            ...baseProps([existing, { ...moving, status: "done", marker: "x" }]),
            onStatusChange
        });
        expect(
            getByTestId("month-header-done-2026-11").getAttribute("aria-expanded")
        ).toBe("false");
        expect(
            getByTestId("month-cards-done-2026-11").getAttribute("aria-hidden")
        ).toBe("true");
    });

    it("shows a move notice with undo after dropping into a grouped column", async () => {
        const onStatusChange = vi.fn();
        const onUndoStatusChange = vi.fn();
        const moving = task("moving", "todo", "移动任务", { start: "2026-11-20" });
        const { getByTestId, queryByTestId, rerender } = render(KanbanBoard, {
            props: {
                ...baseProps([moving]),
                onStatusChange,
                onUndoStatusChange
            }
        });

        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-done"));

        const notice = getByTestId("move-notice");
        expect(notice.textContent).toContain("移动任务");
        expect(notice.textContent).toContain("已完成");
        expect(notice.textContent).toContain("2026年11月");

        await rerender({
            ...baseProps([{ ...moving, status: "done", marker: "x" }]),
            onStatusChange,
            onUndoStatusChange
        });
        expect(
            getByTestId("column-done")
                .querySelector(".kanban-column-count")
                ?.classList.contains("is-flashing")
        ).toBe(true);
        expect(
            getByTestId("month-done-2026-11")
                .querySelector(".task-month-count")
                ?.classList.contains("is-flashing")
        ).toBe(true);

        await fireEvent.click(getByTestId("undo-move"));
        expect(onUndoStatusChange).toHaveBeenCalledWith(
            "moving",
            "todo",
            "2026-11-20",
            "",
            0
        );
        expect(queryByTestId("move-notice")).toBeNull();
    });

    it("passes the previous progress to undo so 100% can be rolled back", async () => {
        const onStatusChange = vi.fn();
        const onUndoStatusChange = vi.fn();
        const moving = task("moving", "doing", "进行中任务", {
            start: "2026-11-20",
            progress: 40
        });
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([moving]),
                onStatusChange,
                onUndoStatusChange
            }
        });

        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-done"));
        await fireEvent.click(getByTestId("undo-move"));

        expect(onUndoStatusChange).toHaveBeenCalledWith(
            "moving",
            "doing",
            "2026-11-20",
            "",
            40
        );
    });

    it("dismisses the move notice after 8 seconds", async () => {
        const onStatusChange = vi.fn();
        const { getByTestId, queryByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("moving", "todo", "移动任务")]), onStatusChange }
        });
        await fireEvent.dragStart(getByTestId("task-moving"));
        await fireEvent.drop(getByTestId("column-done"));
        expect(getByTestId("move-notice")).toBeTruthy();
        vi.advanceTimersByTime(8000);
        await tick();
        expect(queryByTestId("move-notice")).toBeNull();
    });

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
        const first = render(KanbanBoard, {
            props: { ...baseProps([]), onExport }
        });
        await fireEvent.click(first.getByTestId("export-button"));
        expect(onExport).toHaveBeenCalledTimes(1);
        first.unmount();

        const loading = render(KanbanBoard, {
            props: { ...baseProps([]), loading: true, onExport }
        });
        expect(
            (loading.getByTestId("export-button") as HTMLButtonElement).disabled
        ).toBe(true);
    });
});

function meeting(overrides: Partial<MeetingEvent> = {}): StoredMeeting {
    return {
        blockId: "c1",
        docId: "doc-1",
        titleBlockId: null,
        event: {
            accountId: "a1",
            calendarHref: "https://cal.example/dav/c1/",
            uid: "uid-1",
            recurrenceId: "",
            href: "https://cal.example/dav/c1/e1.ics",
            date: "2026-12-11",
            start: "2026-12-11 10:00",
            end: "2026-12-11 11:00",
            allDay: false,
            title: "周会",
            location: "",
            attendees: [],
            status: "confirmed",
            rrule: "",
            ...overrides
        },
        hasConclusion: false,
        reschedulePending: false,
        actionItems: []
    };
}

describe("KanbanBoard meeting column", () => {
    it("keeps the board unchanged when no calendar is configured", () => {
        const { queryByTestId } = render(KanbanBoard, {
            props: baseProps([task("t1", "todo", "写周报")])
        });
        expect(queryByTestId("meeting-column")).toBeNull();
        expect(queryByTestId("meeting-pending-banner")).toBeNull();
        expect(queryByTestId("board-stats")).toBeNull();
    });

    it("renders the meeting column leftmost, historical pending rows and separate stats", async () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId, queryByTestId, container } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                calendarVisible: true,
                meetings: [meeting()],
                calendarPending: [
                    { blockId: "c1", date: "2026-12-10", title: "评审" }
                ],
                onOpenMeeting
            }
        });
        const columns = container.querySelector(".kanban-columns");
        expect(columns?.children[0].getAttribute("data-testid")).toBe("meeting-column");
        expect(getByTestId("meeting-column")).toBeTruthy();
        expect(getByTestId("column-todo")).toBeTruthy();
        expect(queryByTestId("meeting-pending-banner")).toBeNull();
        expect(getByTestId("meeting-pending-history").textContent).toContain("历史待补 1");
        const row = getByTestId("meeting-pending-history-item");
        expect(row.textContent).toContain("12月10日");
        await fireEvent.click(row);
        expect(onOpenMeeting).toHaveBeenCalledWith("c1");
        expect(getByTestId("board-stats").textContent).toContain("会议 1");
        expect(getByTestId("board-stats").textContent).toContain("待补结论 1");
    });

    it("passes the board search into the meeting column", () => {
        const { queryByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([]),
                filter: { scope: "all", priority: "all", search: "不存在的会议", today: "2026-12-11" },
                calendarVisible: true,
                meetings: [meeting()]
            }
        });
        expect(queryByTestId("meeting-card-c1")).toBeNull();
        expect(queryByTestId("meeting-empty")).not.toBeNull();
    });

    it("closes both drawers on a blank board click", async () => {
        const onCloseDetail = vi.fn();
        const onCloseMeeting = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([]),
                calendarVisible: true,
                meetings: [meeting()],
                onCloseDetail,
                onCloseMeeting
            }
        });
        const body = getByTestId("column-todo").querySelector(
            ".kanban-column-body"
        ) as HTMLElement;
        await fireEvent.click(body);
        expect(onCloseDetail).toHaveBeenCalledTimes(1);
        expect(onCloseMeeting).toHaveBeenCalledTimes(1);
    });

    it("does not treat meeting cards, the pending entry or a history row as blank", async () => {
        const onCloseMeeting = vi.fn();
        const onOpenMeeting = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([]),
                calendarVisible: true,
                meetings: [meeting()],
                calendarPending: [{ blockId: "h1", date: "2026-12-10", title: "评审" }],
                onCloseMeeting,
                onOpenMeeting
            }
        });

        await fireEvent.click(getByTestId("meeting-card-c1"));
        await fireEvent.click(getByTestId("meeting-pending-entry"));
        await fireEvent.click(getByTestId("meeting-pending-history-item"));
        expect(onCloseMeeting).not.toHaveBeenCalled();
        expect(onOpenMeeting).toHaveBeenCalledWith("h1");
    });

    it("keeps the meeting panel open on a blank timeline click", async () => {
        const onCloseMeeting = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                calendarVisible: true,
                meetings: [meeting()],
                onCloseMeeting
            }
        });
        await fireEvent.click(getByTestId("view-timeline"));
        await fireEvent.click(getByTestId("timeline-view"));
        expect(onCloseMeeting).not.toHaveBeenCalled();
    });

    it("opens the plugin settings from the gear button in the filter bar", async () => {
        const onOpenSettings = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onOpenSettings }
        });

        const button = getByTestId("open-settings");
        expect(button.tagName).toBe("BUTTON");
        expect(button.getAttribute("aria-label")).toBe("打开设置");
        expect(button.getAttribute("title")).toBe("打开设置");

        // Sits at the start of the shared filter bar, before the scope dropdown.
        expect(button.closest(".kanban-filters")?.firstElementChild).toBe(button);
        expect(
            button.compareDocumentPosition(getByTestId("filter-scope")) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        await fireEvent.click(button);
        expect(onOpenSettings).toHaveBeenCalledTimes(1);

        // The topbar is shared by both views: the gear stays in the timeline.
        await fireEvent.click(getByTestId("view-timeline"));
        await fireEvent.click(getByTestId("open-settings"));
        expect(onOpenSettings).toHaveBeenCalledTimes(2);
    });

    it("draws a traditional gear, not the old sun-like glyph", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onOpenSettings: vi.fn() }
        });

        const svg = getByTestId("open-settings").querySelector("svg");
        expect(svg?.getAttribute("data-icon")).toBe("settings-gear");
        // The ring + eight short rays glyph reads as a small sun.
        expect(svg?.innerHTML).not.toContain("M10 2.5v2");
        expect(svg?.querySelector("path")?.getAttribute("d")).toBeTruthy();
    });
});

describe("column display modes", () => {
    async function chooseMode(column: Element, mode: string): Promise<void> {
        await fireEvent.click(column.querySelector('[data-testid="column-view-button"]') as Element);
        await tick();
        await fireEvent.click(column.querySelector(`[data-testid="column-view-${mode}"]`) as Element);
        await tick();
    }

    function headers(column: Element): Element[] {
        return [...column.querySelectorAll('[data-testid^="task-group-header-"]')];
    }

    it("offers a display-mode menu on the todo and doing columns only", () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "todo", "未开始"),
                task("t2", "doing", "进行中"),
                task("t3", "done", "已完成")
            ])
        });
        expect(
            getByTestId("column-todo").querySelector('[data-testid="column-view-button"]')
        ).toBeTruthy();
        expect(
            getByTestId("column-doing").querySelector('[data-testid="column-view-button"]')
        ).toBeTruthy();
        expect(
            getByTestId("column-done").querySelector('[data-testid="column-view-button"]')
        ).toBeNull();
        expect(document.querySelectorAll('[data-testid="column-view-button"]').length).toBe(2);
    });

    it("groups the todo column by priority, hiding empty priorities", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("p2a", "todo", "P2 晚", { priority: "2", start: "2026-12-09" }),
                task("p0", "todo", "P0", { priority: "0", start: "2026-12-10" }),
                task("p2b", "todo", "P2 早", { priority: "2", start: "2026-12-08" })
            ])
        });
        const column = getByTestId("column-todo");
        await chooseMode(column, "priority");

        const groupHeaders = headers(column);
        expect(groupHeaders.map((header) => header.getAttribute("data-group"))).toEqual([
            "p0",
            "p2"
        ]);
        expect(groupHeaders[0].textContent).toContain("P0 高");
        expect(
            groupHeaders[1].querySelector('[data-testid="task-group-count-todo-p2"]')?.textContent
        ).toBe("2");
        const cards = [...column.querySelectorAll(".task-card")].map((card) =>
            card.getAttribute("data-testid")
        );
        expect(cards).toEqual(["task-p0", "task-p2b", "task-p2a"]);
    });

    it("groups the todo column by start date, oldest first", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("later", "todo", "晚", { start: "2026-12-20" }),
                task("earlier", "todo", "早", { start: "2026-12-01" })
            ])
        });
        const column = getByTestId("column-todo");
        columnViewStore.set({ todo: "start", doing: "flat" });
        await tick();

        const groupHeaders = headers(column);
        expect(groupHeaders.map((header) => header.getAttribute("data-group"))).toEqual([
            "start-2026-12-01",
            "start-2026-12-20"
        ]);
    });

    it("groups the todo column by due date and keeps a no-due group last", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([
                task("none", "todo", "无到期"),
                task("late", "todo", "晚到期", { end: "2026-12-31" }),
                task("early", "todo", "早到期", { end: "2026-12-05" })
            ])
        });
        const column = getByTestId("column-todo");
        columnViewStore.set({ todo: "due", doing: "flat" });
        await tick();

        const groupHeaders = headers(column);
        expect(groupHeaders.map((header) => header.getAttribute("data-group"))).toEqual([
            "due-2026-12-05",
            "due-2026-12-31",
            "no-due"
        ]);
        expect(groupHeaders[2].textContent).toContain("无到期日");
    });

    it("restores the saved mode and persists a new one per column", async () => {
        columnViewStore.set({ todo: "due", doing: "flat" });
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([task("t1", "todo", "A", { end: "2026-12-31" })])
        });
        expect(
            getByTestId("column-todo").querySelector('[data-testid="column-view-button"]')
                ?.textContent
        ).toContain("按到期日期");

        await chooseMode(getByTestId("column-doing"), "priority");
        expect(JSON.parse(localStorage.getItem(COLUMN_VIEW_STORAGE_KEY) ?? "{}")).toEqual({
            todo: "due",
            doing: "priority"
        });
    });

    it("filters before grouping, so group counts follow the search", async () => {
        columnViewStore.set({ todo: "start", doing: "flat" });
        const props = baseProps([
            task("alpha", "todo", "Alpha", { start: "2026-12-01" }),
            task("beta", "todo", "Beta", { start: "2026-12-02" })
        ]);
        props.filter = { ...props.filter, search: "Alpha" };
        const { getByTestId } = render(KanbanBoard, { props });

        const column = getByTestId("column-todo");
        const groupHeaders = headers(column);
        expect(groupHeaders.length).toBe(1);
        expect(
            groupHeaders[0].querySelector('[data-testid="task-group-count-todo-start-2026-12-01"]')
                ?.textContent
        ).toBe("1");
    });

    it("uses the configured priority labels and colours in group headers", async () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "中", "2": "普通" }
        });
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([task("p0", "todo", "P0", { priority: "0" })])
        });
        const column = getByTestId("column-todo");
        columnViewStore.set({ todo: "priority", doing: "flat" });
        await tick();
        const groupHeader = column.querySelector('[data-testid="task-group-header-todo-p0"]');
        expect(groupHeader?.textContent).toContain("紧急");
        expect(groupHeader?.classList.contains("priority-0")).toBe(true);
    });

    it("labels tomorrow in start-date groups", async () => {
        const { getByTestId } = render(KanbanBoard, {
            props: baseProps([task("tomorrow", "todo", "明天的事", { start: "2026-12-08" })])
        });
        const column = getByTestId("column-todo");
        columnViewStore.set({ todo: "start", doing: "flat" });
        await tick();
        expect(
            column.querySelector('[data-testid="task-group-header-todo-start-2026-12-08"]')
                ?.textContent
        ).toContain("明天 ·");
    });

    it("does not write anything when dropping inside a grouped column", async () => {
        columnViewStore.set({ todo: "priority", doing: "flat" });
        const onStatusChange = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: { ...baseProps([task("t1", "todo", "写周报")]), onStatusChange }
        });
        await fireEvent.dragStart(getByTestId("task-t1"));
        await fireEvent.drop(getByTestId("column-todo"));
        expect(onStatusChange).not.toHaveBeenCalled();
    });
});
