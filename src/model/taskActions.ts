import {
    appendBlock,
    deleteBlock,
    getBlockAttrs,
    getChildBlocks,
    setBlockAttrs,
    setTaskMarker,
    sql,
    SQL_ROW_LIMIT,
    updateBlockMarkdown
} from "@/api";
import { compareDates, nowStamp, todayStr, type DateStr } from "@/model/dates";
import { ensureDailyNote, moveTaskBlock } from "@/model/dailyNote";
import { TaskValidationError } from "@/model/errors";
import {
    parseTaskTitle,
    statusToMarker,
    type Priority,
    type Task,
    type TaskStatus
} from "@/model/tasks";

export interface CreateTaskInput {
    title: string;
    start: DateStr;
    end: DateStr | "";
    priority: Priority;
}

export interface AdoptTaskInput {
    blockId: string;
    docDate: DateStr;
    marker: " " | "x";
    priority: Priority;
    now?: Date;
}

interface UnmanagedItemRow {
    id: string;
    markdown: string;
}

/**
 * Normalizes a user-entered title into a single line.
 *
 * Surrounding whitespace is removed and line breaks are folded into spaces, so
 * a pasted multi-line title can never break the list-item markdown. A title
 * that is blank after normalization is a validation error.
 */
function sanitizeTitle(title: string): string {
    const singleLine = title.replace(/\r?\n/g, " ").trim();
    if (singleLine === "") {
        throw new TaskValidationError("Task title cannot be empty");
    }
    return singleLine;
}

function throwIfEndBeforeStart(start: DateStr, end: DateStr | ""): void {
    if (end !== "" && compareDates(end, start) < 0) {
        throw new TaskValidationError("Task end date cannot be before its start date");
    }
}

/**
 * Creates a managed task in the daily note for `input.start`.
 *
 * The new list item is resolved with `getChildBlocks` immediately after the
 * append: the SQL index lags behind writes by seconds, so the returned `Task`
 * is constructed from the kernel's append/child responses instead of a
 * re-read.
 */
export async function createTask(
    notebook: string,
    input: CreateTaskInput,
    now?: Date
): Promise<Task> {
    const title = sanitizeTitle(input.title);
    const docId = await ensureDailyNote(notebook, input.start, todayStr(now));
    const listId = await appendBlock(docId, `- [ ] ${title}`);

    const children = await getChildBlocks(listId);
    const item = children.find((child) => child.type === "i");
    if (!item) {
        throw new Error("task list item not found");
    }

    await setBlockAttrs(item.id, {
        "custom-todo": "1",
        "custom-todo-start": input.start,
        "custom-todo-end": input.end || null,
        "custom-todo-status": "todo",
        "custom-todo-priority": input.priority,
        "custom-todo-created": nowStamp(now)
    });

    return {
        id: item.id,
        title,
        start: input.start,
        end: input.end,
        status: "todo",
        priority: input.priority,
        created: item.created ?? "",
        docId,
        docDate: input.start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: ""
    };
}

/**
 * Renames a task by rewriting only its inner content paragraph.
 *
 * `updateBlock` on the list item itself would delete the progress child
 * blocks and wipe the `custom-todo-*` attributes (Task 1 kernel finding), so
 * the first paragraph child is the only block that may be touched.
 */
export async function updateTaskTitle(task: Task, title: string): Promise<Task> {
    const singleLine = sanitizeTitle(title);
    const children = await getChildBlocks(task.id);
    const paragraph = children.find((child) => child.type === "p");
    if (!paragraph) {
        throw new TaskValidationError("task content paragraph not found");
    }
    await updateBlockMarkdown(paragraph.id, singleLine);
    return { ...task, title: singleLine };
}

/**
 * Rounds a manual progress value to an integer clamped to 0-100 and writes it.
 * A done task always reports 100: completion is binary, so a lower manual
 * value must never make a completed task look unfinished.
 */
export async function setTaskProgress(task: Task, progress: number): Promise<Task> {
    const value =
        task.status === "done" ? 100 : Math.min(100, Math.max(0, Math.round(progress)));
    await setBlockAttrs(task.id, { "custom-todo-progress": String(value) });
    return { ...task, progress: value };
}

/**
 * Writes the four-state status and applies the "actual occurrence" date rules:
 * completing ends the task today, and starting or completing a task planned
 * for the future first moves it to today's daily note. `setTaskDates` may
 * rebuild the block under a new id, so status/progress/marker are written
 * against the resulting task. An already-correct marker is not rewritten.
 */
