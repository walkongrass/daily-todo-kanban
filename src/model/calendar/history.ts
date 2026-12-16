import { SQL_ROW_LIMIT, sql } from "@/api";
import {
    formatMonthDayLabel,
    formatWeekdayShort,
    formatYearMonthDayLabel
} from "@/i18n";
import { isMeetingConfigured, type CalendarConfig } from "@/model/calendar/config";
import { parseMeetingAttrs, readMeetingHasConclusion } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import { isDateStr } from "@/model/dates";

/** History lists 20 meetings per page; the next page is read on demand. */
export const HISTORY_PAGE_SIZE = 20;

/** Bounded concurrency for reading conclusion state, one call per meeting. */
const STATUS_CONCURRENCY = 8;

/** One past meeting found in the diary index (list fields only). */
export interface HistoryMeeting {
    blockId: string;
    event: MeetingEvent;
}

/** One row of the SQL attribute index used to build the history list. */
export interface HistoryAttrRow {
    block_id: string;
    name: string;
    value: string;
}

export interface HistoryDateGroup {
    date: string;
    items: HistoryMeeting[];
}

/** Attributes the list renders; everything else stays out of the index query. */
const HISTORY_ATTR_NAMES = [
    "custom-calendar-account",
    "custom-calendar-calendar",
    "custom-calendar-uid",
    "custom-calendar-date",
    "custom-calendar-start",
    "custom-calendar-end",
    "custom-calendar-title",
    "custom-calendar-status",
    "custom-calendar-allday"
] as const;

function quoteSql(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

/**
 * SQL for the history index: every callout in the daily-note notebook that
 * carries a `custom-calendar-uid` attribute, reading only the list fields.
 * The notebook comes from settings and is escaped; every other value is a
 * constant. Callers must keep `LIMIT` explicit (kernel SQL_ROW_LIMIT).
 */
export function historyIndexSql(notebook: string): string {
    const box = quoteSql(notebook);
    const names = HISTORY_ATTR_NAMES.map(quoteSql).join(",");
    return (
        `SELECT a.block_id AS block_id, a.name AS name, a.value AS value ` +
        `FROM attributes a JOIN blocks b ON b.id = a.block_id ` +
        `WHERE b.box = ${box} AND b.type = 'callout' AND a.name IN (${names}) ` +
        `AND a.block_id IN (SELECT block_id FROM attributes ` +
        `WHERE name = 'custom-calendar-uid' AND value <> '' AND box = ${box}) ` +
        `LIMIT ${SQL_ROW_LIMIT};`
    );
}

/**
 * History order: date descending, then start ascending inside one day, then
 * end ascending; the block id breaks remaining ties so paging is stable.
 */
export function compareHistoryMeetings(left: HistoryMeeting, right: HistoryMeeting): number {
    const byDate = right.event.date.localeCompare(left.event.date);
    if (byDate !== 0) {
        return byDate;
    }
    const byStart = left.event.start.localeCompare(right.event.start);
    if (byStart !== 0) {
        return byStart;
    }
    const byEnd = left.event.end.localeCompare(right.event.end);
    if (byEnd !== 0) {
        return byEnd;
    }
    return left.blockId.localeCompare(right.blockId);
}

/**
 * Turns the raw attribute rows into the sorted history index: only meetings
 * before `today` (today stays in the board's today section), only accounts
 * that are enabled with the calendar still selected, and only entries with a
 * valid date. Pure, so the SQL rows can come from the kernel or a fixture.
 */
export function buildHistoryMeetings(
    rows: HistoryAttrRow[],
    config: CalendarConfig,
    today: string
): HistoryMeeting[] {
    const grouped = new Map<string, Record<string, string>>();
    for (const row of rows) {
        if (typeof row?.block_id !== "string" || row.block_id === "") {
            continue;
        }
        if (typeof row.name !== "string" || !row.name.startsWith("custom-calendar-")) {
            continue;
        }
        const attrs = grouped.get(row.block_id) ?? {};
        attrs[row.name] = typeof row.value === "string" ? row.value : "";
        grouped.set(row.block_id, attrs);
    }
    const meetings: HistoryMeeting[] = [];
    for (const [blockId, attrs] of grouped) {
        const event = parseMeetingAttrs(blockId, "", attrs);
        if (event === null) {
            continue;
        }
        if (!isDateStr(event.date) || event.date >= today) {
            continue;
        }
        if (!isMeetingConfigured(event, config)) {
            continue;
        }
        meetings.push({ blockId, event });
    }
    meetings.sort(compareHistoryMeetings);
    return meetings;
}

/**
 * Reads the history index on demand (opening the panel only — never on board
 * open or sync). One SQL query; statuses are read separately per page.
 */
export async function loadHistoryMeetings(
    notebook: string,
    config: CalendarConfig,
    today: string
): Promise<HistoryMeeting[]> {
    const rows = await sql<HistoryAttrRow>(historyIndexSql(notebook));
    return buildHistoryMeetings(rows, config, today);
}

/** Title keyword search over the whole index, case-insensitive. */
export function filterHistoryMeetings(
    entries: HistoryMeeting[],
    query: string
): HistoryMeeting[] {
    const needle = query.trim().toLowerCase();
    if (needle === "") {
        return entries;
    }
    return entries.filter((entry) => entry.event.title.toLowerCase().includes(needle));
}

/** Groups consecutive entries by their date, preserving the sorted order. */
export function groupHistoryByDate(entries: HistoryMeeting[]): HistoryDateGroup[] {
    const groups: HistoryDateGroup[] = [];
    for (const entry of entries) {
        const last = groups[groups.length - 1];
        if (last !== undefined && last.date === entry.event.date) {
            last.items.push(entry);
        } else {
            groups.push({ date: entry.event.date, items: [entry] });
        }
    }
    return groups;
}

/**
 * Date group heading: `12月14日 周一`, with the year added when the group is
 * not in `today`'s year (`2025年12月31日 周三`).
 */
export function historyDayLabel(date: string, today: string): string {
    const base =
        date.slice(0, 4) === today.slice(0, 4)
            ? formatMonthDayLabel(date)
            : formatYearMonthDayLabel(date);
    const weekday = formatWeekdayShort(date);
    return weekday === "" ? base : `${base} ${weekday}`;
}

/** Badge copy key: calendar status wins over the conclusion state. */
export function historyStatusKey(meeting: HistoryMeeting, hasConclusion: boolean): string {
    if (meeting.event.status === "removed") {
        return "meetingRemoved";
    }
    if (meeting.event.status === "cancelled") {
        return "meetingCancelled";
    }
    return hasConclusion ? "meetingRecorded" : "meetingPending";
}

async function mapLimit<T, R>(
    items: T[],
    limit: number,
    fn: (item: T) => Promise<R>
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        for (;;) {
            const index = next;
            next += 1;
            if (index >= items.length) {
                return;
            }
            results[index] = await fn(items[index]);
        }
    });
    await Promise.all(workers);
    return results;
}

/**
 * Reads whether each of the given callouts has a conclusion, through the
 * same rule as the meeting detail (marked title block, action items and
 * tasks are not conclusions). Only the panel's current page is passed here.
 */
export async function readHistoryStatuses(
    blockIds: string[]
): Promise<Record<string, boolean>> {
    const results = await mapLimit(blockIds, STATUS_CONCURRENCY, async (blockId) => ({
        blockId,
        hasConclusion: await readMeetingHasConclusion(blockId)
    }));
    const statuses: Record<string, boolean> = {};
    for (const result of results) {
        statuses[result.blockId] = result.hasConclusion;
    }
    return statuses;
}
