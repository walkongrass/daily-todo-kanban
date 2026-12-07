import type { BlockRow } from "@/api";
import {
    compareDates,
    coversDate,
    isDateStr,
    isOverdueRange,
    weekRange,
    type DateStr
} from "@/model/dates";

export type TaskStatus = "todo" | "doing" | "done" | "cancelled";
export type Priority = "0" | "1" | "2";

export interface Task {
    id: string;
    title: string;
    start: DateStr;
    end: DateStr | "";
    status: TaskStatus;
    priority: Priority;
    created: string;
    docId: string;
    docDate: DateStr;
    logCount: number;
    marker: " " | "x";
}

export interface TaskFilter {
    scope: "all" | "today" | "week" | "overdue";
    priority: Priority | "all";
    search: string;
    today: DateStr;
}

const TASK_ITEM_RE = /^\s*[-+*]\s+\[(.)\]\s*/;
const TASK_STATUSES: readonly TaskStatus[] = ["todo", "doing", "done", "cancelled"];
const PRIORITIES: readonly Priority[] = ["0", "1", "2"];

function isTaskStatus(value: unknown): value is TaskStatus {
    return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

function isPriority(value: unknown): value is Priority {
    return typeof value === "string" && (PRIORITIES as readonly string[]).includes(value);
}

/**
 * Extracts the title and checkbox marker from a task list item's markdown.
 * Only the first line is considered: with child blocks the markdown contains
 * the child text as well, which must not leak into the title. The kernel
 * serializes a checked item as `- [X]` (uppercase), so any non-space marker
 * is reported as checked and normalized to `"x"`.
 */
export function parseTaskTitle(markdown: string): { title: string; marker: " " | "x" } | null {
    const firstLine = markdown.split(/\r?\n/, 1)[0];
    const match = TASK_ITEM_RE.exec(firstLine);
    if (!match) {
        return null;
    }
    return {
        title: firstLine.slice(match[0].length).trim(),
        marker: match[1] === " " ? " " : "x"
    };
}

/** `done` is the only status projected as a checked checkbox. */
export function statusToMarker(status: TaskStatus): " " | "x" {
    return status === "done" ? "x" : " ";
}

/**
 * Normalizes raw block + attribute data into a `Task`, repairing invalid or
 * stale attributes. `start` is always the containing daily note's date; the
 * document checkbox is the authority for `done` vs. the other statuses.
 * Every returned `attrWrites` entry is a repair/projection that should be
 * persisted; `null` clears the attribute.
 */
export function normalizeTask(input: {
    block: BlockRow;
    attrs: Record<string, string>;
    docDate: DateStr;
    logCount?: number;
}): { task: Task; attrWrites: Record<string, string | null> } | null {
    const { block, attrs, docDate, logCount = 0 } = input;
    const parsed = parseTaskTitle(block.markdown);
    if (!parsed) {
        return null;
    }

    const attrWrites: Record<string, string | null> = {};

    // The containing daily note's date is the source of truth for start.
    const start: DateStr = docDate;
    if (attrs["custom-todo-start"] !== start) {
        attrWrites["custom-todo-start"] = start;
    }

    // End is optional; clear it when invalid or before start.
    const rawEnd = attrs["custom-todo-end"] ?? "";
    let end: DateStr | "" = "";
    if (rawEnd !== "") {
        if (isDateStr(rawEnd) && compareDates(rawEnd, start) >= 0) {
            end = rawEnd;
        } else {
            attrWrites["custom-todo-end"] = null;
        }
    }

    // Status is the four-state source of truth, but an invalid/missing value
    // is derived from the marker. Then reconcile checkbox changes back into
    // the status (checked => done, unchecked done => todo).
    const rawStatus = attrs["custom-todo-status"];
    let status: TaskStatus;
    let statusWrite: TaskStatus | null = null;
    if (isTaskStatus(rawStatus)) {
        status = rawStatus;
    } else {
        status = parsed.marker === "x" ? "done" : "todo";
        statusWrite = status;
    }
    if (parsed.marker === "x" && status !== "done") {
        status = "done";
        statusWrite = status;
    } else if (parsed.marker === " " && status === "done") {
        status = "todo";
        statusWrite = status;
    }
    if (statusWrite !== null) {
        attrWrites["custom-todo-status"] = statusWrite;
    }

    // Priority defaults to P2 when missing or invalid.
    const rawPriority = attrs["custom-todo-priority"];
    let priority: Priority;
    if (isPriority(rawPriority)) {
        priority = rawPriority;
    } else {
        priority = "2";
        attrWrites["custom-todo-priority"] = priority;
    }

    return {
        task: {
            id: block.id,
            title: parsed.title,
            start,
            end,
            status,
            priority,
            created: block.created,
            docId: block.root_id,
            docDate,
            logCount,
            marker: parsed.marker
        },
        attrWrites
    };
}

function matchesScope(task: Task, scope: TaskFilter["scope"], today: DateStr): boolean {
    switch (scope) {
        case "today":
            return coversDate(task.start, task.end, today);
        case "week": {
            const { start, end } = weekRange(today);
            const rangeEnd = task.end === "" ? task.start : task.end;
            return compareDates(task.start, end) <= 0 && compareDates(rangeEnd, start) >= 0;
        }
        case "overdue":
            return (
                (task.status === "todo" || task.status === "doing") &&
                isOverdueRange(task.start, task.end, today)
            );
        case "all":
        default:
            return true;
    }
}

/** Client-side filtering; done/cancelled tasks remain visible in their columns. */
export function filterTasks(tasks: Task[], filter: TaskFilter): Task[] {
    const search = filter.search.trim().toLowerCase();
    return tasks.filter((task) => {
        if (filter.priority !== "all" && task.priority !== filter.priority) {
            return false;
        }
        if (search !== "" && !task.title.toLowerCase().includes(search)) {
            return false;
        }
        return matchesScope(task, filter.scope, filter.today);
    });
}

/** Priority ascending (P0 first), then start, then creation time. */
export function sortTasks(tasks: Task[]): Task[] {
    return [...tasks].sort((a, b) => {
        if (a.priority !== b.priority) {
            return a.priority < b.priority ? -1 : 1;
        }
        const byStart = compareDates(a.start, b.start);
        if (byStart !== 0) {
            return byStart;
        }
        if (a.created !== b.created) {
            return a.created < b.created ? -1 : 1;
        }
        return 0;
    });
}

/**
 * Cross-day tasks shown in the strip for `docId`/`docDate`: started before
 * this note but ending on or after it, excluding tasks that live in this
 * note. Only todo/doing tasks are shown unless `includeDone` is set.
 */
export function filterStripTasks(
    tasks: Task[],
    docId: string,
    docDate: DateStr,
    includeDone: boolean
): Task[] {
    return sortTasks(
        tasks.filter(
            (task) =>
                task.docId !== docId &&
                compareDates(task.start, docDate) < 0 &&
                task.end !== "" &&
                compareDates(task.end, docDate) >= 0 &&
                (includeDone || task.status === "todo" || task.status === "doing")
        )
    );
}
