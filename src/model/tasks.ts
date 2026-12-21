import { batchSetBlockAttrs, getChildBlocks, sql, SQL_ROW_LIMIT, type BlockRow } from "@/api";
import {
    compareDates,
    coversDate,
    dailyNoteAttrToDate,
    isDateStr,
    isOverdueRange,
    weekRange,
    type DateStr
} from "@/model/dates";
import { unescapeBlockMarkdownLine } from "@/model/markdown";
import { readDescriptionFromBlocks } from "@/model/markdownText";
import { taskTreeCte } from "@/model/taskTree";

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
    progress: number;
    description: string;
    /** One-shot reminder time `YYYY-MM-DD HH:mm` (local); absent when unset. */
    remind?: string;
    /** Whether the reminder has already fired (`custom-todo-remind-sent=1`). */
    remindSent?: boolean;
    /** Reminder stamp the user has already seen (`custom-todo-remind-ack`). */
    remindAck?: string;
    /** Meeting callout this task was converted from (`custom-todo-meeting`). */
    meetingId?: string;
    /** Explicit completion stamp `YYYY-MM-DD HH:mm` (local); absent when unset. */
    doneAt?: string;
    /** Private task (`custom-todo-private=1`, spec 1.6.0 §3.1); absent when not private. */
    private?: boolean;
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

/** A reminder stamp is a valid local `YYYY-MM-DD HH:mm`. */
export function isReminderStamp(value: string): boolean {
    const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/.exec(value);
    if (match === null) {
        return false;
    }
    const hour = Number(match[2]);
    const minute = Number(match[3]);
    return isDateStr(match[1]) && hour < 24 && minute < 60;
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
        // Titles are stored with line-leading block markers escaped (see
        // `model/markdown`); restore the text the user typed.
        title: unescapeBlockMarkdownLine(firstLine.slice(match[0].length).trim()),
        marker: match[1] === " " ? " " : "x"
    };
}

/** `done` is the only status projected as a checked checkbox. */
export function statusToMarker(status: TaskStatus): " " | "x" {
    return status === "done" ? "x" : " ";
}

/**
 * Parses the stored progress attribute. Only a plain integer between 0 and
 * 100 is valid; a missing attribute is zero without a repair, while any
 * invalid value is repaired to zero. `canonical` is the string form that
 * should be written back when it differs from the raw value (leading zeros
 * included).
 */
