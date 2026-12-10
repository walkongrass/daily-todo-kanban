import type { Task } from "@/model/tasks";

/**
 * Reminder scheduling rules (v1.3.2).
 *
 * A reminder is a one-shot local timestamp stored on the task
 * (`custom-todo-remind`, `YYYY-MM-DD HH:mm`). The plugin checks once a minute
 * while it runs; a reminder fires when its stamp is at or before the current
 * minute, the task is still open (todo/doing) and it has not fired before.
 */

function pad(value: number): string {
    return String(value).padStart(2, "0");
}

/** Formats a `Date` as the local reminder stamp `YYYY-MM-DD HH:mm`. */
export function formatReminderStamp(now: Date): string {
    return (
        `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
        ` ${pad(now.getHours())}:${pad(now.getMinutes())}`
    );
}

/**
 * Whether the task's due reminder should show the "reminder is due" bell.
 *
 * True when a reminder is set and due at or before `now`, the task is still
 * open, the current stamp has not been acknowledged, and (when a baseline is
 * given) the reminder became due after the bell feature was first enabled.
 * The baseline suppresses backfilling reminders that were already overdue
 * before the upgrade; an empty string means no baseline.
 */
export function reminderUnseen(task: Task, now: Date, since = ""): boolean {
    if (task.remind === undefined || task.remind === "") {
        return false;
    }
    if (task.status !== "todo" && task.status !== "doing") {
        return false;
    }
    if (task.remindAck === task.remind) {
        return false;
    }
    if (task.remind > formatReminderStamp(now)) {
        return false;
    }
    if (since !== "" && task.remind <= since) {
        return false;
    }
    return true;
}

/**
 * Tasks whose reminder should fire at `now`.
 *
 * Pure and side-effect free: the caller persists `remindSent` for the
 * returned tasks so a reminder never fires twice.
 */
export function dueReminders(tasks: Task[], now: Date): Task[] {
    const stamp = formatReminderStamp(now);
    return tasks.filter(
        (task) =>
            task.remind !== undefined &&
            task.remind !== "" &&
            task.remindSent !== true &&
            (task.status === "todo" || task.status === "doing") &&
            task.remind <= stamp
    );
}
