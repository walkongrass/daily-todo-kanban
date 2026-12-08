import {
    appendBlock,
    createDailyNote,
    createDocWithMd,
    deleteBlock,
    getBlockAttrs,
    getChildBlocks,
    getIDsByHPath,
    getNotebookConf,
    lsNotebooks,
    moveBlock,
    setBlockAttrs,
    sql,
    transferBlockRef,
    type ChildBlock
} from "@/api";
import {
    dailyNoteAttrToDate,
    dateToDailyNoteAttr,
    renderDailyNotePath,
    todayStr,
    type DateStr
} from "@/model/dates";
import { escapeBlockMarkdown, unescapeBlockMarkdownLine } from "@/model/markdown";
import { parseTaskTitle, type Task } from "@/model/tasks";

const DAILY_NOTE_ATTR_PREFIX = "custom-dailynote-";

export interface NotebookInfo {
    id: string;
    name: string;
    dailyNoteSavePath: string;
}

export class DailyNoteConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "DailyNoteConfigError";
    }
}

/**
 * Finds the daily note document for `date` in `notebook` by its kernel-managed
 * `custom-dailynote-YYYYMMDD` attribute.
 *
 * `b.type = 'd'` is required: child blocks inherit the document's hpath, so an
 * unfiltered join can return a block instead of the document itself.
 */
export async function findDailyNote(notebook: string, date: DateStr): Promise<string | null> {
    const { name } = dateToDailyNoteAttr(date);
    const rows = await sql<{ id: string }>(
        `SELECT a.block_id AS id FROM attributes a JOIN blocks b ON b.id = a.block_id ` +
            `WHERE a.name = '${name}' AND b.box = '${notebook}' AND b.type = 'd' LIMIT 1`
    );
    return rows[0]?.id ?? null;
}

async function setDailyNoteAttr(docId: string, date: DateStr): Promise<void> {
    const { name, value } = dateToDailyNoteAttr(date);
    await setBlockAttrs(docId, { [name]: value });
}

/**
 * Returns the daily note document ID for `date`, creating it when missing.
 *
 * Today goes through the kernel's `createDailyNote` so the notebook's daily
 * note template is applied. Other dates render the notebook's
 * `dailyNoteSavePath` and use `createDocWithMd`, which is NOT idempotent, so
 * both the attribute lookup and `getIDsByHPath` must miss before creating.
 *
 * `createDailyNote` also does not backfill `custom-dailynote-*` when it reuses
 * an existing hpath document, so the attribute is always written after a
 * create.
 */
export async function ensureDailyNote(notebook: string, date: DateStr, today = todayStr()): Promise<string> {
    const existing = await findDailyNote(notebook, date);
    if (existing) {
        return existing;
    }
    if (date === today) {
        const id = await createDailyNote(notebook);
        await setDailyNoteAttr(id, date);
        return id;
    }
    const conf = await getNotebookConf(notebook);
    const template = conf.conf.dailyNoteSavePath ?? "";
    if (!template.trim()) {
        throw new DailyNoteConfigError("daily note save path is empty");
    }
    const path = renderDailyNotePath(template, date);
    const ids = await getIDsByHPath(notebook, path);
    if (ids.length > 0) {
        await setDailyNoteAttr(ids[0], date);
        return ids[0];
    }
    const id = await createDocWithMd(notebook, path, "");
    await setDailyNoteAttr(id, date);
    return id;
}

/** Reads the date of a daily note document from its `custom-dailynote-*` attribute. */
export async function getDailyNoteDate(docId: string): Promise<DateStr | null> {
    const attrs = await getBlockAttrs(docId);
    for (const [name, value] of Object.entries(attrs)) {
        if (!name.startsWith(DAILY_NOTE_ATTR_PREFIX)) {
            continue;
        }
        const date = dailyNoteAttrToDate(name, value);
        if (date !== null) {
            return date;
        }
    }
    return null;
}

/** Returns the notebook (box) ID of a document, or null when it is not a document. */
export async function getDocBox(docId: string): Promise<string | null> {
    const rows = await sql<{ box: string }>(
        `SELECT box FROM blocks WHERE id='${docId}' AND type='d' LIMIT 1`
    );
    return rows[0]?.box ?? null;
}

