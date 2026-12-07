import { get, writable } from "svelte/store";
import { loadTasks, sortTasks } from "@/model/tasks";
import type { Task } from "@/model/tasks";

export const taskState = writable<{ tasks: Task[]; loading: boolean; error: string }>({
    tasks: [],
    loading: false,
    error: ""
});

let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Loads every managed task in `notebook` into `taskState`.
 *
 * A previous list is kept when loading fails, so a transient kernel/SQL error
 * does not blank the board; the error string is surfaced alongside it.
 */
export async function refreshTasks(notebook: string): Promise<void> {
    if (!notebook) {
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    taskState.update((s) => ({ ...s, loading: true, error: "" }));
    try {
        const tasks = await loadTasks(notebook);
        taskState.set({ tasks, loading: false, error: "" });
    } catch (err) {
        taskState.set({ tasks: get(taskState).tasks, loading: false, error: String(err) });
    }
}

/**
 * Debounces a SQL refresh. Writes are indexed by the kernel with a 1.5-3s lag,
 * so callers use this after optimistic updates instead of re-reading at once.
 */
export function scheduleRefresh(notebook: string, delay = 3500): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        void refreshTasks(notebook);
    }, delay);
}

/** Optimistically upserts a task by id and keeps the list sorted. */
export function applyTask(task: Task): void {
    taskState.update((s) => {
        const rest = s.tasks.filter((t) => t.id !== task.id);
        return { ...s, tasks: sortTasks([...rest, task]) };
    });
}

/** Optimistically removes a task after a successful delete/detach. */
export function removeTask(id: string): void {
    taskState.update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
}