function parseProgress(raw: string | undefined): { value: number; canonical?: string } {
    if (raw === undefined) {
        return { value: 0 };
    }
    if (/^\d+$/.test(raw)) {
        const value = Number(raw);
        if (value <= 100) {
            return { value, canonical: String(value) };
        }
    }
    return { value: 0, canonical: "0" };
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
    description?: string;
}): { task: Task; attrWrites: Record<string, string | null> } | null {
    const { block, attrs, docDate, logCount = 0, description = "" } = input;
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
    let reopenedFromDone = false;
    if (parsed.marker === "x" && status !== "done") {
        status = "done";
        statusWrite = status;
    } else if (parsed.marker === " " && status === "done") {
        status = "todo";
        statusWrite = status;
        reopenedFromDone = true;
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

    // Progress is a 0-100 integer. Missing means zero (not written); invalid
    // values are repaired. A done task always projects 100, and reopening a
    // done task via its checkbox resets progress to 0.
    const rawProgress = attrs["custom-todo-progress"];
    let progress: number;
    let progressWrite: string | undefined;
    if (status === "done") {
        progress = 100;
        if (rawProgress !== "100") {
            progressWrite = "100";
        }
    } else if (reopenedFromDone) {
        progress = 0;
        if (rawProgress !== "0") {
            progressWrite = "0";
        }
    } else {
        const parsedProgress = parseProgress(rawProgress);
        progress = parsedProgress.value;
        if (parsedProgress.canonical !== undefined && parsedProgress.canonical !== rawProgress) {
            progressWrite = parsedProgress.canonical;
        }
    }
    if (progressWrite !== undefined) {
        attrWrites["custom-todo-progress"] = progressWrite;
    }

    // Reminder is a one-shot `YYYY-MM-DD HH:mm`; invalid stamps are cleared.
    // The sent flag only makes sense together with a reminder.
    const rawRemind = attrs["custom-todo-remind"] ?? "";
    let remind = "";
    if (rawRemind !== "") {
        if (isReminderStamp(rawRemind)) {
            remind = rawRemind;
        } else {
            attrWrites["custom-todo-remind"] = null;
        }
    }
    const rawRemindSent = attrs["custom-todo-remind-sent"] ?? "";
    let remindSent = rawRemindSent === "1";
    if (remind === "") {
        if (rawRemindSent !== "") {
            attrWrites["custom-todo-remind-sent"] = null;
        }
        remindSent = false;
    }

    // Acknowledgment stamp: which reminder stamp the user has already seen.
    // It stays valid after the reminder is cleared (harmless, and re-setting
    // the same stamp keeps it read only until the stamp changes).
    const rawAck = attrs["custom-todo-remind-ack"] ?? "";
    let remindAck = "";
    if (rawAck !== "") {
        if (isReminderStamp(rawAck)) {
            remindAck = rawAck;
        } else {
            attrWrites["custom-todo-remind-ack"] = null;
        }
    }

    // Completion stamp: only meaningful on a done task. A malformed or stale
    // value (non-done task, e.g. unchecked directly in the note) is ignored
    // and repaired away; a missing stamp is left untouched (legacy tasks fall
    // back to `end` in the view, without migration).
    const rawDoneAt = attrs["custom-todo-done-at"] ?? "";
    let doneAt = "";
    if (rawDoneAt !== "") {
        if (status === "done" && isReminderStamp(rawDoneAt)) {
            doneAt = rawDoneAt;
        } else {
            attrWrites["custom-todo-done-at"] = null;
        }
    }

    const meetingId = attrs["custom-todo-meeting"] ?? "";
    // Private mark (spec 1.6.0 §3.1): only the exact value "1" marks a task private; any other
    // value is simply not private (unknown values are neither repaired nor deleted).
    const isPrivate = attrs["custom-todo-private"] === "1";
    const task: Task = {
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
        marker: parsed.marker,
        progress,
        description,
        ...(meetingId !== "" ? { meetingId } : {}),
        ...(doneAt !== "" ? { doneAt } : {}),
        ...(isPrivate ? { private: true } : {})
    };
    if (remind !== "") {
        task.remind = remind;
    }
    if (remindSent) {
        task.remindSent = true;
    }
    if (remindAck !== "") {
        task.remindAck = remindAck;
    }

    return { task, attrWrites };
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

export interface TaskMonthGroup {
    /** `YYYY-MM` derived from the tasks' start dates. */
    month: string;
    tasks: Task[];
}

/**
 * Groups tasks into month buckets by their start date. Groups are ordered
 * newest first; tasks inside a group keep the board's usual sort order.
 */
export function groupTasksByMonth(tasks: Task[]): TaskMonthGroup[] {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
        const month = task.start.slice(0, 7);
        const bucket = groups.get(month);
        if (bucket === undefined) {
            groups.set(month, [task]);
        } else {
            bucket.push(task);
        }
    }
    return [...groups.entries()]
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
        .map(([month, monthTasks]) => ({ month, tasks: sortTasks(monthTasks) }));
}

/** Display mode selectable per todo/doing column. */
export type ColumnViewMode = "flat" | "priority" | "start" | "due";

/** A display group inside a todo/doing column; labels are rendered by the UI. */
export type TaskColumnGroup =
    | { kind: "priority"; priority: Priority; tasks: Task[] }
    | { kind: "start"; date: DateStr; tasks: Task[] }
    | { kind: "due"; date: DateStr; tasks: Task[] }
    | { kind: "noDue"; tasks: Task[] };

const PRIORITY_ORDER: Priority[] = ["0", "1", "2"];

/** Groups by priority (P0→P2), hiding empty groups; each group keeps sortTasks order. */
export function groupTasksByPriority(tasks: Task[]): TaskColumnGroup[] {
    return PRIORITY_ORDER.map((priority) => ({
        kind: "priority" as const,
        priority,
        tasks: sortTasks(tasks.filter((task) => task.priority === priority))
    })).filter((group) => group.tasks.length > 0);
}

/** Groups by start date, ascending (past first); each group keeps sortTasks order. */
export function groupTasksByStartDate(tasks: Task[]): TaskColumnGroup[] {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
        const bucket = groups.get(task.start);
        if (bucket === undefined) {
            groups.set(task.start, [task]);
        } else {
            bucket.push(task);
        }
    }
    return [...groups.entries()]
        .sort(([left], [right]) => compareDates(left as DateStr, right as DateStr))
        .map(([date, groupTasks]) => ({
            kind: "start" as const,
            date: date as DateStr,
            tasks: sortTasks(groupTasks)
        }));
}

