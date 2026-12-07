import {
    createDailyNote,
    createDocWithMd,
    getBlockAttrs,
    getIDsByHPath,
    getNotebookConf,
    lsNotebooks,
    setBlockAttrs,
    sql
} from "@/api";
import {
    dailyNoteAttrToDate,
    dateToDailyNoteAttr,
    renderDailyNotePath,
    todayStr,
    type DateStr
} from "@/model/dates";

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
