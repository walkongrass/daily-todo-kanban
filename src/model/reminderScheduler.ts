import { dueReminders } from "@/model/reminders";
import type { Task } from "@/model/tasks";

export interface FireDueOptions {
    tasks: Task[];
    now: Date;
    /** Persists `custom-todo-remind-sent=1`; must succeed before notifying. */
    markSent(taskId: string): Promise<void> | void;
    /** Delivers the notification (system first, in-app fallback). */
    notify(task: Task): Promise<void> | void;
    onError?(task: Task, error: unknown): void;
}

/**
 * Fires every reminder that is due at `now`, at most once each.
 *
 * A task is marked sent before its notification is delivered so an error in
 * the notifier can never double-fire on the next minute; per-task errors are
 * reported and do not stop the remaining reminders.
 */
export async function fireDueReminders(options: FireDueOptions): Promise<string[]> {
    const fired: string[] = [];
    for (const task of dueReminders(options.tasks, options.now)) {
        try {
            await options.markSent(task.id);
            await options.notify(task);
            fired.push(task.id);
        } catch (error) {
            options.onError?.(task, error);
        }
    }
    return fired;
}