/** Lists open notebooks whose settings define a non-empty daily note save path. */
export async function listNotebooksWithDailyNotes(): Promise<NotebookInfo[]> {
    const notebooks = await lsNotebooks();
    const infos: NotebookInfo[] = [];
    for (const notebook of notebooks) {
        const conf = await getNotebookConf(notebook.id);
        const dailyNoteSavePath = conf.conf.dailyNoteSavePath ?? "";
        if (notebook.closed || dailyNoteSavePath.trim() === "") {
            continue;
        }
        infos.push({ id: notebook.id, name: notebook.name, dailyNoteSavePath });
    }
    return infos;
}

export interface MoveResult {
    strategy: "list" | "shared-list" | "rebuild";
    taskId: string;
}

const PLACEHOLDER_TEXT = "__daily_todo_placeholder__";
const PLACEHOLDER_MARKDOWN = `- [ ] ${PLACEHOLDER_TEXT}`;

interface ParentRow {
    parent_id: string;
}

interface CountRow {
    count: number | string;
}

/**
 * Resolves the list item created by an `appendBlock` of a single task line.
 *
 * The kernel returns the new list block and, as probed, appends a NEW list
 * even when the document already ends with one, so that block holds exactly
 * the appended item. If a kernel instead merges the line into an existing
 * list, match the item by title (or unique placeholder text) rather than
 * guessing, and treat an ambiguous match as a failure so a sibling is never
 * modified.
 */
function resolveAppendedItemId(children: ChildBlock[], title: string): string | null {
    const items = children.filter((child) => child.type === "i");
    if (items.length === 1) {
        return items[0].id;
    }
    // `parseTaskTitle` returns the display form; canonicalize the expected
    // title too, so an optimistic store value still carrying a typed escape
    // (`1\.`) matches after the kernel round-trip.
    const expected = unescapeBlockMarkdownLine(title);
    const matches = items.filter((item) => {
        const parsed = parseTaskTitle(item.markdown ?? "");
        return parsed !== null && parsed.title === expected;
    });
    return matches.length === 1 ? matches[0].id : null;
}

/**
 * Enumerates the task's direct children carrying `attrName === "1"` (progress
 * logs or description paragraphs).
 *
 * The rebuild must use immediate APIs (`getChildBlocks` + `getBlockAttrs`)
 * instead of the SQL index, which lags behind writes by seconds: a child the
 * rebuild cannot see would otherwise be cascade-deleted with the old task.
 */
async function findMarkedChildIds(taskId: string, attrName: string): Promise<string[]> {
    const children = await getChildBlocks(taskId);
    const ids: string[] = [];
    for (const child of children) {
        const attrs = await getBlockAttrs(child.id);
        if (attrs[attrName] === "1") {
            ids.push(child.id);
        }
    }
    return ids;
}

/**
 * Moves `task` into the document `targetDocId` for its new start date.
 *
 * A list item cannot be attached directly to a document (Lute would reject
 * it), so the strategy is structural:
 *
 * 1. `list` — the task's list holds only this item; move the list block and
 *    the item (with its children) follows, keeping its ID.
 * 2. `shared-list` — append a placeholder item to the target document to get
 *    a target list block, move just the task item into it (item-into-list is
 *    valid), then delete the placeholder. Siblings stay behind, IDs and
 *    attributes are preserved.
 * 3. `rebuild` — last resort when both moves fail: recreate the task item in
 *    the target document with the same checkbox marker (a done task must not
 *    look unchecked to the loader), copy its attributes (progress, and the
 *    old human-readable created attribute), move its progress logs and
 *    description paragraphs, transfer block references, and delete the old
 *    item. If any marked child cannot be moved, or any is still enumerated
 *    after the move, the rebuild aborts BEFORE the old item is deleted so its
 *    remaining children survive. This changes the task ID.
 *
 * The caller is responsible for creating the target daily note and for
 * writing the final `custom-todo-start`/`custom-todo-end` attributes.
 */
