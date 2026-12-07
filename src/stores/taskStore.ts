import { get, writable } from "svelte/store";
import { loadTasks, sortTasks } from "@/model/tasks";
import type { Task } from "@/model/tasks";

export const taskState = writable<{ tasks: Task[]; loading: boolean; error: string }>({
    tasks: [],
    loading: false,
    error: ""
});

let timer: ReturnType<typeof setTimeout> | null = null;
// Only the newest load may publish. Optimistic task writes and notebook
// changes bump the generation, invalidating any in-flight load/timer.
let generation = 0;
let activeNotebook = "";

/**
 * Loads every managed task in `notebook` into `taskState`.
 *
 * A previous list is kept when loading fails, so a transient kernel/SQL error
 * does not blank the board; the error string is surfaced alongside it. A load
 * that is no longer the newest request (or whose notebook is no longer
 * active) is discarded so a slow response cannot overwrite newer state.
 */
export async function refreshTasks(notebook: string): Promise<void> {
    const gen = ++generation;
    activeNotebook = notebook;
    if (!notebook) {
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    taskState.update((s) => ({ ...s, loading: true, error: "" }));
    try {
        const tasks = await loadTasks(notebook);
        if (gen !== generation || notebook !== activeNotebook) {
            return; // superseded by a newer refresh, write or notebook change
        }
        taskState.set({ tasks, loading: false, error: "" });
    } catch (err) {
        if (gen !== generation || notebook !== activeNotebook) {
            return;
        }
        taskState.set({ tasks: get(taskState).tasks, loading: false, error: String(err) });
    }
}

/**
 * Debounces a SQL refresh. Writes are indexed by the kernel with a 1.5-3s lag,
 * so callers use this after optimistic updates instead of re-reading at once.
 * The scheduled callback is skipped if the generation moved on (a task write,
 * another refresh or a notebook change happened in the meantime).
 */
export function scheduleRefresh(notebook: string, delay = 3500): void {
    if (timer) clearTimeout(timer);
    if (!notebook) {
        generation++;
        activeNotebook = "";
        timer = null;
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    const gen = generation;
    timer = setTimeout(() => {
        timer = null;
        if (gen !== generation) {
            return;
        }
        void refreshTasks(notebook);
    }, delay);
}

/** Optimistically upserts a task by id and keeps the list sorted. */
export function applyTask(task: Task): void {
    generation++; // invalidate any in-flight load so it cannot override this
    taskState.update((s) => {
        const rest = s.tasks.filter((t) => t.id !== task.id);
        return { ...s, tasks: sortTasks([...rest, task]) };
    });
}

/** Optimistically removes a task after a successful delete/detach. */
export function removeTask(id: string): void {
    generation++;
    taskState.update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
}
