import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { todayStr } from "@/model/dates";
import type { LogEntry } from "@/model/logs";
import type { Task } from "@/model/tasks";
import { openTab, showMessage } from "siyuan";
import type { App } from "siyuan";

// The kernel-facing modules are mocked; the container wiring (store updates,
// id handoff and log reloading) is what this test verifies.
vi.mock("siyuan", () => ({
    showMessage: vi.fn(),
    confirm: vi.fn(),
    openTab: vi.fn()
}));

vi.mock("@/model/tasks", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/tasks")>();
    return { ...actual, loadTasks: vi.fn() };
});

vi.mock("@/stores/taskStore", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/stores/taskStore")>();
    return { ...actual, scheduleRefresh: vi.fn() };
});

vi.mock("@/model/logs", () => ({
    loadLogs: vi.fn(),
    addLog: vi.fn()
}));

vi.mock("@/model/taskActions", () => ({
    createTask: vi.fn(),
    deleteTask: vi.fn(),
    detachTask: vi.fn(),
    saveTaskDescription: vi.fn(),
    setTaskDates: vi.fn(),
    setTaskPriority: vi.fn(),
    setTaskProgress: vi.fn(),
    setTaskStatus: vi.fn(),
    updateTaskTitle: vi.fn()
}));

import { setMessages } from "@/i18n";
import { loadLogs } from "@/model/logs";
import { settingsStore, DEFAULT_SETTINGS } from "@/model/settings";
import { createTask, saveTaskDescription, setTaskProgress, setTaskStatus } from "@/model/taskActions";
import { loadTasks } from "@/model/tasks";
import { scheduleRefresh, taskState } from "@/stores/taskStore";
import KanbanTab from "@/ui/KanbanTab.svelte";

setMessages({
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
    refresh: "刷新",
    newTask: "新建任务",
    loading: "加载中…",
    loadFailed: "加载失败",
    retry: "重试",
    notebookNotConfigured: "请先选择并配置日记笔记本",
    openSettings: "打开设置",
    create: "创建",
    cancel: "取消",
    title: "标题",
    description: "描述",
    descriptionPlaceholder: "添加描述…",
    saveDescription: "保存描述",
    startDate: "开始日期",
    endDate: "结束日期（可选）",
    priority: "优先级",
    progress: "进度",
    taskDetail: "任务详情",
    status: "状态",
    close: "关闭",
    logs: "进展",
    noLogs: "暂无进展",
    addLog: "添加进展",
    logPlaceholder: "写点什么…",
    logDisabled: "任务已完成或已取消，不能添加进展",
    openSource: "打开源日记",
    detach: "解除任务管理",
    delete: "删除任务",
    updateDescriptionFailed: "更新任务描述失败"
});

const APP = {} as unknown as App;

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-07 10:00",
        docId: "doc-1",
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function log(id: string, content: string): LogEntry {
    return { id, content, created: "2026-12-07 10:00" };
}

function renderTab() {
    return render(KanbanTab, {
        props: { app: APP, onOpenSettings: vi.fn() }
    });
}

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
    vi.resetAllMocks();
    settingsStore.set({ ...DEFAULT_SETTINGS, dailyNoteNotebook: "nb" });
    taskState.set({ tasks: [], loading: false, error: "" });
    vi.mocked(loadTasks).mockResolvedValue([]);
    vi.mocked(loadLogs).mockResolvedValue([]);
});

