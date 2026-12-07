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
    description?: string;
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
 * Line breaks (CRLF, LF and lone CR) and repeated whitespace are folded into
 * single spaces, so a pasted multi-line title can never break the list-item
 * markdown. A title that starts with a block-level Markdown construct is
 * rejected for the same reason descriptions reject it: the kernel would
 * convert the content paragraph into another block, and the next rename would
 * then target the wrong child (a description or progress log). Inline
 * punctuation such as "-5 degrees", "#hashtag" and "*bold*" stays valid.
 */
function sanitizeTitle(title: string): string {
    const singleLine = title.replace(/\r\n?/g, " ").replace(/\s+/g, " ").trim();
    if (singleLine === "") {
        throw new TaskValidationError("Task title cannot be empty");
    }
    if (isBlockMarkdownLine(singleLine)) {
        throw new TaskValidationError(
            `Task title cannot start with block-level Markdown: "${singleLine}"`
        );
    }
    return singleLine;
}

/**
 * True when `line` starts (or, for underline/break rows, consists of) a
 * block-level Markdown construct that the kernel would turn into a block
 * other than the description paragraph. `line` must already be trimmed.
 *
 * List markers and ATX headings require whitespace or end-of-line after the
 * marker, so inline punctuation such as "-5 degrees", "+1 degree",
 * "#hashtag" and "*bold*" stays ordinary text. Blockquotes, fences, tables,
 * thematic breaks, setext underlines, HTML blocks and math blocks are
 * block-level regardless and are always rejected: the kernel would split the
 * description, leaving all but the first block untagged (invisible to the
 * loader and cascade-deletable on a later rebuild).
 */
function isBlockMarkdownLine(line: string): boolean {
    // List item, ordered list item or ATX heading (`- item`, `1. item`,
    // `# heading`). Markers require whitespace/EOL so "-5", "1.5" and
    // "#tag" stay ordinary text.
    if (/^(?:[-+*](?:\s|$)|\d+[.)](?:\s|$)|#{1,6}(?:\s|$))/.test(line)) {
        return true;
    }
    // Blockquote: `>quote` is a blockquote too.
    if (line.startsWith(">")) {
        return true;
    }
    // Fenced code block.
    if (line.startsWith("```") || line.startsWith("~~~")) {
        return true;
    }
    // Table row.
    if (line.startsWith("|")) {
        return true;
    }
    // Thematic break: three or more of the same marker, spaces allowed.
    if (/^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
        return true;
    }
    // Setext heading underline (`===`, `---`, and longer runs).
    if (/^(?:=+|-+)$/.test(line)) {
        return true;
    }
    // GFM table delimiter row, with or without outer pipes.
    if (isTableDelimiterRow(line)) {
        return true;
    }
    // HTML block: comment, declaration, processing instruction or tag.
    if (/^<[A-Za-z/!?]/.test(line)) {
        return true;
    }
    // SiYuan math block.
    if (line.startsWith("$$")) {
        return true;
    }
    return false;
}

/**
 * True for a GFM table delimiter row such as `| --- | :---: |`, `--- | ---`
 * or `:-- | --:`. A row without any pipe is only a table delimiter when it
 * carries an alignment colon; hyphen-only lines are already handled as
 * thematic breaks/setext underlines.
 */
function isTableDelimiterRow(line: string): boolean {
    const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|");
    if (cells.length < 2) {
        // A single cell is still a delimiter row when the line had a pipe
        // (`---|`, `--- |` or `| --- |`). Without any pipe only an alignment
        // colon makes it a delimiter; a bare hyphen-only line is already a
        // thematic break/setext underline.
        return (
            /^\s*:?-+:?\s*$/.test(cells[0]) &&
            (line.includes("|") || line.includes(":"))
        );
    }
    return cells.every((cell) => /^\s*:?-+:?\s*$/.test(cell));
}

