import { get, writable } from "svelte/store";
import { loadTasks, sortTasks } from "@/model/tasks";
import type { Task } from "@/model/tasks";

export const taskState = writable<{ tasks: Task[]; loading: boolean; error: string }>({
    tasks: [],
    loading: false,
    error: ""
});

let timer: ReturnType<typeof setTimeout> | null = null;
// Load-request identity: only the newest load may publish. An optimistic task
// write or another immediate refresh bumps it, invalidating any in-flight load.
// It is deliberately NOT what a scheduled reconciliation checks: an immediate
// refresh for the same notebook must not cancel the post-write timer.
let generation = 0;
// Notebook activation epoch: bumped only when the active notebook changes (or
// is cleared). A scheduled refresh captures it and skips itself when it no
// longer matches, because its data belongs to the previous notebook.
let notebookEpoch = 0;
let activeNotebook = "";

/**
 * Makes `notebook` the active one. Returns true when it actually changed.
 *
 * A notebook switch or clear invalidates in-flight loads, cancels the pending
 * reconciliation (its captured epoch and notebook are now stale) and makes
 * the caller responsible for clearing the previous notebook's tasks.
 */
function activateNotebook(notebook: string): boolean {
    if (notebook === activeNotebook) {
        return false;
    }
    activeNotebook = notebook;
    notebookEpoch++;
    generation++;
    if (timer !== null) {
        clearTimeout(timer);
        timer = null;
    }
    return true;
}

/**
 * Loads every managed task in `notebook` into `taskState`.
 *
 * Switching to a different notebook clears the previous notebook's tasks
 * before loading, and leaves the board empty if that load fails: showing the
 * old notebook's actionable cards under the new one would let the user act on
 * the wrong data. For the same notebook a previous list is kept when loading
 * fails, so a transient kernel/SQL error does not blank the board; the error
 * string is surfaced alongside it. A load that is no longer the newest request
 * (or whose notebook is no longer active) is discarded so a slow response
 * cannot overwrite newer state.
 */
export async function refreshTasks(notebook: string): Promise<void> {
    const notebookChanged = activateNotebook(notebook);
    const gen = ++generation;
    if (!notebook) {
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    if (notebookChanged) {
        taskState.set({ tasks: [], loading: true, error: "" });
    } else {
        // v1.7.2 (#67): a same-notebook reconcile runs SILENT — flashing the
        // loading banner over the existing cards on every background refresh
        // (file write / window focus) was the reported flicker. Keep the current
        // cards on screen until the fresh list arrives; only a board with
        // nothing to show yet (first open) shows the loading state.
        if (get(taskState).tasks.length === 0) {
            taskState.update((s) => ({ ...s, loading: true, error: "" }));
        }
    }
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
        taskState.set({
            tasks: notebookChanged ? [] : get(taskState).tasks,
            loading: false,
            error: String(err)
        });
    }
}

/**
 * Debounces a SQL refresh. Writes are indexed by the kernel with a 1.5-3s lag,
 * so callers use this after optimistic updates instead of re-reading at once.
 *
 * The timer is tied to the notebook epoch, not to `generation`: an immediate
 * refresh (manual Refresh, tab mount, adoption) for the same notebook keeps
 * the pending reconciliation alive, because only a notebook switch/clear
 * means the delayed read would belong to the wrong notebook.
 */
export function scheduleRefresh(notebook: string, delay = 3500): void {
    if (timer !== null) {
        clearTimeout(timer);
        timer = null;
    }
    activateNotebook(notebook);
    if (!notebook) {
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    const epoch = notebookEpoch;
    timer = setTimeout(() => {
        timer = null;
        if (epoch !== notebookEpoch || notebook !== activeNotebook) {
            return;
        }
        void refreshTasks(notebook);
    }, delay);
}

/**
 * Optimistically upserts a task by id and keeps the list sorted.
 *
 * When `notebook` is passed, the write is ignored unless it matches the active
 * notebook: an operation that started before a notebook switch must not
 * repopulate the board with the old notebook's task.
 */
export function applyTask(task: Task, notebook?: string): void {
    if (notebook !== undefined && notebook !== activeNotebook) {
        return;
    }
    generation++; // invalidate any in-flight load so it cannot override this
    taskState.update((s) => {
        const rest = s.tasks.filter((t) => t.id !== task.id);
        return { ...s, tasks: sortTasks([...rest, task]) };
    });
}

/**
 * Optimistically removes a task after a successful delete/detach.
 *
 * A `notebook` guard behaves like the one on `applyTask`: a completion that
 * arrives after the board switched notebooks must not remove an identically
 * named entry from the new notebook.
 */
export function removeTask(id: string, notebook?: string): void {
    if (notebook !== undefined && notebook !== activeNotebook) {
        return;
    }
    generation++;
    taskState.update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
}
