import type { StoredMeeting } from "@/model/calendar/meetings";
import { compareDates, type DateStr } from "@/model/dates";
import { sortTasks, type Task } from "@/model/tasks";

export interface TimelineDayGroup {
    date: DateStr;
    /** Meetings first on screen; all-day before timed, then by start. */
    meetings: StoredMeeting[];
    tasks: Task[];
}

/** All-day meetings first, then ascending start time. */
function byAllDayThenStart(left: StoredMeeting, right: StoredMeeting): number {
    if (left.event.allDay !== right.event.allDay) {
        return left.event.allDay ? -1 : 1;
    }
    return left.event.start.localeCompare(right.event.start);
}

export function groupTasksByDay(tasks: Task[]): TimelineDayGroup[] {
    return buildTimelineDays(tasks, []);
}

/**
 * Inserts an empty day group for `date` when the list has no group for it,
 * keeping the existing newest-first date order. Used so "today" always has a
 * node on the timeline even when it has neither tasks nor meetings.
 */
export function withEmptyDay(
    days: TimelineDayGroup[],
    date?: DateStr
): TimelineDayGroup[] {
    if (date === undefined || days.some((day) => day.date === date)) {
        return days;
    }
    const empty: TimelineDayGroup = { date, meetings: [], tasks: [] };
    const result = [...days];
    // Newest first: insert before the first group that is older than `date`.
    const index = result.findIndex((day) => compareDates(day.date, date) < 0);
    if (index < 0) {
        result.push(empty);
    } else {
        result.splice(index, 0, empty);
    }
    return result;
}

/**
 * Day groups from the union of task start dates and meeting dates (newest
 * first). When `ensureDate` is given and no group falls on that date, an
 * empty group is inserted at its date-ordered position (e.g. today).
 */
export function buildTimelineDays(
    tasks: Task[],
    meetings: StoredMeeting[],
    ensureDate?: DateStr
): TimelineDayGroup[] {
    const days = new Map<DateStr, { tasks: Task[]; meetings: StoredMeeting[] }>();
    const bucketFor = (date: DateStr) => {
        let bucket = days.get(date);
        if (bucket === undefined) {
            bucket = { tasks: [], meetings: [] };
            days.set(date, bucket);
        }
        return bucket;
    };
    for (const task of tasks) {
        bucketFor(task.start).tasks.push(task);
    }
    for (const meeting of meetings) {
        bucketFor(meeting.event.date as DateStr).meetings.push(meeting);
    }
    const groups = [...days.entries()]
        .sort(([a], [b]) => compareDates(b, a))
        .map(([date, bucket]) => ({
            date,
            meetings: [...bucket.meetings].sort(byAllDayThenStart),
            tasks: sortTasks(bucket.tasks)
        }));
    return withEmptyDay(groups, ensureDate);
}

export interface TimelineRow {
    ltr: boolean;
    days: TimelineDayGroup[];
}

/** Narrowest usable node column; rows wrap instead of squeezing below this. */
export const TIMELINE_NODE_MIN_WIDTH = 140;
/** Horizontal gap between node columns (mirrors .timeline-row-inner gap). */
export const TIMELINE_NODE_GAP = 18;
/** Horizontal padding on each side of .timeline-scroll. */
export const TIMELINE_SCROLL_PADDING_X = 28;
export const TIMELINE_MAX_PER_ROW = 6;

/**
 * How many nodes fit side by side in the canvas content width while keeping
 * each node at least TIMELINE_NODE_MIN_WIDTH wide with TIMELINE_NODE_GAP
 * between neighbours. An unknown width (null / NaN) keeps the default
 * packing; a measured width too small for even one node yields 1 so cards
 * never overlap.
 */
export function timelineFitPerRow(contentWidth: number | null): number {
    if (contentWidth === null || !Number.isFinite(contentWidth)) {
        return TIMELINE_MAX_PER_ROW;
    }
    if (contentWidth <= 0) {
        return 1;
    }
    const fit = Math.floor(
        (contentWidth + TIMELINE_NODE_GAP) / (TIMELINE_NODE_MIN_WIDTH + TIMELINE_NODE_GAP)
    );
    return Math.max(1, Math.min(TIMELINE_MAX_PER_ROW, fit));
}

export function buildTimelineRows(
    days: TimelineDayGroup[],
    maxDaysPerRow: number = TIMELINE_MAX_PER_ROW
): TimelineRow[] {
    if (days.length === 0) {
        return [];
    }
    const cap = Number.isFinite(maxDaysPerRow)
        ? Math.max(1, Math.min(TIMELINE_MAX_PER_ROW, Math.floor(maxDaysPerRow)))
        : TIMELINE_MAX_PER_ROW;
    const rowCount = Math.min(4, Math.max(1, Math.ceil(days.length / 5)));
    const perRow = Math.max(1, Math.min(cap, Math.ceil(days.length / rowCount)));
    const rows: TimelineRow[] = [];
    for (let index = 0; index < days.length; index += perRow) {
        rows.push({ ltr: rows.length % 2 === 0, days: days.slice(index, index + perRow) });
    }
    return rows;
}