describe("KanbanTab", () => {
    it("opens the source note when a card is double-clicked", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(openTab).mockResolvedValue({} as never);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.dblClick(getByTestId("task-t1"));

        await waitFor(() =>
            expect(openTab).toHaveBeenCalledWith({
                app: APP,
                doc: { id: "t1", action: ["cb-get-focus"] }
            })
        );
        // A double-click opens the source note, not the detail drawer.
        expect(queryByTestId("detail-description-input")).toBeNull();
    });

    it("closes the detail drawer when blank board space is clicked", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() =>
            expect(getByTestId("detail-description-input")).toBeTruthy()
        );

        await fireEvent.click(getByTestId("column-todo"));
        await waitFor(() => expect(queryByTestId("detail-description-input")).toBeNull());
    });

    it("creates a task with a description, applies it and schedules reconciliation", async () => {
        const created = task({ id: "created", description: "第一行\n第二行" });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId } = renderTab();

        // Let the mount refresh settle so it cannot overwrite the optimistic
        // apply that follows the create.
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        await fireEvent.input(getByTestId("title-input"), {
            target: { value: "写周报" }
        });
        await fireEvent.input(getByTestId("description-input"), {
            target: { value: "第一行\n第二行" }
        });
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() =>
            expect(createTask).toHaveBeenCalledWith("nb", {
                title: "写周报",
                start: todayStr(),
                end: "",
                priority: "2",
                description: "第一行\n第二行"
            })
        );
        expect(get(taskState).tasks.map((item) => item.id)).toContain("created");
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });

    it("saves the description and progress from the detail drawer", async () => {
        const base = task();
        const described = { ...base, description: "新的描述" };
        const progressed = { ...described, progress: 60 };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(saveTaskDescription).mockResolvedValue(described);
        vi.mocked(setTaskProgress).mockResolvedValue(progressed);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "新的描述" }
        });
        await fireEvent.click(getByTestId("save-description-button"));

        await waitFor(() =>
            expect(saveTaskDescription).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "新的描述"
            )
        );
        expect(get(taskState).tasks[0].description).toBe("新的描述");

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "60" }
        });

        await waitFor(() =>
            expect(setTaskProgress).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1", description: "新的描述" }),
                60
            )
        );
        expect(get(taskState).tasks[0].progress).toBe(60);
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });

    it("reports a failed description save and keeps the draft for a retry", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(saveTaskDescription).mockRejectedValue(new Error("invalid markdown"));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.blur(input);

        // The container returns false and surfaces the failure; nothing is
        // applied optimistically.
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                expect.stringContaining("更新任务描述失败"),
                5000,
                "error"
            )
        );
        expect(get(taskState).tasks[0].description).toBe("");
        expect(input.value).toBe("新的描述");

        // Because the callback reported failure, the saved value did not
        // advance: blurring again retries the same draft.
        await flushPromises();
        await fireEvent.blur(input);
        await waitFor(() => expect(saveTaskDescription).toHaveBeenCalledTimes(2));
        expect(saveTaskDescription).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: "t1" }),
            "新的描述"
        );
        expect(input.value).toBe("新的描述");
    });

    it("handles a status change that rebuilds the task under a new id", async () => {
        const base = task({ logCount: 1 });
        const rebuilt = {
            ...base,
            id: "t2",
            status: "done" as const,
            progress: 100,
            marker: "x" as const
        };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(loadLogs)
            .mockResolvedValueOnce([log("l1", "旧进展")])
            .mockResolvedValueOnce([log("l1", "旧进展"), log("l2", "新进展")]);
        vi.mocked(setTaskStatus).mockResolvedValue(rebuilt);

        const { getByTestId, getByText, queryByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByText("旧进展")).toBeTruthy());
        expect(loadLogs).toHaveBeenCalledWith("t1");

        await fireEvent.change(getByTestId("detail-status"), {
            target: { value: "done" }
        });

        await waitFor(() =>
            expect(setTaskStatus).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "done",
                "nb"
            )
        );
        // R35: the old in-flight log request must not leave the remounted
        // drawer stuck; the new id's timeline is loaded instead.
        await waitFor(() => expect(loadLogs).toHaveBeenCalledWith("t2"));
        await waitFor(() => expect(getByText("新进展")).toBeTruthy());
        expect(queryByText("加载中…")).toBeNull();

        const ids = get(taskState).tasks.map((item) => item.id);
        expect(ids).not.toContain("t1");
        expect(ids).toContain("t2");
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });
});
