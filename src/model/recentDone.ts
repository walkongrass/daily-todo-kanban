import {
    formatMonthDayLabel,
    formatYearMonthDayLabel,
    t,
    tf
} from "@/i18n";
import { addDays, isDateStr, type DateStr } from "@/model/dates";
import type { Task } from "@/model/tasks";

/** Number of local calendar days (inclusive of today) in the recent-done area. */
export const RECENT_DONE_DAYS = 7;

/**
 * The date a done task counts as completed: the explicit `custom-todo-done-at`
 * local date when present, otherwise the legacy `end` date. `""` when neither
 * is usable; such a task stays in its month group.
 */
export function completionDate(task: Task): DateStr | "" {
    const doneAt = task.doneAt ?? "";
    if (doneAt !== "") {
        const date = doneAt.slice(0, 10);
        if (isDateStr(date)) {
            return date;
        }
    }
    return task.end !== "" && isDateStr(task.end) ? task.end : "";
}

/** Sort key: explicit done-at, else legacy `end` at 00:00. */
function completionKey(task: Task): string {
    if (task.doneAt !== undefined && task.doneAt !== "") {
        return task.doneAt;
    }
    return task.end !== "" ? `${task.end} 00:00` : "";
}

/** Recent = completion date within `[today - 6, today]` (local dates). */
export function isRecentDone(task: Task, today: DateStr): boolean {
    const date = completionDate(task);
    if (date === "") {
        return false;
    }
    return date >= addDays(today, -(RECENT_DONE_DAYS - 1)) && date <= today;
}

/**
 * Orders recent completions newest first: completion time descending, then
 * creation time descending, then the original order.
 */
export function sortRecentDone(tasks: Task[]): Task[] {
    return [...tasks].sort((a, b) => {
        const keyA = completionKey(a);
        const keyB = completionKey(b);
        if (keyA !== keyB) {
            return keyA > keyB ? -1 : 1;
        }
        if (a.created !== b.created) {
            return a.created > b.created ? -1 : 1;
        }
        return 0;
    });
}

/** The recent-done tasks (sorted) for a done column. */
export function groupRecentDone(tasks: Task[], today: DateStr): Task[] {
    return sortRecentDone(tasks.filter((task) => isRecentDone(task, today)));
}

export interface RecentDoneSplit {
    /** Recently completed tasks, newest completion first. */
    recent: Task[];
    /** Every other done task, in the input order (for month grouping). */
    rest: Task[];
}

/**
 * Splits done tasks into the recent-done area and the remaining tasks in a
 * single pass, so the two areas never overlap.
 */
export function partitionRecentDone(tasks: Task[], today: DateStr): RecentDoneSplit {
    const recent: Task[] = [];
    const rest: Task[] = [];
    for (const task of tasks) {
        if (isRecentDone(task, today)) {
            recent.push(task);
        } else {
            rest.push(task);
        }
    }
    return { recent: sortRecentDone(recent), rest };
}

/**
 * Human completion label for a done card (localized). Legacy tasks without a
 * `done-at` stamp have no time: `今天完成` / `昨天完成` / `12月13日 完成`.
 * Returns `""` when the task has no completion date.
 */
export function completionLabel(task: Task, today: DateStr): string {
    const date = completionDate(task);
    if (date === "") {
        return "";
    }
    const doneAt = task.doneAt ?? "";
    const time = doneAt.length >= 16 ? doneAt.slice(11, 16) : "";
    if (date === today) {
        return time !== ""
            ? tf("recentDoneToday", { time })
            : t("recentDoneTodayNoTime", "今天完成");
    }
    if (date === addDays(today, -1)) {
        return time !== ""
            ? tf("recentDoneYesterday", { time })
            : t("recentDoneYesterdayNoTime", "昨天完成");
    }
    const formatted =
        date.slice(0, 4) === today.slice(0, 4)
            ? formatMonthDayLabel(date)
            : formatYearMonthDayLabel(date);
    return tf("recentDoneDate", { date: formatted });
}
