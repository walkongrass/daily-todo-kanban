import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@/model/tasks";

// Only kernel I/O is mocked: sortTasks stays real because applyTask relies on
// it to keep the optimistic list ordered.
vi.mock("@/model/tasks", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/tasks")>();
    return { ...actual, loadTasks: vi.fn() };
});

import { loadTasks } from "@/model/tasks";
import {
    applyTask,
    refreshTasks,
    removeTask,
    scheduleRefresh,
    taskState
} from "@/stores/taskStore";

const loadTasksMock = vi.mocked(loadTasks);

function task(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `task-${id}`,
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-07 10:00",
        docId: `doc-${id}`,
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        ...overrides
    };
}

beforeEach(() => {
    loadTasksMock.mockReset();
    taskState.set({ tasks: [], loading: false, error: "" });
});

afterEach(() => {
    if (vi.isFakeTimers()) {
        vi.clearAllTimers();
        vi.useRealTimers();
    }
});

describe("refreshTasks", () => {
    it("publishes loaded tasks and returns loading to false", async () => {
        const loaded = [task("t1"), task("t2", { priority: "1" })];
        let resolveLoad: (value: Task[]) => void = () => {};
        loadTasksMock.mockReturnValue(
            new Promise<Task[]>((resolve) => {
                resolveLoad = resolve;
            })
        );

        const pending = refreshTasks("nb");

        expect(get(taskState)).toEqual({ tasks: [], loading: true, error: "" });
        expect(loadTasksMock).toHaveBeenCalledWith("nb");

        resolveLoad(loaded);
        await pending;

        expect(get(taskState)).toEqual({ tasks: loaded, loading: false, error: "" });
    });

    it("clears a previous error on success", async () => {
        taskState.set({ tasks: [], loading: false, error: "old error" });
        loadTasksMock.mockResolvedValue([task("t1")]);

        await refreshTasks("nb");

        expect(get(taskState)).toEqual({ tasks: [task("t1")], loading: false, error: "" });
    });

    it("keeps old tasks and reports the error when loading fails", async () => {
        const oldTasks = [task("old")];
        taskState.set({ tasks: oldTasks, loading: false, error: "" });
        loadTasksMock.mockRejectedValue(new Error("boom"));

        await refreshTasks("nb");

        const state = get(taskState);
        expect(state.tasks).toEqual(oldTasks);
        expect(state.loading).toBe(false);
        expect(state.error).not.toBe("");
        expect(state.error).toContain("boom");
    });

    it("clears tasks with NO_NOTEBOOK when the notebook is empty", async () => {
        taskState.set({ tasks: [task("old")], loading: true, error: "previous" });

        await refreshTasks("");

        expect(get(taskState)).toEqual({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        expect(loadTasksMock).not.toHaveBeenCalled();
    });
});

describe("scheduleRefresh", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        loadTasksMock.mockResolvedValue([]);
    });

    it("debounces repeated calls and fires once after the default 3500ms", async () => {
        scheduleRefresh("nb");
        scheduleRefresh("nb");

        await vi.advanceTimersByTimeAsync(3499);
        expect(loadTasksMock).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(loadTasksMock).toHaveBeenCalledTimes(1);
        expect(loadTasksMock).toHaveBeenCalledWith("nb");
    });

    it("restarts the pending timer instead of queueing another refresh", async () => {
        scheduleRefresh("nb", 1000);
        await vi.advanceTimersByTimeAsync(900);

        scheduleRefresh("nb", 1000);
        await vi.advanceTimersByTimeAsync(900);
        expect(loadTasksMock).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(100);
        expect(loadTasksMock).toHaveBeenCalledTimes(1);
    });

    it("honors a custom delay", async () => {
        scheduleRefresh("nb", 10);

        await vi.advanceTimersByTimeAsync(10);

        expect(loadTasksMock).toHaveBeenCalledTimes(1);
    });
});

describe("applyTask", () => {
    it("replaces an existing task with the same id", () => {
        taskState.set({ tasks: [task("t1"), task("t2")], loading: false, error: "" });

        applyTask({ ...task("t1"), title: "updated" });

        const tasks = get(taskState).tasks;
        expect(tasks).toHaveLength(2);
        expect(tasks.find((item) => item.id === "t1")?.title).toBe("updated");
    });

    it("appends new tasks and keeps the list sorted", () => {
        taskState.set({
            tasks: [task("mid", { priority: "1", start: "2026-12-02" })],
            loading: false,
            error: ""
        });

        applyTask(task("high", { priority: "0", start: "2026-12-09" }));
        applyTask(task("low", { priority: "2", start: "2026-12-01" }));

        expect(get(taskState).tasks.map((item) => item.id)).toEqual(["high", "mid", "low"]);
    });

    it("re-sorts when an existing task's priority changes", () => {
        taskState.set({
            tasks: [
                task("p0", { priority: "0", start: "2026-12-05" }),
                task("low", { priority: "2", start: "2026-12-01" })
            ],
            loading: false,
            error: ""
        });

        applyTask({ ...task("low"), priority: "0", start: "2026-12-01" });

        expect(get(taskState).tasks.map((item) => item.id)).toEqual(["low", "p0"]);
    });
});

describe("removeTask", () => {
    it("removes only the task with the given id", () => {
        taskState.set({ tasks: [task("a"), task("b")], loading: false, error: "" });

        removeTask("a");

        expect(get(taskState).tasks.map((item) => item.id)).toEqual(["b"]);
    });
});