export interface TimelineMonthBucket {
    month: string;
    count: number;
}

export interface TimelineYearGroup {
    year: string;
    count: number;
    months: TimelineMonthBucket[];
}

export function groupTasksByYear(
    tasks: Array<Pick<Task, "start">>
): TimelineYearGroup[] {
    const years = new Map<string, { count: number; months: Map<string, number> }>();
    for (const task of tasks) {
        const year = task.start.slice(0, 4);
        const month = task.start.slice(5, 7);
        let group = years.get(year);
        if (group === undefined) {
            group = { count: 0, months: new Map() };
            years.set(year, group);
        }
        group.count += 1;
        group.months.set(month, (group.months.get(month) ?? 0) + 1);
    }
    return [...years.entries()]
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
        .map(([year, group]) => ({
            year,
            count: group.count,
            months: [...group.months.entries()]
                .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
                .map(([month, count]) => ({ month, count }))
        }));
}

export const TIMELINE_EXTENSION = 30;
export const TIMELINE_ARROW_LENGTH = 26;
export const TIMELINE_EDGE_INSET = 20;
export const TIMELINE_YEAR_LABEL_OFFSET = 18;

export interface TimelineDot {
    x: number;
    y: number;
    date: DateStr;
}

export interface TimelineRowLayout {
    ltr: boolean;
    dots: TimelineDot[];
}

export interface TimelineYearNode {
    x: number;
    y: number;
    year: string;
    atStart: boolean;
    labelX: number;
}

export interface TimelineSpine {
    path: string;
    futureArrowPath: string;
    terminal: { x: number; y: number };
    yearNodes: TimelineYearNode[];
}

export function buildTimelineSpine(
    rows: TimelineRowLayout[],
    width: number
): TimelineSpine | null {
    const nonEmpty = rows.filter((row) => row.dots.length > 0);
    if (nonEmpty.length === 0) {
        return null;
    }

    const first = nonEmpty[0].dots[0];
    const startDir = nonEmpty[0].ltr ? -1 : 1;
    const startX = first.x + startDir * TIMELINE_EXTENSION;
    let path = `M ${startX} ${first.y} L ${first.x} ${first.y}`;

    nonEmpty.forEach((row, rowIndex) => {
        for (let index = 1; index < row.dots.length; index += 1) {
            path += ` L ${row.dots[index].x} ${row.dots[index].y}`;
        }
        if (rowIndex >= nonEmpty.length - 1) {
            return;
        }
        const end = row.dots[row.dots.length - 1];
        const next = nonEmpty[rowIndex + 1].dots[0];
        const edgeX = row.ltr ? width - TIMELINE_EDGE_INSET : TIMELINE_EDGE_INSET;
        const direction = row.ltr ? 1 : -1;
        const radius = 10;
        path += ` L ${edgeX - direction * radius} ${end.y}`;
        path += ` Q ${edgeX} ${end.y} ${edgeX} ${end.y + radius}`;
        path += ` L ${edgeX} ${next.y - radius}`;
        path += ` Q ${edgeX} ${next.y} ${edgeX - direction * radius} ${next.y}`;
        path += ` L ${next.x} ${next.y}`;
    });

    const lastRow = nonEmpty[nonEmpty.length - 1];
    const last = lastRow.dots[lastRow.dots.length - 1];
    const endX = last.x + (lastRow.ltr ? 1 : -1) * TIMELINE_EXTENSION;
    path += ` L ${endX} ${last.y}`;

    const ordered = nonEmpty.flatMap((row, rowIndex) =>
        row.dots.map((dot) => ({ dot, rowIndex }))
    );
    const yearNodes: TimelineYearNode[] = [];
    if (ordered[0].dot.date !== "") {
        yearNodes.push({
            x: startX,
            y: first.y,
            year: ordered[0].dot.date.slice(0, 4),
            atStart: true,
            labelX: startX + startDir * TIMELINE_YEAR_LABEL_OFFSET
        });
    }
    for (let index = 1; index < ordered.length; index += 1) {
        const previous = ordered[index - 1];
        const current = ordered[index];
        const previousYear = previous.dot.date.slice(0, 4);
        const currentYear = current.dot.date.slice(0, 4);
        if (previousYear === "" || currentYear === "" || previousYear === currentYear) {
            continue;
        }
        const row = nonEmpty[previous.rowIndex];
        const sameRow = previous.rowIndex === current.rowIndex;
        const x = sameRow
            ? (previous.dot.x + current.dot.x) / 2
            : (row.ltr ? width - TIMELINE_EDGE_INSET : TIMELINE_EDGE_INSET);
        yearNodes.push({
            x,
            y: (previous.dot.y + current.dot.y) / 2,
            year: currentYear,
            atStart: false,
            labelX: x
        });
    }

    return {
        path,
        futureArrowPath: `M ${startX} ${first.y} L ${startX + startDir * TIMELINE_ARROW_LENGTH} ${first.y}`,
        terminal: { x: endX, y: last.y },
        yearNodes
    };
}
