import { appendBlock, setBlockAttrs, sql, SQL_ROW_LIMIT } from "@/api";
import { nowStamp } from "@/model/dates";
import { TaskValidationError } from "@/model/errors";

export interface LogEntry {
    id: string;
    content: string;
    created: string;
}

/**
 * Formats one progress line as `<YYYY-MM-DD HH:mm> · <text>`.
 *
 * Progress is single-line markdown: surrounding whitespace is trimmed and
 * line breaks are folded into spaces so a pasted multi-line note cannot split
 * the paragraph. Text that is blank after normalization is a validation error.
 */
export function formatLogLine(now: Date, text: string): string {
    const singleLine = text.replace(/\r?\n/g, " ").trim();
    if (singleLine === "") {
        throw new TaskValidationError("Log text cannot be empty");
    }
    return `${nowStamp(now)} · ${singleLine}`;
}

interface LogRow {
    id: string;
    content: string;
    created: string;
}

/**
 * Loads a task's progress paragraphs, oldest first.
 *
 * Only direct children carrying `custom-todo-log=1` are returned; the SQL
 * index is the source of truth here (the detail view re-reads logs after a
 * write, once the index has caught up with the new block).
 */
export async function loadLogs(taskId: string): Promise<LogEntry[]> {
    const rows = await sql<LogRow>(
        `SELECT b.id, b.content, b.created FROM blocks b ` +
            `WHERE b.parent_id='${taskId}' ` +
            `AND b.id IN (SELECT block_id FROM attributes WHERE name='custom-todo-log' AND value='1') ` +
            `ORDER BY b.created ASC LIMIT ${SQL_ROW_LIMIT};`
    );
    return rows.map((row) => ({ id: row.id, content: row.content, created: row.created }));
}

/**
 * Appends a timestamped progress paragraph under the task and marks it.
 *
 * `appendBlock` returns only the new block id, so the returned entry's
 * `created` is empty until the block is read back through `loadLogs` (the
 * kernel's SQL index lags behind writes).
 */
export async function addLog(taskId: string, text: string, now?: Date): Promise<LogEntry> {
    const line = formatLogLine(now ?? new Date(), text);
    const id = await appendBlock(taskId, line);
    await setBlockAttrs(id, { "custom-todo-log": "1" });
    return { id, content: line, created: "" };
}
