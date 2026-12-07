import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import KanbanBoard from "@/ui/KanbanBoard.svelte";
import { setMessages } from "@/i18n";
import type { Task, TaskFilter, TaskStatus } from "@/model/tasks";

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
    newTask: "新建任务",
    notebookNotConfigured: "请先选择并配置日记笔记本",
    openSettings: "打开设置",
    logs: "进展"
});

interface BoardProps {
    tasks: Task[];
    filter: TaskFilter;
    loading: boolean;
    error: string;
    notebookConfigured: boolean;
    onFilterChange: (patch: Partial<TaskFilter>) => void;
    onCreate: () => void;
    onOpenDetail: (taskId: string) => void;
    onStatusChange: (taskId: string, status: TaskStatus) => void;
    onRefresh: () => void;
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
        onStatusChange: vi.fn(),
        onRefresh: vi.fn(),
        onOpenSettings: vi.fn()
    };
}

describe("KanbanBoard", () => {
    it("renders four columns with counts and cards", () => {
        const { getByTestId, getByText } = render(KanbanBoard, {
            props: baseProps([
                task("t1", "todo", "写周报"),
                task("t2", "doing", "评审")
            ])
        });
        expect(getByTestId("column-todo").textContent).toContain("1");
        expect(getByTestId("column-doing").textContent).toContain("1");
        expect(getByTestId("column-done").textContent).toContain("0");
        expect(getByTestId("column-cancelled").textContent).toContain("0");
        expect(getByText("写周报")).toBeTruthy();
        expect(getByText("评审")).toBeTruthy();
    });

    it("calls onOpenDetail when a card is clicked", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(KanbanBoard, {
            props: {
                ...baseProps([task("t1", "todo", "写周报")]),
                onOpenDetail
            }
        });
        await fireEvent.click(getByTestId("task-t1"));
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
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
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

    it("shows the empty state in every empty column", () => {
        const { getAllByText } = render(KanbanBoard, { props: baseProps([]) });
        expect(getAllByText("暂无任务")).toHaveLength(4);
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
});
