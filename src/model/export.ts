import { formatPriorityLabel, t, tf } from "@/i18n";
import type { DateStr } from "@/model/dates";
import { nowStamp } from "@/model/dates";
import type { LogEntry } from "@/model/logs";
import { imageRefMarkdown } from "@/model/images";
import type { PriorityLabels } from "@/model/settings";
import { sortTasks } from "@/model/tasks";
import type { Task, TaskStatus } from "@/model/tasks";

export type ExportLogOrder = "desc" | "asc";

/** Range selection state shared by the export dialog and the builder. */
export interface ExportRange {
    mode: "all" | "range";
    startYear: string;
    /** Empty means January (start) or December (end). */
    startMonth: string;
    endYear: string;
    endMonth: string;
}

export interface ExportTaskGroup {
    date: DateStr;
    tasks: Task[];
}

/**
 * Start/end month keys (`YYYY-MM`) for a custom range, or null for all tasks.
 * An empty start month is the whole year from January; an empty end month is
 * the whole year through December.
 */
export function rangeMonthBounds(
    range: ExportRange
): { start: string; end: string } | null {
    if (range.mode !== "range") {
        return null;
    }
    return {
        start: `${range.startYear}-${range.startMonth === "" ? "01" : range.startMonth}`,
        end: `${range.endYear}-${range.endMonth === "" ? "12" : range.endMonth}`
    };
}

export function isExportRangeInvalid(range: ExportRange): boolean {
    const bounds = rangeMonthBounds(range);
    return bounds !== null && bounds.start > bounds.end;
}

/**
 * Keeps tasks whose start date (their daily note's date) falls in the selected
 * month range, inclusive. An invalid range keeps nothing.
 */
export function filterTasksByRange(tasks: Task[], range: ExportRange): Task[] {
    if (range.mode === "all") {
        return [...tasks];
    }
    const bounds = rangeMonthBounds(range);
    if (bounds === null || isExportRangeInvalid(range)) {
        return [];
    }
    return tasks.filter((task) => {
        const month = task.start.slice(0, 7);
        return month >= bounds.start && month <= bounds.end;
    });
}

/** Number of distinct daily notes represented by the tasks. */
export function countExportNotes(tasks: Task[]): number {
    return new Set(tasks.map((task) => task.start)).size;
}

/** Years offered by the range selects: task years plus the current year. */
export function exportYearOptions(tasks: Task[], today: DateStr): string[] {
    const years = new Set<string>([today.slice(0, 4)]);
    for (const task of tasks) {
        years.add(task.start.slice(0, 4));
    }
    return [...years].sort((a, b) => b.localeCompare(a));
}

/**
 * `日记任务导出-YYYY-MM-DD.md` for all tasks, or
 * `日记任务导出-YYYY-MM_YYYY-MM.md` for a month range.
 */
export function exportFileName(range: ExportRange, today: DateStr): string {
    const bounds = rangeMonthBounds(range);
    const suffix = bounds === null ? today : `${bounds.start}_${bounds.end}`;
    return `${t("exportFileBase", "日记任务导出")}-${suffix}.md`;
}

export function exportRangeLabel(range: ExportRange): string {
    const bounds = rangeMonthBounds(range);
    return bounds === null
        ? t("exportRangeAll", "全部任务")
        : `${bounds.start} → ${bounds.end}`;
}

/**
 * Groups tasks by their start date (daily-note date), oldest date first.
 * Tasks inside a group keep the board's usual sort order.
 */
export function groupTasksByStartDate(tasks: Task[]): ExportTaskGroup[] {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
        const date = task.start;
        const bucket = groups.get(date);
        if (bucket === undefined) {
            groups.set(date, [task]);
        } else {
            bucket.push(task);
        }
    }
    return [...groups.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([date, groupTasks]) => ({
            date: date as DateStr,
            tasks: sortTasks(groupTasks)
        }));
}

