import type { IProtyle } from "siyuan";
import {
    appendBlock,
    createDocWithMd,
    deleteBlock,
    getBlockAttrs,
    getChildBlocks,
    getIDsByHPath,
    getNotebookConf,
    setBlockAttrs,
    sql,
    SQL_ROW_LIMIT
} from "@/api";
import { DailyNoteConfigError } from "@/model/dailyNote";
import {
    compareDates,
    dailyNoteAttrToDate,
    isDateStr,
    parseDateStr,
    renderDailyNotePath,
    type DateStr
} from "@/model/dates";
import { t } from "@/i18n";

const DAILY_NOTE_ATTR_PREFIX = "custom-dailynote-";
const MONTH_NOTE_ATTR = "custom-todo-month-note";
const MONTH_SECTION_ATTR = "custom-todo-month-section";
const MONTH_DAY_ATTR = "custom-todo-month-day";

const MONTH_RE = /^\d{4}-\d{2}$/;

export interface MonthDailyNote {
    docId: string;
    date: DateStr;
    hpath: string;
}

export interface MonthNoteInfo {
    docId: string;
    month: string;
}

interface MonthRow {
    id: string;
    name: string;
    hpath: string | null;
}

interface ManagedBlock {
    id: string;
    /** Value of the section attribute, or null when this block is a day block. */
    sectionMonth: string | null;
    /** Value of the day attribute, or null when this block is a section block. */
    day: string | null;
}

/** Returns true for a valid `YYYY-MM` month string. */
function isMonthStr(value: string): boolean {
    if (!MONTH_RE.test(value)) {
        return false;
    }
    try {
        parseDateStr(`${value}-01`);
        return true;
    } catch {
        return false;
    }
}

function assertMonth(month: string): void {
    if (!isMonthStr(month)) {
        throw new Error(`Invalid month: "${month}"`);
    }
}

/** `YYYY-MM` part of a `YYYY-MM-DD` date. */
export function monthOfDate(date: DateStr): string {
    if (!isDateStr(date)) {
        throw new Error(`Invalid date string: "${date}"`);
    }
    return date.slice(0, 7);
}

/**
 * Derives the monthly note path from the notebook's daily note template by
 * rendering the month's first day and replacing the daily file name with
 * `YYYY-MM` (e.g. `/daily note/2026/12/2026-12`).
 */
export function monthNotePath(template: string, month: string): string {
    assertMonth(month);
    const rendered = renderDailyNotePath(template, `${month}-01`);
    const slash = rendered.lastIndexOf("/");
    const parent = slash <= 0 ? "" : rendered.slice(0, slash);
    return `${parent}/${month}`;
}

/**
 * Whole-document query embed. A `query_embed` block renders the full daily
 * note (tasks, descriptions and updates), not just an extracted summary.
 */
export function monthEmbedMarkdown(docId: string): string {
    return `{{SELECT * FROM blocks WHERE id='${docId.replace(/'/g, "''")}' LIMIT 1}}`;
}

/**
 * Lists the month's daily note documents.
 *
 * `b.type = 'd'` is required because child blocks inherit the document's
 * hpath; the attribute name prefix narrows the SQL scan to the month and the
 * exact month is re-checked in memory (an attribute could carry an unexpected
 * suffix).
 */
