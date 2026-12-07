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
        progress: 0,
        description: "",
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

describe("refresh races", () => {
    it("does not let a slow old-notebook refresh overwrite the new notebook's tasks", async () => {
        const oldTasks = [task("old")];
        const newTasks = [task("new")];
        let resolveOld: (value: Task[]) => void = () => {};
        let resolveNew: (value: Task[]) => void = () => {};
        loadTasksMock
            .mockReturnValueOnce(
                new Promise<Task[]>((resolve) => {
                    resolveOld = resolve;
                })
            )
            .mockReturnValueOnce(
                new Promise<Task[]>((resolve) => {
                    resolveNew = resolve;
                })
            );

        const oldLoad = refreshTasks("old-nb");
        const newLoad = refreshTasks("new-nb");

        resolveNew(newTasks);
        await newLoad;
        expect(get(taskState).tasks).toEqual(newTasks);

        resolveOld(oldTasks);
        await oldLoad;

        expect(get(taskState).tasks).toEqual(newTasks);
    });

    it("only publishes the newest refresh for the same notebook", async () => {
        const firstTasks = [task("first")];
        const secondTasks = [task("second")];
        let resolveFirst: (value: Task[]) => void = () => {};
        let resolveSecond: (value: Task[]) => void = () => {};
        loadTasksMock
            .mockReturnValueOnce(
                new Promise<Task[]>((resolve) => {
                    resolveFirst = resolve;
                })
            )
            .mockReturnValueOnce(
                new Promise<Task[]>((resolve) => {
                    resolveSecond = resolve;
                })
            );

        const firstLoad = refreshTasks("nb");
        const secondLoad = refreshTasks("nb");

        resolveFirst(firstTasks);
        await firstLoad;
        expect(get(taskState).tasks).toEqual([]);

        resolveSecond(secondTasks);
        await secondLoad;
        expect(get(taskState).tasks).toEqual(secondTasks);
    });

    it("applyTask invalidates an in-flight load so it cannot overwrite the optimistic update", async () => {
        let resolveLoad: (value: Task[]) => void = () => {};
        loadTasksMock.mockReturnValue(
            new Promise<Task[]>((resolve) => {
                resolveLoad = resolve;
            })
        );

        const pending = refreshTasks("nb");
        applyTask(task("optimistic", { title: "optimistic" }));
        expect(get(taskState).tasks.map((item) => item.id)).toEqual(["optimistic"]);

        resolveLoad([task("stale")]);
        await pending;

        expect(get(taskState).tasks.map((item) => item.id)).toEqual(["optimistic"]);
    });

    it("removeTask invalidates an in-flight load as well", async () => {
        let resolveLoad: (value: Task[]) => void = () => {};
        loadTasksMock.mockReturnValue(
            new Promise<Task[]>((resolve) => {
                resolveLoad = resolve;
            })
        );
        taskState.set({ tasks: [task("keep")], loading: false, error: "" });

        const pending = refreshTasks("nb");
        removeTask("keep");
        resolveLoad([task("stale")]);
        await pending;

        expect(get(taskState).tasks).toEqual([]);
    });

    it("ignores a stale failure after a newer refresh has succeeded", async () => {
        let rejectOld: (err: Error) => void = () => {};
        loadTasksMock
            .mockReturnValueOnce(
                new Promise<Task[]>((_resolve, reject) => {
                    rejectOld = reject;
                })
            )
            .mockResolvedValueOnce([task("new")]);

        const oldLoad = refreshTasks("old-nb");
        await refreshTasks("new-nb");

        rejectOld(new Error("late failure"));
        await oldLoad;

        expect(get(taskState)).toEqual({ tasks: [task("new")], loading: false, error: "" });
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

    it("skips a scheduled refresh whose generation was invalidated by a notebook change", async () => {
        scheduleRefresh("old-nb", 100);
        await refreshTasks("new-nb");
        expect(loadTasksMock).toHaveBeenCalledTimes(1);
        expect(loadTasksMock).toHaveBeenCalledWith("new-nb");

        await vi.advanceTimersByTimeAsync(100);

        expect(loadTasksMock).toHaveBeenCalledTimes(1);
    });

    it("clears the board and cancels a pending timer when scheduled with an empty notebook", async () => {
        taskState.set({ tasks: [task("old")], loading: false, error: "" });
        scheduleRefresh("nb", 100);
        scheduleRefresh("", 100);

        expect(get(taskState)).toEqual({ tasks: [], loading: false, error: "NO_NOTEBOOK" });

        await vi.advanceTimersByTimeAsync(100);

        expect(loadTasksMock).not.toHaveBeenCalled();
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
