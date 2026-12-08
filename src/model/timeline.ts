import { compareDates, type DateStr } from "@/model/dates";
import { sortTasks, type Task } from "@/model/tasks";

export interface TimelineDayGroup {
    date: DateStr;
    tasks: Task[];
}

export function groupTasksByDay(tasks: Task[]): TimelineDayGroup[] {
    const days = new Map<DateStr, Task[]>();
    for (const task of tasks) {
        const bucket = days.get(task.start);
        if (bucket === undefined) {
            days.set(task.start, [task]);
        } else {
            bucket.push(task);
        }
    }
    return [...days.entries()]
        .sort(([a], [b]) => compareDates(b, a))
        .map(([date, dayTasks]) => ({ date, tasks: sortTasks(dayTasks) }));
}

export interface TimelineRow {
    ltr: boolean;
    days: TimelineDayGroup[];
}

export function buildTimelineRows(days: TimelineDayGroup[]): TimelineRow[] {
    if (days.length === 0) {
        return [];
    }
    const rowCount = Math.min(4, Math.max(1, Math.ceil(days.length / 5)));
    const perRow = Math.max(1, Math.min(6, Math.ceil(days.length / rowCount)));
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

export function groupTasksByYear(tasks: Task[]): TimelineYearGroup[] {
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