export async function listMonthDailyNotes(
    notebook: string,
    month: string
): Promise<MonthDailyNote[]> {
    assertMonth(month);
    const compact = month.replace("-", "");
    const escapedNotebook = notebook.replace(/'/g, "''");
    const rows = await sql<MonthRow>(
        `SELECT a.block_id AS id, a.name AS name, b.hpath AS hpath FROM attributes a ` +
            `JOIN blocks b ON b.id=a.block_id ` +
            `WHERE a.name LIKE 'custom-dailynote-${compact}%' AND b.box='${escapedNotebook}' ` +
            `AND b.type='d' LIMIT ${SQL_ROW_LIMIT}`
    );

    const notes: MonthDailyNote[] = [];
    for (const row of rows) {
        const name = String(row.name ?? "");
        if (!name.startsWith(DAILY_NOTE_ATTR_PREFIX)) {
            continue;
        }
        const date = dailyNoteAttrToDate(
            name,
            name.slice(DAILY_NOTE_ATTR_PREFIX.length)
        );
        if (date === null || monthOfDate(date) !== month) {
            continue;
        }
        notes.push({ docId: row.id, date, hpath: row.hpath ?? "" });
    }
    notes.sort((a, b) => compareDates(a.date, b.date));
    return notes;
}

/**
 * In-flight ensure/update operations keyed by notebook and month. Two
 * protyle loads (for example a restored workspace with the monthly note and a
 * daily note open at once) would otherwise both miss `getIDsByHPath` and
 * create duplicate documents, or interleave delete/append on the same
 * managed section.
 */
const ensureInFlight = new Map<string, Promise<string>>();
const updateChains = new Map<string, Promise<unknown>>();

function monthKey(notebook: string, month: string): string {
    return `${notebook}\u0000${month}`;
}

/**
 * Returns the monthly note document for `month`, creating it at the derived
 * path when missing.
 *
 * `createDocWithMd` is NOT idempotent, so `getIDsByHPath` is consulted first;
 * a document already living at the derived path (even one created by hand) is
 * reused. Newly created documents are tagged with `custom-todo-month-note` so
 * they are recognized without relying on `protyle.path`.
 *
 * Concurrent calls for the same notebook and month share one lookup/create.
 */
export function ensureMonthNote(notebook: string, month: string): Promise<string> {
    assertMonth(month);
    const key = monthKey(notebook, month);
    const pending = ensureInFlight.get(key);
    if (pending !== undefined) {
        return pending;
    }
    const tracked = ensureMonthNoteInner(notebook, month).finally(() => {
        ensureInFlight.delete(key);
    });
    ensureInFlight.set(key, tracked);
    return tracked;
}

async function ensureMonthNoteInner(notebook: string, month: string): Promise<string> {
    const conf = await getNotebookConf(notebook);
    const template = conf.conf.dailyNoteSavePath ?? "";
    if (!template.trim()) {
        throw new DailyNoteConfigError("daily note save path is empty");
    }
    const path = monthNotePath(template, month);

    const existing = await getIDsByHPath(notebook, path);
    if (existing.length > 0) {
        return existing[0];
    }

    const docId = await createDocWithMd(notebook, path, "");
    await setBlockAttrs(docId, { [MONTH_NOTE_ATTR]: month });
    return docId;
}

/**
 * Enumerates the managed section blocks of `docId` with immediate kernel APIs.
 * SQL is avoided here because its index lags writes; a just-appended block
 * must be visible so a rebuild never leaves stale managed blocks behind.
 */
async function findManagedBlocks(docId: string): Promise<ManagedBlock[]> {
    const children = await getChildBlocks(docId);
    const managed: ManagedBlock[] = [];
    for (const child of children) {
        const attrs = await getBlockAttrs(child.id);
        const sectionMonth = attrs[MONTH_SECTION_ATTR] ?? null;
        const day = attrs[MONTH_DAY_ATTR] ?? null;
        if (sectionMonth === null && day === null) {
            continue;
        }
        managed.push({ id: child.id, sectionMonth, day });
    }
    return managed;
}

/**
 * Ensures the monthly note exists and reconciles its managed section with the
 * month's daily notes.
 *
 * The managed section lives at the end of the document: a section heading
 * (tagged `custom-todo-month-section`), then a `### YYYY-MM-DD` heading plus a
 * whole-document embed per daily note (both tagged `custom-todo-month-day`).
 * All other user content is left untouched.
 *
 * Idempotent by design: when the set of tagged day dates already matches the
 * month's daily notes and the section marker is present, nothing is written.
 * This matters because the monthly note is updated whenever it is opened; a
 * needless delete/append would generate transactions on every open.
 *
 * Concurrent updates for the same notebook and month are serialized so two
 * protyle loads cannot delete and append the same managed blocks at once.
 */
export function updateMonthNote(
    notebook: string,
    month: string,
    monthDocId?: string
): Promise<string> {
    assertMonth(month);
    const key = monthKey(notebook, month);
    const previous = updateChains.get(key) ?? Promise.resolve();
    const run = previous.then(
        () => updateMonthNoteInner(notebook, month, monthDocId),
        () => updateMonthNoteInner(notebook, month, monthDocId)
    );
    updateChains.set(key, run);
    void run
        .finally(() => {
            if (updateChains.get(key) === run) {
                updateChains.delete(key);
            }
        })
        .catch(() => {
            // Callers observe the rejection through `run`; this only keeps the
            // cleanup chain itself from becoming an unhandled rejection.
        });
    return run;
}

async function updateMonthNoteInner(
    notebook: string,
    month: string,
    monthDocId?: string
): Promise<string> {
    const docId = monthDocId ?? (await ensureMonthNote(notebook, month));
    const notes = await listMonthDailyNotes(notebook, month);
    const managed = await findManagedBlocks(docId);

    const expectedDates = notes.map((note) => note.date);
    const hasSection = managed.some((block) => block.sectionMonth === month);
    const existingDates = new Set(
        managed
            .map((block) => block.day)
            .filter((day): day is string => day !== null)
    );
    const unchanged =
        hasSection &&
        existingDates.size === expectedDates.length &&
        expectedDates.every((date) => existingDates.has(date));
    if (unchanged) {
        return docId;
    }

    for (const block of managed) {
        await deleteBlock(block.id);
    }

    const sectionId = await appendBlock(docId, `## ${t("monthNoteTitle")}`);
    await setBlockAttrs(sectionId, { [MONTH_SECTION_ATTR]: month });

    if (notes.length === 0) {
        const emptyId = await appendBlock(docId, t("monthNoteEmpty"));
        await setBlockAttrs(emptyId, { [MONTH_SECTION_ATTR]: month });
        return docId;
    }

    for (const note of notes) {
        const headingId = await appendBlock(docId, `### ${note.date}`);
        await setBlockAttrs(headingId, { [MONTH_DAY_ATTR]: note.date });
        const embedId = await appendBlock(docId, monthEmbedMarkdown(note.docId));
        await setBlockAttrs(embedId, { [MONTH_DAY_ATTR]: note.date });
    }
    return docId;
}

/** Removes a trailing `/` and the kernel's `.sy` extension from a document path. */
function normalizeDocPath(path: string): string {
    return path.replace(/\/+$/, "").replace(/\.sy$/, "");
}

/**
 * Detects whether the loaded document is a monthly note and returns its month.
 *
 * Documents created by this plugin carry `custom-todo-month-note`, which is
 * authoritative. A document at the derived monthly path (created by hand, or
 * before the attribute existed) is recognized through `protyle.path`,
 * provided its basename is `YYYY-MM` and the full path equals
 * `monthNotePath(dailyNoteSavePath, YYYY-MM)`.
 */
export async function getMonthNoteInfo(
    protyle: IProtyle,
    notebook: string
): Promise<MonthNoteInfo | null> {
    const docId = protyle.block?.rootID;
    if (!docId) {
        return null;
    }

    const attrs = await getBlockAttrs(docId);
    const attrMonth = attrs[MONTH_NOTE_ATTR];
    if (attrMonth !== undefined && isMonthStr(attrMonth)) {
        return { docId, month: attrMonth };
    }

    const rawPath = typeof protyle.path === "string" ? protyle.path : "";
    const path = normalizeDocPath(rawPath);
    const base = path.slice(path.lastIndexOf("/") + 1);
    if (!isMonthStr(base)) {
        return null;
    }

    const conf = await getNotebookConf(notebook);
    const template = conf.conf.dailyNoteSavePath ?? "";
    if (!template.trim()) {
        return null;
    }
    if (path !== monthNotePath(template, base)) {
        return null;
    }
    return { docId, month: base };
}
