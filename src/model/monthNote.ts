import type { IProtyle } from "siyuan";
import {
    appendBlock,
    createDocWithMd,
    deleteBlock,
    getBlockAttrs,
    getChildBlocks,
    getHPathByID,
    getIDsByHPath,
    getNotebookConf,
    moveBlock,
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
const MONTH_DOC_ATTR = "custom-todo-month-doc";

/** Shared localStorage prefix for the authoritative monthly document id. */
const MARKER_PREFIX = "daily-todo-month-doc:";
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
    type: string;
    /** Value of the section attribute, or null when this block is a day block. */
    sectionMonth: string | null;
    /** Value of the day attribute, or null when this block is a section block. */
    day: string | null;
    /** Value of the daily-document attribute (set on embeds only). */
    docId: string | null;
}

/**
 * Minimal Web Locks surface. SiYuan windows share an origin, so a named lock
 * serializes create/update across every open window of the plugin.
 */
interface LockManagerLike {
    request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

function getLockManager(): LockManagerLike | null {
    if (typeof navigator === "undefined") {
        return null;
    }
    const locks = (navigator as unknown as { locks?: LockManagerLike }).locks;
    return locks !== undefined && typeof locks.request === "function" ? locks : null;
}

function monthKey(notebook: string, month: string): string {
    return `${notebook}\u0000${month}`;
}

function monthLockName(scope: "ensure" | "update", notebook: string, month: string): string {
    return `daily-todo-month-${scope}:${notebook}:${month}`;
}

function monthDocMarkerKey(notebook: string, month: string): string {
    return `${MARKER_PREFIX}${notebook}:${month}`;
}

function getStorage(): Storage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        return null;
    }
}

function readMonthDocMarker(notebook: string, month: string): string | null {
    try {
        const value = getStorage()?.getItem(monthDocMarkerKey(notebook, month));
        if (value === null || value === undefined) {
            return null;
        }
        const trimmed = value.trim();
        return trimmed === "" ? null : trimmed;
    } catch {
        return null;
    }
}

function writeMonthDocMarker(notebook: string, month: string, docId: string): void {
    try {
        getStorage()?.setItem(monthDocMarkerKey(notebook, month), docId);
    } catch {
        // Storage may be unavailable (private mode) or full; the lock and
        // hpath lookup still prevent duplicates.
    }
}

function clearMonthDocMarker(notebook: string, month: string): void {
    try {
        getStorage()?.removeItem(monthDocMarkerKey(notebook, month));
    } catch {
        // Ignore storage failures.
    }
}

/** Trims an hpath and removes trailing slashes for comparison. */
function normalizeHPath(hpath: string): string {
    const trimmed = hpath.trim();
    if (trimmed === "") {
        return "";
    }
    const withoutTrailing = trimmed.replace(/\/+$/, "");
    return withoutTrailing === "" ? "/" : withoutTrailing;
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
 * Parent document of the month's daily notes, used as the monthly aggregate.
 *
 * The daily-note template is rendered for the month's first day and the
 * resulting parent directory is returned as-is: with the default template,
 * `/daily note/2026/12/2026-12-01` aggregates into the existing document
 * `/daily note/2026/12` (no `2026-12` child document is created). A parent of
 * `/` means the daily notes live at the notebook root, where blocks cannot be
 * appended, so this throws.
 */
export function monthNotePath(template: string, month: string): string {
    assertMonth(month);
    const rendered = renderDailyNotePath(template, `${month}-01`);
    const slash = rendered.lastIndexOf("/");
    const parent = slash <= 0 ? "" : rendered.slice(0, slash);
    if (parent === "") {
        throw new Error(
            "daily notes are at the notebook root; cannot aggregate into a parent document"
        );
    }
    return parent;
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
 * suffix). SQL rows can repeat, and two documents can carry the same daily
 * date; the result is deduplicated by document id and by date, choosing the
 * lexicographically smallest document id (kernel ids are time ordered) so the
 * choice is deterministic across windows and reruns.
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

    const candidates: MonthDailyNote[] = [];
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
        candidates.push({ docId: row.id, date, hpath: row.hpath ?? "" });
    }

    candidates.sort((a, b) => {
        const byDate = compareDates(a.date, b.date);
        if (byDate !== 0) {
            return byDate;
        }
        if (a.docId === b.docId) {
            return 0;
        }
        return a.docId < b.docId ? -1 : 1;
    });

    const seenDocs = new Set<string>();
    const seenDates = new Set<string>();
    const notes: MonthDailyNote[] = [];
    for (const candidate of candidates) {
        if (seenDocs.has(candidate.docId) || seenDates.has(candidate.date)) {
            continue;
        }
        seenDocs.add(candidate.docId);
        seenDates.add(candidate.date);
        notes.push(candidate);
    }
    return notes;
}