/**
 * Normalizes a user-entered description into text that the kernel keeps in a
 * single paragraph block.
 *
 * CRLF (and lone CR) becomes LF, every line is trimmed (so indentation cannot
 * create a code block), blank lines are dropped (consecutive blank lines
 * therefore collapse and every remaining line is joined with one `\n`). A
 * line that starts a block-level Markdown construct is rejected: the kernel
 * would turn it into a separate block, which the loader could not read back
 * as one description. An empty result means "no description".
 */
function sanitizeDescription(text: string): string {
    const lines = text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
    for (const line of lines) {
        if (isBlockMarkdownLine(line)) {
            throw new TaskValidationError(
                `Task description cannot start a line with block-level Markdown: "${line}"`
            );
        }
    }
    return lines.join("\n");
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
    // Validation must happen before any write: invalid description input must
    // never leave a half-created task behind.
    const description = sanitizeDescription(input.description ?? "");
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
        "custom-todo-created": nowStamp(now),
        "custom-todo-progress": "0"
    });

    if (description !== "") {
        const descId = await appendBlock(item.id, description);
        await setBlockAttrs(descId, { "custom-todo-desc": "1" });
    }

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
        description
    };
}

/**
 * Renames a task by rewriting only its verified content paragraph.
 *
 * `updateBlock` on the list item itself would delete the progress child
 * blocks and wipe the `custom-todo-*` attributes (Task 1 kernel finding), so
 * only the task item's first child may be touched. That first child must be
 * the content paragraph: if it is a list (a previous block-level title
 * converted it) or anything else, a later `p` is a description/log and
 * updating it would corrupt that block. The write is refused in that case.
 */
export async function updateTaskTitle(task: Task, title: string): Promise<Task> {
    const singleLine = sanitizeTitle(title);
    const children = await getChildBlocks(task.id);
    const paragraph = children[0];
    if (paragraph?.type !== "p") {
        throw new TaskValidationError("task content paragraph not found");
    }
    await updateBlockMarkdown(paragraph.id, singleLine);
    return { ...task, title: singleLine };
}

/**
 * Enumerates the task's description paragraphs.
 *
 * Immediate APIs (`getChildBlocks` + `getBlockAttrs`) are used instead of the
 * SQL index, which lags behind writes: a description added seconds ago would
 * be invisible and a save could append a duplicate paragraph.
 */
async function findDescriptionIds(taskId: string): Promise<string[]> {
    const children = await getChildBlocks(taskId);
    const descIds: string[] = [];
    for (const child of children) {
        const attrs = await getBlockAttrs(child.id);
        if (attrs["custom-todo-desc"] === "1") {
            descIds.push(child.id);
        }
    }
    return descIds;
}

/**
 * Creates, updates or clears the task's description paragraph.
 *
 * The description is a single child paragraph tagged `custom-todo-desc=1`.
 * `updateBlock` clears the paragraph's block attributes (kernel probe), so the
 * tag is always rewritten after the update; the write order is update, then
 * re-tag, then delete surplus paragraphs. Blank text deletes every
 * description paragraph. The task list item itself is never written.
 */
export async function saveTaskDescription(task: Task, text: string): Promise<Task> {
    const description = sanitizeDescription(text);
    const descIds = await findDescriptionIds(task.id);

    if (description === "") {
        for (const descId of descIds) {
            await deleteBlock(descId);
        }
        return { ...task, description };
    }

    if (descIds.length === 0) {
        const descId = await appendBlock(task.id, description);
        await setBlockAttrs(descId, { "custom-todo-desc": "1" });
        return { ...task, description };
    }

    const [firstDescId, ...extraDescIds] = descIds;
    await updateBlockMarkdown(firstDescId, description);
    // The kernel clears block attributes on update; without this re-tag the
    // loader would stop seeing the paragraph as the task description.
    await setBlockAttrs(firstDescId, { "custom-todo-desc": "1" });
    for (const descId of extraDescIds) {
        await deleteBlock(descId);
    }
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
