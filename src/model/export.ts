import { get } from "svelte/store";
import { formatPriorityLabel, t, tf } from "@/i18n";
import type { DateStr } from "@/model/dates";
import { nowStamp } from "@/model/dates";
import type { LogEntry } from "@/model/logs";
import { imageRefMarkdown } from "@/model/images";
import { maskTitle } from "@/model/privacy";
import { settingsStore } from "@/model/settings";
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
 * `日记任务导出-YYYY-MM-DD` for all tasks, or
 * `日记任务导出-YYYY-MM_YYYY-MM` for a month range.
 */
export function exportBaseName(range: ExportRange, today: DateStr): string {
    const bounds = rangeMonthBounds(range);
    const suffix = bounds === null ? today : `${bounds.start}_${bounds.end}`;
    return `${t("exportFileBase", "日记任务导出")}-${suffix}`;
}

/**
 * `日记任务导出-YYYY-MM-DD.md` for all tasks, or
 * `日记任务导出-YYYY-MM_YYYY-MM.md` for a month range.
 */
export function exportFileName(range: ExportRange, today: DateStr): string {
    return `${exportBaseName(range, today)}.md`;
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

/** Export options a caller can replay for planning and packaging. */
export interface ExportOptions {
    range: ExportRange;
    logOrder: ExportLogOrder;
    includeAuto: boolean;
}

/** Progress reported while an export runs. */
export type ExportProgress =
    | { stage: "reading"; done: number; total: number }
    | { stage: "zipping" };

export interface BuildExportInput extends ExportOptions {
    tasks: Task[];
    logsByTask: Map<string, LogEntry[]>;
    priorityLabels: PriorityLabels;
    now?: Date;
}

/** One progress entry as it appears in the export. */
export interface ExportLogView {
    content: string;
    images: string[];
    /** Rich (v2) entries: Markdown body of the entry; absent for legacy/auto. */
    body?: string;
}

/** One task as it appears in the export document. */
export interface ExportTaskView {
    task: Task;
    meta: string;
    description: string;
    logs: ExportLogView[];
    /**
     * Spec 1.6.0 §8: set when the task is private and the master switch is on — the title is
     * already masked in `task.title`, description / logs are empty and the renderers emit the
     * "content not exported" placeholder instead.
     */
    redacted?: boolean;
}

/** One daily-note section of the export document. */
export interface ExportDayView {
    date: DateStr;
    tasks: ExportTaskView[];
}

/** The whole export in structured form: rendered to Markdown and HTML. */
export interface ExportDoc {
    title: string;
    exportedAtLine: string;
    rangeLine: string;
    summaryLine: string;
    days: ExportDayView[];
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

/**
 * `状态 · 优先级 · 日期/起止 [· 进度]`, joined with middle dots. A redacted private task
 * omits the progress part (spec 1.6.0 §8: skeleton = date / status / priority only).
 */
function taskMetaLine(task: Task, priorityLabels: PriorityLabels, includeProgress = true): string {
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
    if (includeProgress && task.status !== "done" && task.progress > 0) {
        parts.push(tf("exportMetaProgress", { progress: task.progress }));
    }
    return parts.join(" · ");
}

/**
 * Builds one task view: meta line, raw description and ordered log views.
 * With `privacyEnabled` (master switch on), a private task is redacted regardless of the
 * session unlock state: masked title, skeleton meta without progress, no description, no logs
 * and no image references (spec 1.6.0 §8).
 */
function buildTaskView(
    task: Task,
    input: BuildExportInput,
    privacyEnabled: boolean
): ExportTaskView {
    if (privacyEnabled && task.private === true) {
        return {
            task: { ...task, title: maskTitle(task.title), description: "" },
            meta: taskMetaLine(task, input.priorityLabels, false),
            description: "",
            logs: [],
            redacted: true
        };
    }
    const entries = input.logsByTask.get(task.id) ?? [];
    const visible = entries.filter(
        (entry) => input.includeAuto || entry.auto !== true
    );
    const ordered =
        input.logOrder === "desc" ? [...visible].reverse() : visible;
    return {
        task,
        meta: taskMetaLine(task, input.priorityLabels),
        description: task.description,
        logs: ordered.map((entry) => {
            const view: ExportLogView = {
                content: entry.content,
                // Log images ride along as asset references; packaging reads them
                // from this view so the log → image association stays intact.
                images: (entry.images ?? []).map((image) => image.asset)
            };
            if (entry.body !== undefined) {
                view.body = entry.body;
            }
            return view;
        })
    };
}

/**
 * Builds the structured export document: a header plus one section per
 * daily-note date (oldest first) with one view per task. Private tasks are
 * redacted while `settings.privacyEnabled` is on (spec 1.6.0 §8); with the
 * switch off they are exported like any other task.
 */
export function buildExportDoc(input: BuildExportInput): ExportDoc {
    const privacyEnabled = get(settingsStore).privacyEnabled;
    const tasks = filterTasksByRange(input.tasks, input.range);
    const groups = groupTasksByStartDate(tasks);
    const breakdown = statusBreakdown(tasks) || t("noTasks", "暂无任务");
    return {
        title: t("exportDocTitle", "日记任务导出"),
        exportedAtLine: tf("exportedAt", { time: nowStamp(input.now) }),
        rangeLine: tf("exportRangeLine", { range: exportRangeLabel(input.range) }),
        summaryLine: tf("exportSummary", { count: tasks.length, breakdown }),
        days: groups.map((group) => ({
            date: group.date,
            tasks: group.tasks.map((task) => buildTaskView(task, input, privacyEnabled))
        }))
    };
}

/** Renders one task view as an indented Markdown list item. */
function renderTaskView(view: ExportTaskView): string {
    const lines = [
        `- [${view.task.status === "done" ? "x" : " "}] ${view.task.title}`,
        `    - ${view.meta}`
    ];
    if (view.redacted === true) {
        lines.push(`    - ${t("exportPrivatePlaceholder", "🔒 隐私任务，内容未导出")}`);
    }
    if (view.description.trim() !== "") {
        const text = view.description.replace(/\r?\n/g, "\n      ");
        lines.push(`    - ${tf("exportDescription", { text })}`);
    }
    if (view.logs.length > 0) {
        lines.push(`    - ${t("exportLogsHeading", "进展：")}`);
        for (const log of view.logs) {
            lines.push(`        - ${log.content}`);
            if (log.body !== undefined) {
                for (const line of log.body.split("\n")) {
                    lines.push(line === "" ? "" : `          ${line}`);
                }
            }
            for (const image of log.images) {
                lines.push(`          - ${imageRefMarkdown(image)}`);
            }
        }
    }
    return lines.join("\n");
}

/**
 * Renders the export document to Markdown: a header, then one section per
 * daily-note date (oldest first) with one list item per task. Empty
 * descriptions and log sections are omitted. Output is byte-identical to
 * v1.4.2 for identical input.
 */
export function renderExportMarkdown(doc: ExportDoc): string {
    const header = [
        `# ${doc.title}`,
        "",
        doc.exportedAtLine,
        doc.rangeLine,
        doc.summaryLine
    ].join("\n");
    const sections = doc.days.map((day) =>
        [
            `## ${day.date}`,
            "",
            day.tasks.map((task) => renderTaskView(task)).join("\n\n")
        ].join("\n")
    );
    return [header, ...sections].join("\n\n") + "\n";
}

/** Renders the export document to Markdown (doc model + Markdown renderer). */
export function buildExportMarkdown(input: BuildExportInput): string {
    return renderExportMarkdown(buildExportDoc(input));
}