export async function moveTaskBlock(
    task: Task,
    targetDocId: string,
    newStart: DateStr
): Promise<MoveResult> {
    // 1. Locate the list block that contains the task item.
    const parentRows = await sql<ParentRow>(
        `SELECT parent_id FROM blocks WHERE id='${task.id}' AND type='i' LIMIT 1`
    );
    const listId = parentRows[0]?.parent_id;
    if (!listId) {
        throw new Error("task list parent not found");
    }

    // 2. A list holding only this task can move under the target document.
    const countRows = await sql<CountRow>(
        `SELECT COUNT(*) AS count FROM blocks WHERE parent_id='${listId}' AND type='i' LIMIT 1`
    );
    if (Number(countRows[0]?.count ?? 0) === 1) {
        try {
            await moveBlock(listId, targetDocId);
            return { strategy: "list", taskId: task.id };
        } catch {
            // Fall through to the shared-list strategy.
        }
    }

    // 3. Shared list: move the item into a placeholder list in the target doc.
    let placeholderItemId: string | null = null;
    try {
        const targetListId = await appendBlock(targetDocId, PLACEHOLDER_MARKDOWN);
        placeholderItemId = resolveAppendedItemId(
            await getChildBlocks(targetListId),
            PLACEHOLDER_TEXT
        );
        if (!placeholderItemId) {
            throw new Error("placeholder list item not found");
        }
        await moveBlock(task.id, targetListId);
        await deleteBlock(placeholderItemId);
        return { strategy: "shared-list", taskId: task.id };
    } catch {
        // Best-effort cleanup: an empty placeholder list may remain, but the
        // placeholder item itself must not survive into the target note.
        if (placeholderItemId) {
            try {
                await deleteBlock(placeholderItemId);
            } catch {
                // Ignore cleanup failures and fall through to the rebuild.
            }
        }
    }

    // 4. Rebuild in the target document. The checkbox marker is preserved so
    // a done task is not read back as a user "uncheck". The task ID changes,
    // so references are transferred and the old item is deleted.
    const marker = task.marker === "x" ? "x" : " ";
    // Read the old attributes immediately: SQL lags behind writes, and
    // custom-todo-created is human-formatted, unlike the compact kernel
    // timestamp in task.created, so it must be copied as-is (or omitted).
    const oldAttrs = await getBlockAttrs(task.id);
    // The title is escaped so a line-leading block marker cannot turn the
    // rebuilt item's title into a nested list/heading/quote child.
    const newListId = await appendBlock(
        targetDocId,
        `- [${marker}] ${escapeBlockMarkdown(task.title)}`
    );
    const newTaskId = resolveAppendedItemId(await getChildBlocks(newListId), task.title);
    if (!newTaskId) {
        throw new Error("new task list item not found");
    }
    const newAttrs: Record<string, string | null> = {
        "custom-todo": "1",
        "custom-todo-start": newStart,
        "custom-todo-end": task.end || null,
        "custom-todo-status": task.status,
        "custom-todo-priority": task.priority,
        "custom-todo-progress": String(task.progress)
    };
    if (oldAttrs["custom-todo-created"] !== undefined) {
        newAttrs["custom-todo-created"] = oldAttrs["custom-todo-created"];
    }
    await setBlockAttrs(newTaskId, newAttrs);

    const logIds = await findMarkedChildIds(task.id, "custom-todo-log");
    const descIds = await findMarkedChildIds(task.id, "custom-todo-desc");

    const failedLogIds: string[] = [];
    for (const logId of logIds) {
        try {
            await moveBlock(logId, newTaskId);
        } catch {
            failedLogIds.push(logId);
        }
    }
    if (failedLogIds.length > 0) {
        // Deleting the old task would cascade-delete the logs that could not
        // be migrated, so abort before touching references or the old task.
        throw new Error(`failed to move progress logs: ${failedLogIds.join(", ")}`);
    }

    const failedDescIds: string[] = [];
    for (const descId of descIds) {
        try {
            await moveBlock(descId, newTaskId);
        } catch {
            failedDescIds.push(descId);
        }
    }
    if (failedDescIds.length > 0) {
        // Same data-safety rule as logs: deleting the old task would
        // cascade-delete the description paragraphs left behind.
        throw new Error(`failed to move task descriptions: ${failedDescIds.join(", ")}`);
    }

    // Never delete the old task while a marked child still hangs off it: the
    // kernel cascade would take that child with it. This guards against a
    // move that was acknowledged but did not take effect.
    const remainingLogIds = await findMarkedChildIds(task.id, "custom-todo-log");
    if (remainingLogIds.length > 0) {
        throw new Error(
            `progress logs remain after migration: ${remainingLogIds.join(", ")}`
        );
    }
    const remainingDescIds = await findMarkedChildIds(task.id, "custom-todo-desc");
    if (remainingDescIds.length > 0) {
        throw new Error(
            `task descriptions remain after migration: ${remainingDescIds.join(", ")}`
        );
    }

    await transferBlockRef(task.id, newTaskId);
    await deleteBlock(task.id);
    return { strategy: "rebuild", taskId: newTaskId };
}