/**
 * In-flight ensure/update operations keyed by notebook and month. Used when
 * the Web Locks API is unavailable (jsdom, older webviews) so two protyle
 * loads in one window still cannot create duplicate documents or interleave
 * delete/append on the same managed section.
 */
const ensureInFlight = new Map<string, Promise<string>>();
const updateChains = new Map<string, Promise<unknown>>();

/**
 * Returns the monthly aggregate document for `month` — the parent document of
 * that month's daily notes (e.g. `/daily note/2026/12`) — creating it at the
 * derived parent path when missing. No `YYYY-MM` child document is created.
 *
 * Cross-window safety uses three layers:
 * 1. a named Web Lock (when available) serializes ensure across windows;
 * 2. a storage marker (`daily-todo-month-doc:<notebook>:<month>`) caches the
 *    document id, verified with `getHPathByID` and cleared when stale;
 * 3. inside the lock, `getIDsByHPath` is consulted before the non-idempotent
 *    `createDocWithMd`, and a reused document is backfilled with
 *    `custom-todo-month-note` when that attribute is missing.
 */
export function ensureMonthNote(notebook: string, month: string): Promise<string> {
    assertMonth(month);
    const locks = getLockManager();
    if (locks !== null) {
        return locks.request(monthLockName("ensure", notebook, month), () =>
            ensureMonthNoteLocked(notebook, month)
        );
    }

    const key = monthKey(notebook, month);
    const pending = ensureInFlight.get(key);
    if (pending !== undefined) {
        return pending;
    }
    const tracked = ensureMonthNoteLocked(notebook, month).finally(() => {
        ensureInFlight.delete(key);
    });
    ensureInFlight.set(key, tracked);
    return tracked;
}

async function ensureMonthNoteLocked(notebook: string, month: string): Promise<string> {
    // Resolve the current parent target BEFORE trusting the marker. A marker
    // written by an older build may point at a legacy `YYYY-MM` child
    // document; accepting it would keep the aggregate in that obsolete document
    // forever.
    const conf = await getNotebookConf(notebook);
    const template = conf.conf.dailyNoteSavePath ?? "";
    if (!template.trim()) {
        throw new DailyNoteConfigError("daily note save path is empty");
    }
    const path = monthNotePath(template, month);

    const marker = readMonthDocMarker(notebook, month);
    if (marker !== null) {
        // Do NOT verify with getBlockAttrs: on SiYuan 3.8.3 a missing block id
        // returns code 0 with empty data, which would keep a deleted monthly
        // note's marker alive forever. getHPathByID rejects (code -1) for a
        // missing document, so it genuinely distinguishes existence.
        let matches = false;
        try {
            const hpath = await getHPathByID(marker);
            matches = typeof hpath === "string" && normalizeHPath(hpath) === path;
        } catch {
            matches = false;
        }
        if (matches) {
            return marker;
        }
        // Never delete the old document; just stop targeting it.
        clearMonthDocMarker(notebook, month);
    }

    const existing = await getIDsByHPath(notebook, path);
    if (existing.length > 0) {
        const docId = existing[0];
        const attrs = await getBlockAttrs(docId);
        if (attrs[MONTH_NOTE_ATTR] === undefined) {
            await setBlockAttrs(docId, { [MONTH_NOTE_ATTR]: month });
        }
        return docId;
    }

    const docId = await createDocWithMd(notebook, path, "");
    await setBlockAttrs(docId, { [MONTH_NOTE_ATTR]: month });
    writeMonthDocMarker(notebook, month, docId);
    return docId;
}

/**
 * Enumerates the tagged managed blocks of `docId` with immediate kernel APIs.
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
        managed.push({
            id: child.id,
            type: String(child.type ?? ""),
            sectionMonth,
            day,
            docId: attrs[MONTH_DOC_ATTR] ?? null
        });
    }
    return managed;
}

/**
 * Strict idempotence check. The managed section is unchanged only when:
 * - the expected section blocks for this month are present and nothing else
 *   is tagged as a section: one heading (type `h`) for a non-empty month, or
 *   the heading plus the empty-state paragraph (type `p`) for an empty month;
 * - every expected date has exactly one tagged heading and one tagged
 *   `query_embed`, and the embed carries the expected daily document id;
 * - there are no extra tagged day blocks or duplicates.
 *
 * Comparing only the date set is not enough: a deleted embed or a recreated
 * daily note (new document id under the same date) must trigger a rebuild.
 */
