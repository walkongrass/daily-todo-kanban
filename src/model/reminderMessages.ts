import { get } from "svelte/store";
import { tf } from "@/i18n";
import { todayStr } from "@/model/dates";
import { maskTitle } from "@/model/privacy";
import { settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";

/**
 * Notification body for a due reminder (localized).
 *
 * Spec 1.6.0 §6.1 (#7): with the private-task master switch on, a private task's reminder
 * always uses the masked title (system notification and in-app message alike) — independent of
 * the unlock session, so a notification shown while locked or with the panel closed never
 * carries the full title.
 */
export function reminderMessage(
    task: Task,
    privacyEnabled: boolean = get(settingsStore).privacyEnabled
): string {
    const today = todayStr();
    const title =
        privacyEnabled && task.private === true ? maskTitle(task.title) : task.title;
    if (task.end === "") {
        // Any-time reminder: no due date to phrase the message around.
        return tf("reminderAtTime", { title });
    }
    if (task.end < today) {
        return tf("reminderOverdue", { title });
    }
    if (task.end === today) {
        const time = task.remind ? task.remind.slice(11, 16) : "";
        return tf("reminderToday", { title, time });
    }
    return tf("reminderUpcoming", { title, end: task.end });
}
