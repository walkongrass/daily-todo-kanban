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
    escapeBlockMarkdown,
    unescapeBlockMarkdown,
    unescapeBlockMarkdownLine
} from "@/model/markdown";
import { readDescriptionFromBlocks } from "@/model/markdownText";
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
    description?: string;
    /** Optional one-shot reminder stamp `YYYY-MM-DD HH:mm`. */
    remind?: string;
    /**
     * Mark the new task private (`custom-todo-private=1`) in the same attribute write
     * (v1.7.3 / #68). The caller decides whether the master switch allows it — see
     * {@link resolveCreatePrivate}; `createTask` itself stays free of settings reads.
     */
    private?: boolean;
}

/**
 * Applies the privacy master switch to a create-task input at the UI entry (v1.7.3 / #68):
 * the private mark is kept only when the dialog box was checked (`private === true`) and
 * the switch is on; otherwise the `private` field is dropped entirely so the creation stays
 * byte-for-byte identical to a normal one and no `custom-todo-private` value is written.
 */
export function resolveCreatePrivate(
    input: CreateTaskInput,
    privacyEnabled: boolean
): CreateTaskInput {
    if (privacyEnabled && input.private === true) {
        return input;
    }
    const { private: _dropped, ...rest } = input;
    return rest;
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
 * Normalizes a user-entered title into display text.
 *
 * Line breaks (CRLF, LF and lone CR) and repeated whitespace are folded into
 * single spaces, so a pasted multi-line title can never break the list-item
 * markdown. Line-leading block-level Markdown is kept as typed for display;
 * the write paths escape it with {@link escapeBlockMarkdown} so the kernel
 * keeps the title as the item's content paragraph instead of parsing it into
 * a nested list/heading/quote block, and `parseTaskTitle` unescapes it again.
 * Inline punctuation such as "-5 degrees", "#hashtag" and "*bold*" is
 * ordinary text either way.
 */
function normalizeTitle(title: string): string {
    const singleLine = title.replace(/\r\n?/g, " ").replace(/\s+/g, " ").trim();
    if (singleLine === "") {
        throw new TaskValidationError("Task title cannot be empty");
    }
    return singleLine;
}

/**
 * Normalizes a user-entered description into display text.
 *
 * CRLF (and lone CR) becomes LF, every line is trimmed (so indentation cannot
 * create a code block), blank lines are dropped (consecutive blank lines
 * therefore collapse and every remaining line is joined with one `\n`). An
 * empty result means "no description".
 *
 * Line-leading block-level Markdown is kept as typed for display; the write
 * paths escape it with {@link escapeBlockMarkdown} so the kernel stores the
 * whole text in one paragraph, and the loader unescapes it again.
 */
function normalizeDescription(text: string): string {
    return text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .join("\n");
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
    // Canonicalize the display text: a typed storage escape is shown in the
    // same form the loader will return after the next refresh.
    const title = unescapeBlockMarkdownLine(normalizeTitle(input.title));
    const description = unescapeBlockMarkdown(
        normalizeDescription(input.description ?? "")
    );
    const docId = await ensureDailyNote(notebook, input.start, todayStr(now));
    // An unescaped line-leading marker would make the kernel parse the title
    // into a nested list/heading/quote child instead of a content paragraph.
    const listId = await appendBlock(docId, `- [ ] ${escapeBlockMarkdown(title)}`);

    const children = await getChildBlocks(listId);
    const item = children.find((child) => child.type === "i");
    if (!item) {
        throw new Error("task list item not found");
    }

    const attrs: Record<string, string | null> = {
        "custom-todo": "1",
        "custom-todo-start": input.start,
        "custom-todo-end": input.end || null,
        "custom-todo-status": "todo",
        "custom-todo-priority": input.priority,
        "custom-todo-created": nowStamp(now),
        "custom-todo-progress": "0"
    };
    if (input.remind && input.remind !== "") {
        attrs["custom-todo-remind"] = input.remind;
    }
    // v1.7.3 (#68): the private mark is written in the same attribute call as the rest —
    // never in a follow-up setTaskPrivate call, so the task is never visible unmarked.
    const isPrivate = input.private === true;
    if (isPrivate) {
        attrs["custom-todo-private"] = "1";
    }
    await setBlockAttrs(item.id, attrs);

    if (description !== "") {
        // The kernel parses markdown into blocks: line-leading block markers
        // must be escaped so the description stays a single paragraph.
        const descId = await appendBlock(item.id, escapeBlockMarkdown(description));
        await setBlockAttrs(descId, { "custom-todo-desc": "1" });
    }

    const task: Task = {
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
        description
    };
    if (input.remind && input.remind !== "") {
        task.remind = input.remind;
    }
    if (isPrivate) {
        task.private = true;
    }
    return task;
}

/**
 * Renames a task by rewriting only its verified content paragraph.
 *
 * `updateBlock` on the list item itself would delete the progress child
 * blocks and wipe the `custom-todo-*` attributes (Task 1 kernel finding), so
 * only the task item's first child may be touched. That first child must be
 * the content paragraph: if it is a list (an externally created block-level
 * title converted it) or anything else, a later `p` is a description/log and
 * updating it would corrupt that block. The write is refused in that case.
 * The title is escaped before the write so the kernel keeps the paragraph.
 */
export async function updateTaskTitle(task: Task, title: string): Promise<Task> {
    const singleLine = unescapeBlockMarkdownLine(normalizeTitle(title));
    const children = await getChildBlocks(task.id);
    const paragraph = children[0];
    if (paragraph?.type !== "p") {
        throw new TaskValidationError("task content paragraph not found");
    }
    await updateBlockMarkdown(paragraph.id, escapeBlockMarkdown(singleLine));
    return { ...task, title: singleLine };
}

/**
 * Enumerates the task's description blocks (children tagged
 * `custom-todo-desc=1`) in document order.
 *
 * Immediate APIs (`getChildBlocks` + `getBlockAttrs`) are used instead of the
 * SQL index, which lags behind writes: a description added seconds ago would
 * be invisible and a save could miss or duplicate blocks.
 */
async function findDescriptionBlocks(
    taskId: string
): Promise<{ id: string; type: string; markdown?: string }[]> {
    const children = await getChildBlocks(taskId);
    const blocks: { id: string; type: string; markdown?: string }[] = [];
    for (const child of children) {
        const attrs = await getBlockAttrs(child.id);
        if (attrs["custom-todo-desc"] === "1") {
            blocks.push({ id: child.id, type: child.type, markdown: child.markdown });
        }
    }
    return blocks;
}

/**
 * Reads the task's description through the immediate API, tolerating both
 * storage shapes: a legacy single escaped paragraph or new Markdown blocks.
 */
export async function readTaskDescription(taskId: string): Promise<string> {
    const blocks = await findDescriptionBlocks(taskId);
    return readDescriptionFromBlocks(blocks);
}

/**
 * Replaces the task's description with `markdown` (new block format).
 *
 * Every existing `custom-todo-desc=1` block is deleted, then the whole
 * Markdown payload is appended once right after the title paragraph; the
 * kernel splits it into blocks natively (fenced code blocks with blank lines
 * survive). Each newly created block is tagged `custom-todo-desc=1` and
 * `custom-todo-desc-seq=1..n` in document order (SQL `created` only has
 * second precision, so same-second blocks need an explicit order); the
 * title paragraph and progress blocks are never touched. Blank text clears
 * the description. The returned task carries the normalized read-back built
 * from the created blocks, so callers can reset their draft and baseline.
 */
export async function saveTaskDescription(task: Task, text: string): Promise<Task> {
    const payload = text.replace(/\r\n?/g, "\n").trim();
    const existing = await findDescriptionBlocks(task.id);
    for (const block of existing) {
        await deleteBlock(block.id);
    }
    if (payload === "") {
        return { ...task, description: "" };
    }
    const before = await getChildBlocks(task.id);
    const beforeIds = new Set(before.map((child) => child.id));
    const titleId = before.find((child) => child.type === "p")?.id;
    await appendBlock(task.id, payload, titleId);
    const after = await getChildBlocks(task.id);
    const created = after.filter((child) => !beforeIds.has(child.id));
    for (let index = 0; index < created.length; index += 1) {
        const child = created[index];
        await setBlockAttrs(child.id, {
            "custom-todo-desc": "1",
            "custom-todo-desc-seq": String(index + 1)
        });
    }
    const description = readDescriptionFromBlocks(created);
    return { ...task, description };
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
 * Sets or clears the one-shot reminder stamp. Re-setting a reminder always
 * clears the sent flag so the new time can fire once more.
 */
export async function setTaskRemind(taskId: string, remind: string): Promise<void> {
    await setBlockAttrs(taskId, {
        "custom-todo-remind": remind === "" ? null : remind,
        "custom-todo-remind-sent": null
    });
}

/** Marks the reminder as already delivered (one-shot). */
export async function markTaskRemindSent(taskId: string): Promise<void> {
    await setBlockAttrs(taskId, { "custom-todo-remind-sent": "1" });
}

/**
 * Marks the current reminder stamp as seen. Storing the stamp (rather than a
 * boolean) lets a later reminder time show again; clearing the reminder keeps
 * the stamp harmlessly.
 */
export async function setTaskRemindAck(taskId: string, remind: string): Promise<void> {
    if (remind === "") {
        return;
    }
    await setBlockAttrs(taskId, { "custom-todo-remind-ack": remind });
}

/**
 * Writes the four-state status and applies the "actual occurrence" date rules:
 * completing ends the task today, and starting or completing a task planned
 * for the future first moves it to today's daily note. Entering `done` also
 * stamps the explicit local completion time (`custom-todo-done-at`), and
 * leaving `done` clears it. `setTaskDates` may rebuild the block under a new
 * id, so status/progress/marker are written against the resulting task. An
 * already-correct marker is not rewritten.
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

    const attrs: Record<string, string | null> = { "custom-todo-status": status };
    const doneAt = status === "done" ? nowStamp(now) : "";
    if (status === "done") {
        attrs["custom-todo-progress"] = "100";
        attrs["custom-todo-done-at"] = doneAt;
    } else {
        if (status === "todo") {
            attrs["custom-todo-progress"] = "0";
        }
        // Leaving done always clears the explicit completion time.
        attrs["custom-todo-done-at"] = null;
    }
    await setBlockAttrs(updated.id, attrs);

    const progress = status === "done" ? 100 : status === "todo" ? 0 : task.progress;
    const marker = statusToMarker(status);
    if (updated.marker !== marker) {
        await setTaskMarker(updated.id, marker);
    }
    const next: Task = { ...updated, status, progress, marker };
    if (doneAt !== "") {
        next.doneAt = doneAt;
    } else {
        delete next.doneAt;
    }
    return next;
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

/**
 * Sets or clears a task's private mark (`custom-todo-private=1`, spec 1.6.0 §5):
 * the attribute write and the returned task carry the new state; clearing removes
 * the attribute and the optional `private` field.
 */
export async function setTaskPrivate(task: Task, isPrivate: boolean): Promise<Task> {
    await setBlockAttrs(task.id, { "custom-todo-private": isPrivate ? "1" : null });
    if (isPrivate) {
        return { ...task, private: true };
    }
    const { private: _dropped, ...rest } = task;
    return rest;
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
        "custom-todo-created": nowStamp(input.now),
        "custom-todo-progress": input.marker === "x" ? "100" : "0"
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