export interface BuildExportInput {
    tasks: Task[];
    logsByTask: Map<string, LogEntry[]>;
    range: ExportRange;
    logOrder: ExportLogOrder;
    includeAuto: boolean;
    priorityLabels: PriorityLabels;
    now?: Date;
}

const STATUS_ORDER: readonly TaskStatus[] = ["todo", "doing", "done", "cancelled"];

const STATUS_LABEL_KEYS: Record<TaskStatus, string> = {
    todo: "columnTodo",
    doing: "columnDoing",
    done: "columnDone",
    cancelled: "columnCancelled"
};

function statusBreakdown(tasks: Task[]): string {
    const counts = new Map<TaskStatus, number>();
    for (const task of tasks) {
        counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
    }
    return STATUS_ORDER.filter((status) => (counts.get(status) ?? 0) > 0)
        .map((status) => `${t(STATUS_LABEL_KEYS[status])} ${counts.get(status)}`)
        .join(" · ");
}

/** `状态 · 优先级 · 日期/起止 [· 进度]`, joined with middle dots. */
function taskMetaLine(task: Task, priorityLabels: PriorityLabels): string {
    const parts = [
        tf("exportMetaStatus", { status: t(STATUS_LABEL_KEYS[task.status]) }),
        tf("exportMetaPriority", {
            priority: formatPriorityLabel(
                task.priority,
                priorityLabels[task.priority]
            )
        }),
        task.end !== ""
            ? tf("exportMetaSpan", { start: task.start, end: task.end })
            : tf("exportMetaDate", { date: task.start })
    ];
    // Done tasks always project 100%; only an explicit in-progress value is
    // meaningful in the export.
    if (task.status !== "done" && task.progress > 0) {
        parts.push(tf("exportMetaProgress", { progress: task.progress }));
    }
    return parts.join(" · ");
}

/** One task list item, indented so descriptions and logs stay nested. */
function taskBlock(task: Task, input: BuildExportInput): string {
    const lines = [
        `- [${task.status === "done" ? "x" : " "}] ${task.title}`,
        `    - ${taskMetaLine(task, input.priorityLabels)}`
    ];
    if (task.description.trim() !== "") {
        const text = task.description.replace(/\r?\n/g, "\n      ");
        lines.push(`    - ${tf("exportDescription", { text })}`);
    }
    const entries = input.logsByTask.get(task.id) ?? [];
    const visible = entries.filter(
        (entry) => input.includeAuto || entry.auto !== true
    );
    const ordered =
        input.logOrder === "desc" ? [...visible].reverse() : visible;
    if (ordered.length > 0) {
        lines.push(`    - ${t("exportLogsHeading", "进展：")}`);
        for (const entry of ordered) {
            lines.push(`        - ${entry.content}`);
            // Log images ride along as nested items so the export keeps the
            // log → image association without packaging the asset files.
            for (const image of entry.images ?? []) {
                lines.push(`          - ${imageRefMarkdown(image.asset)}`);
            }
        }
    }
    return lines.join("\n");
}

/**
 * Renders the export document: a header, then one section per daily-note
 * date (oldest first) with one list item per task. Empty descriptions,
 * progress and log sections are omitted.
 */
export function buildExportMarkdown(input: BuildExportInput): string {
    const tasks = filterTasksByRange(input.tasks, input.range);
    const groups = groupTasksByStartDate(tasks);
    const breakdown = statusBreakdown(tasks) || t("noTasks", "暂无任务");
    const header = [
        `# ${t("exportDocTitle", "日记任务导出")}`,
        "",
        tf("exportedAt", { time: nowStamp(input.now) }),
        tf("exportRangeLine", { range: exportRangeLabel(input.range) }),
        tf("exportSummary", { count: tasks.length, breakdown })
    ].join("\n");
    const sections = groups.map((group) =>
        [
            `## ${group.date}`,
            "",
            group.tasks.map((task) => taskBlock(task, input)).join("\n\n")
        ].join("\n")
    );
    return [header, ...sections].join("\n\n") + "\n";
}