/**
 * Groups by due date, ascending, with tasks that have no due date in a final
 * `noDue` group (never hidden); each group keeps sortTasks order.
 */
export function groupTasksByDueDate(tasks: Task[]): TaskColumnGroup[] {
    const groups = new Map<string, Task[]>();
    const noDue: Task[] = [];
    for (const task of tasks) {
        if (task.end === "") {
            noDue.push(task);
            continue;
        }
        const bucket = groups.get(task.end);
        if (bucket === undefined) {
            groups.set(task.end, [task]);
        } else {
            bucket.push(task);
        }
    }
    const dated: TaskColumnGroup[] = [...groups.entries()]
        .sort(([left], [right]) => compareDates(left as DateStr, right as DateStr))
        .map(([date, groupTasks]) => ({
            kind: "due" as const,
            date: date as DateStr,
            tasks: sortTasks(groupTasks)
        }));
    return noDue.length === 0
        ? dated
        : [...dated, { kind: "noDue" as const, tasks: sortTasks(noDue) }];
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

interface TaskIdRow {
    id: string;
}

interface AttrRow {
    block_id: string;
    name: string;
    value: string;
}

interface LogCountRow {
    task_id: string;
    count: number;
}

interface DescRow {
    task_id: string;
    id?: string;
    type: string;
    markdown: string;
    seq?: string | null;
}

function descSeq(row: DescRow): number | null {
    const raw = row.seq ?? "";
    if (!/^\d+$/.test(raw)) {
        return null;
    }
    const value = Number(raw);
    return value > 0 ? value : null;
}

/**
 * Orders one task's description blocks. New descriptions carry an explicit
 * `custom-todo-desc-seq` (1..n) because SQL `created` only has second
 * precision and SQL tie order is arbitrary; a legacy single block needs no
 * ordering, and a pre-seq multi-block description falls back to the document
 * order of the immediate child list.
 */
async function orderDescriptionRows(
    taskId: string,
    rows: DescRow[]
): Promise<{ type: string; markdown: string }[]> {
    const toBlock = (row: DescRow) => ({ type: row.type, markdown: row.markdown });
    const seqs = rows.map(descSeq);
    if (seqs.every((value): value is number => value !== null)) {
        if (new Set(seqs).size === rows.length) {
            return rows
                .map((row, index) => ({ row, seq: seqs[index] }))
                .sort((left, right) => left.seq - right.seq)
                .map(({ row }) => toBlock(row));
        }
    }
    if (rows.length === 1) {
        return [toBlock(rows[0])];
    }
    try {
        const children = await getChildBlocks(taskId);
        const position = new Map(children.map((child, index) => [child.id, index]));
        return rows
            .map((row, index) => ({
                row,
                index,
                order: row.id !== undefined ? position.get(row.id) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER
            }))
            .sort((left, right) => left.order - right.order || left.index - right.index)
            .map(({ row }) => toBlock(row));
    } catch {
        return rows.map(toBlock);
    }
}

function quoteSql(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

function quoteSqlList(values: string[]): string {
    return values.map(quoteSql).join(",");
}

/**
 * Loads every managed task in `notebook`: blocks carrying `custom-todo=1`.
 *
 * Validation is done in memory because SQL reads cannot see recent writes
 * immediately (index lag). Blocks that are not task list items, or whose root
 * document is not a daily note, are not tasks and are never touched; the
 * remaining blocks are normalized (repairing stale attributes), and all
 * repairs are persisted with one batch call.
 */
export async function loadTasks(notebook: string): Promise<Task[]> {
    const taskRows = await sql<TaskIdRow>(
        `SELECT a.block_id AS id FROM attributes a JOIN blocks b ON b.id = a.block_id ` +
            `WHERE a.name = 'custom-todo' AND a.value = '1' AND b.box = ${quoteSql(notebook)} ` +
            `LIMIT ${SQL_ROW_LIMIT};`
    );
    const taskIds = taskRows.map((row) => row.id);
    if (taskIds.length === 0) {
        return [];
    }

    const blocks = await sql<BlockRow>(
        `SELECT id, parent_id, root_id, box, path, type, content, markdown, created ` +
            `FROM blocks WHERE id IN (${quoteSqlList(taskIds)}) LIMIT ${SQL_ROW_LIMIT};`
    );

    const taskIdSet = new Set(taskIds);
    const rootIds = [...new Set(blocks.map((block) => block.root_id))];
    const attrRows = await sql<AttrRow>(
        `SELECT block_id, name, value FROM attributes ` +
            `WHERE block_id IN (${quoteSqlList([...taskIds, ...rootIds])}) ` +
            `AND (name LIKE 'custom-todo%' OR name LIKE 'custom-dailynote-%') ` +
            `LIMIT ${SQL_ROW_LIMIT};`
    );

    const taskAttrs = new Map<string, Record<string, string>>();
    const docDates = new Map<string, DateStr>();
    for (const row of attrRows) {
        if (taskIdSet.has(row.block_id) && row.name.startsWith("custom-todo")) {
            const attrs = taskAttrs.get(row.block_id) ?? {};
            attrs[row.name] = row.value;
            taskAttrs.set(row.block_id, attrs);
        } else if (row.name.startsWith("custom-dailynote-")) {
            const docDate = dailyNoteAttrToDate(row.name, row.value);
            if (docDate !== null && !docDates.has(row.block_id)) {
                docDates.set(row.block_id, docDate);
            }
        }
    }

    // Rows are attributed through the recursive parent_id tree (see
    // taskTreeCte): a heading block owns the sibling blocks after it in the
    // SQL index, so their parent_id is the heading id rather than the task id.
    const tree = taskTreeCte(taskIds);
    const logRows = await sql<LogCountRow>(
        tree +
            `SELECT sub.task_id AS task_id, COUNT(*) AS count ` +
            `FROM sub JOIN blocks b ON b.id = sub.block_id ` +
            `WHERE b.id IN (SELECT block_id FROM attributes WHERE name = 'custom-todo-log' AND value = '1') ` +
            `GROUP BY sub.task_id LIMIT ${SQL_ROW_LIMIT};`
    );
    const logCounts = new Map(logRows.map((row) => [row.task_id, Number(row.count)]));

    // Description blocks are child blocks marked custom-todo-desc=1. A legacy
    // description is one escaped paragraph (unescaped again for display); a
    // new description is several Markdown blocks joined with blank lines.
    const descRows = await sql<DescRow>(
        tree +
            `SELECT sub.task_id AS task_id, b.id AS id, b.type AS type, b.markdown AS markdown, ` +
            `(SELECT a.value FROM attributes a ` +
            `WHERE a.block_id=b.id AND a.name='custom-todo-desc-seq') AS seq ` +
            `FROM sub JOIN blocks b ON b.id = sub.block_id ` +
            `WHERE b.id IN (SELECT block_id FROM attributes WHERE name = 'custom-todo-desc' AND value = '1') ` +
            `ORDER BY b.created LIMIT ${SQL_ROW_LIMIT};`
    );
    const descGroups = new Map<string, DescRow[]>();
    for (const row of descRows) {
        const bucket = descGroups.get(row.task_id);
        if (bucket === undefined) {
            descGroups.set(row.task_id, [row]);
        } else {
            bucket.push(row);
        }
    }
    const descriptions = new Map<string, string>();
    for (const [taskId, rows] of descGroups) {
        descriptions.set(
            taskId,
            readDescriptionFromBlocks(await orderDescriptionRows(taskId, rows))
        );
    }

    const tasks: Task[] = [];
    const writes: { id: string; attrs: Record<string, string | null> }[] = [];
    for (const block of blocks) {
        if (block.type !== "i") {
            console.warn(
                `[daily-todo] skipping block ${block.id}: not a task list item (type=${block.type})`
            );
            continue;
        }
        const docDate = docDates.get(block.root_id);
        if (docDate === undefined) {
            continue;
        }
        const normalized = normalizeTask({
            block,
            attrs: taskAttrs.get(block.id) ?? {},
            docDate,
            logCount: logCounts.get(block.id) ?? 0,
            description: descriptions.get(block.id) ?? ""
        });
        if (normalized === null) {
            continue;
        }
        tasks.push(normalized.task);
        if (Object.keys(normalized.attrWrites).length > 0) {
            writes.push({ id: block.id, attrs: normalized.attrWrites });
        }
    }

    if (writes.length > 0) {
        await batchSetBlockAttrs(writes);
    }

    return sortTasks(tasks);
}