export async function setTaskStatus(
    task: Task,
    status: TaskStatus,
    notebook: string,
    now?: Date
): Promise<Task> {
    const today = todayStr(now);
    const movesToToday =
        (status === "doing" || status === "done") && compareDates(task.start, today) > 0;
    const start: DateStr = movesToToday ? today : task.start;
    let end: DateStr | "" = task.end;
    if (status === "done") {
        end = today;
    } else if (
        status === "doing" &&
        movesToToday &&
        end !== "" &&
        compareDates(end, today) < 0
    ) {
        end = today;
    }

    let updated = task;
    if (movesToToday) {
        updated = await setTaskDates(task, start, end, notebook, now);
    } else if (end !== task.end) {
        await setBlockAttrs(task.id, { "custom-todo-end": end || null });
        updated = { ...task, end };
    }

    const attrs: Record<string, string> = { "custom-todo-status": status };
    if (status === "done") {
        attrs["custom-todo-progress"] = "100";
    } else if (status === "todo") {
        attrs["custom-todo-progress"] = "0";
    }
    await setBlockAttrs(updated.id, attrs);

    const progress = status === "done" ? 100 : status === "todo" ? 0 : task.progress;
    const marker = statusToMarker(status);
    if (updated.marker !== marker) {
        await setTaskMarker(updated.id, marker);
    }
    return { ...updated, status, progress, marker };
}

/**
 * Changes the task's date range.
 *
 * When only the end date changes, a single attribute write is enough. When
 * the start date changes, the block must physically move to the daily note of
 * the new start (the containing note is the source of truth for `start`);
 * `moveTaskBlock` may rebuild the task under a new block id, so the final
 * attribute write targets `result.taskId`.
 */
export async function setTaskDates(
    task: Task,
    start: DateStr,
    end: DateStr | "",
    notebook: string,
    now?: Date
): Promise<Task> {
    throwIfEndBeforeStart(start, end);

    if (start === task.start) {
        await setBlockAttrs(task.id, { "custom-todo-end": end || null });
        return { ...task, end };
    }

    const targetDocId = await ensureDailyNote(notebook, start, todayStr(now));
    const result = await moveTaskBlock(task, targetDocId, start);
    await setBlockAttrs(result.taskId, {
        "custom-todo-start": start,
        "custom-todo-end": end || null
    });
    return {
        ...task,
        id: result.taskId,
        start,
        end,
        docId: targetDocId,
        docDate: start
    };
}

/** Writes the priority attribute and returns the updated task. */
export async function setTaskPriority(task: Task, priority: Priority): Promise<Task> {
    await setBlockAttrs(task.id, { "custom-todo-priority": priority });
    return { ...task, priority };
}

/** Deletes the task list item (the kernel cascades its child blocks). */
export async function deleteTask(taskId: string): Promise<void> {
    await deleteBlock(taskId);
}

/** Stops managing the block while keeping it in the document. */
export async function detachTask(taskId: string): Promise<void> {
    await setBlockAttrs(taskId, { "custom-todo": "0" });
}

/**
 * Marks an existing task list item as managed by the plugin.
 *
 * Already-managed blocks are a no-op: auto-adoption can see a just-adopted
 * block again while the SQL index lags, and adoption must never reset a
 * status/priority the user has changed in the meantime. Returns whether the
 * block was actually adopted.
 */
export async function adoptTask(input: AdoptTaskInput): Promise<boolean> {
    const attrs = await getBlockAttrs(input.blockId);
    if (attrs["custom-todo"] === "1") {
        return false;
    }
    await setBlockAttrs(input.blockId, {
        "custom-todo": "1",
        "custom-todo-start": input.docDate,
        "custom-todo-status": input.marker === "x" ? "done" : "todo",
        "custom-todo-priority": input.priority,
        "custom-todo-created": nowStamp(input.now)
    });
    return true;
}

/**
 * Auto-adopts every unmanaged task list item in a daily note and returns the
 * adopted count.
 *
 * The SQL excludes any block that already has a `custom-todo` attribute, so
 * both managed tasks (`"1"`) and explicitly detached ones (`"0"`) are left
 * alone. Plain list items (no checkbox marker) are filtered in memory.
 */
export async function adoptUnmanagedInDoc(
    docId: string,
    docDate: DateStr,
    priority: Priority
): Promise<number> {
    const rows = await sql<UnmanagedItemRow>(
        `SELECT b.id, b.markdown FROM blocks b ` +
            `WHERE b.root_id = '${docId}' AND b.type = 'i' ` +
            `AND b.id NOT IN (SELECT block_id FROM attributes WHERE name = 'custom-todo') ` +
            `LIMIT ${SQL_ROW_LIMIT};`
    );

    let adopted = 0;
    for (const row of rows) {
        const parsed = parseTaskTitle(row.markdown);
        if (parsed === null) {
            continue;
        }
        // An immediate attribute read can already show the task as managed
        // while the lagged SQL index still lists it; that adoption is skipped.
        const didAdopt = await adoptTask({
            blockId: row.id,
            docDate,
            marker: parsed.marker,
            priority
        });
        if (didAdopt) {
            adopted++;
        }
    }
    return adopted;
}