function sectionStateMatches(
    managed: ManagedBlock[],
    month: string,
    notes: MonthDailyNote[]
): boolean {
    const sections = managed.filter((block) => block.sectionMonth !== null);
    // An empty month is represented by the section heading AND the
    // empty-state paragraph, both tagged with the section attribute.
    const expectedSections = notes.length === 0 ? 2 : 1;
    if (sections.length !== expectedSections) {
        return false;
    }
    if (sections.some((block) => block.sectionMonth !== month || block.day !== null)) {
        return false;
    }
    if (notes.length === 0) {
        // Exactly one heading and one empty-state paragraph, no day blocks.
        const headings = sections.filter((block) => block.type === "h").length;
        const paragraphs = sections.filter((block) => block.type === "p").length;
        if (headings !== 1 || paragraphs !== 1) {
            return false;
        }
        return managed.every((block) => block.day === null);
    }

    // A converted/removed section heading must trigger a rebuild even if the
    // section attribute survived on a paragraph.
    if (sections[0].type !== "h") {
        return false;
    }

    const dayBlocks = managed.filter((block) => block.day !== null);
    if (dayBlocks.length !== notes.length * 2) {
        return false;
    }

    const byDate = new Map<string, { headings: number; embeds: Map<string, number> }>();
    for (const block of dayBlocks) {
        if (block.sectionMonth !== null) {
            return false;
        }
        const date = block.day as string;
        let bucket = byDate.get(date);
        if (bucket === undefined) {
            bucket = { headings: 0, embeds: new Map() };
            byDate.set(date, bucket);
        }
        if (block.type === "h") {
            if (block.docId !== null) {
                return false;
            }
            bucket.headings += 1;
        } else if (block.type === "query_embed") {
            if (block.docId === null) {
                return false;
            }
            bucket.embeds.set(block.docId, (bucket.embeds.get(block.docId) ?? 0) + 1);
        } else {
            return false;
        }
    }

    if (byDate.size !== notes.length) {
        return false;
    }
    return notes.every((note) => {
        const bucket = byDate.get(note.date);
        if (bucket === undefined) {
            return false;
        }
        return (
            bucket.headings === 1 &&
            bucket.embeds.size === 1 &&
            bucket.embeds.get(note.docId) === 1
        );
    });
}

function isTaggedAttrs(attrs: Record<string, string>): boolean {
    return attrs[MONTH_SECTION_ATTR] !== undefined || attrs[MONTH_DAY_ATTR] !== undefined;
}

/**
 * Moves untagged descendants of a managed block to the document root so that
 * deleting the block cannot cascade-delete user content. Tagged descendants
 * are themselves managed; their untagged children are preserved recursively.
 * Any failed move aborts the whole rebuild before a single delete.
 */
async function preserveUntaggedDescendants(docId: string, blockId: string): Promise<void> {
    const children = await getChildBlocks(blockId);
    for (const child of children) {
        const attrs = await getBlockAttrs(child.id);
        if (isTaggedAttrs(attrs)) {
            await preserveUntaggedDescendants(docId, child.id);
            continue;
        }
        try {
            await moveBlock(child.id, docId);
        } catch (error) {
            throw new Error(
                `failed to preserve child ${child.id} of managed block ${blockId}: ${String(error)}`
            );
        }
    }
}

/**
 * Ensures the monthly aggregate parent document exists and reconciles its
 * managed section with the month's daily notes.
 *
 * The managed section lives at the end of the parent document: a section
 * heading (tagged `custom-todo-month-section`), then a `### YYYY-MM-DD`
 * heading plus a whole-document embed per daily note. Both heading and embed
 * carry `custom-todo-month-day`; the embed also carries
 * `custom-todo-month-doc` with the daily document id, which makes the
 * unchanged check strict. All other user content is left untouched.
 *
 * Idempotent by design: when the managed state matches the month's daily
 * notes exactly, nothing is written. This matters because the parent document
 * is updated whenever it is opened; a needless delete/append would generate
 * transactions on every open.
 *
 * Cross-window calls for the same notebook and month are serialized with a
 * named Web Lock (in-flight promise chain fallback) so two protyle loads
 * cannot delete and append the same managed blocks at once.
 */
export function updateMonthNote(
    notebook: string,
    month: string,
    monthDocId?: string
): Promise<string> {
    assertMonth(month);
    const locks = getLockManager();
    if (locks !== null) {
        return locks.request(monthLockName("update", notebook, month), () =>
            updateMonthNoteInner(notebook, month, monthDocId)
        );
    }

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

    if (sectionStateMatches(managed, month, notes)) {
        return docId;
    }

    // Preserve every untagged descendant first; aborting here leaves the old
    // section and all user content intact.
    for (const block of managed) {
        await preserveUntaggedDescendants(docId, block.id);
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
        await setBlockAttrs(embedId, {
            [MONTH_DAY_ATTR]: note.date,
            [MONTH_DOC_ATTR]: note.docId
        });
    }
    return docId;
}

/**
 * Detects whether the loaded document is the monthly aggregate document and
 * returns its month.
 *
 * The parent document is tagged `custom-todo-month-note` when a daily note of
 * that month is opened (the asynchronous update) or when the `openMonthNote`
 * command runs. That attribute is the only identification mechanism: there is
 * no path/basename guessing, because `protyle.path` is the notebook-relative
 * storage path and the parent document is an ordinary existing document.
 */
export async function getMonthNoteInfo(
    protyle: IProtyle,
    _notebook: string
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
    return null;
}
