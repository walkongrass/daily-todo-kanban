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
import type { Task } from "@/model/tasks";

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

const PLACEHOLDER_MARKDOWN = "- [ ] __daily_todo_placeholder__";

interface ParentRow {
    parent_id: string;
}

interface CountRow {
    count: number | string;
}

interface IdRow {
    id: string;
}

function firstListItemId(children: ChildBlock[]): string | null {
    return children.find((child) => child.type === "i")?.id ?? null;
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
 *    the target document, copy its attributes, move its progress logs,
 *    transfer block references, and delete the old item. This changes the
 *    task ID.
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
        `SELECT parent_id FROM blocks WHERE id='${task.id}' AND type='i'`
    );
    const listId = parentRows[0]?.parent_id;
    if (!listId) {
        throw new Error("task list parent not found");
    }

    // 2. A list holding only this task can move under the target document.
    const countRows = await sql<CountRow>(
        `SELECT COUNT(*) AS count FROM blocks WHERE parent_id='${listId}' AND type='i'`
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
        placeholderItemId = firstListItemId(await getChildBlocks(targetListId));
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

    // 4. Rebuild in the target document. The task ID changes, so references
    // are transferred and the old item (and its children) is deleted.
    const newListId = await appendBlock(targetDocId, `- [ ] ${task.title}`);
    const newTaskId = firstListItemId(await getChildBlocks(newListId));
    if (!newTaskId) {
        throw new Error("new task list item not found");
    }
    await setBlockAttrs(newTaskId, {
        "custom-todo": "1",
        "custom-todo-start": newStart,
        "custom-todo-end": task.end || null,
        "custom-todo-status": task.status,
        "custom-todo-priority": task.priority
    });

    const logRows = await sql<IdRow>(
        `SELECT id FROM blocks WHERE parent_id='${task.id}' ` +
            `AND id IN (SELECT block_id FROM attributes WHERE name='custom-todo-log' AND value='1')`
    );
    for (const row of logRows) {
        try {
            await moveBlock(row.id, newTaskId);
        } catch {
            // A single failed log move must not abort the rebuild.
        }
    }

    await transferBlockRef(task.id, newTaskId);
    await deleteBlock(task.id);
    return { strategy: "rebuild", taskId: newTaskId };
}
