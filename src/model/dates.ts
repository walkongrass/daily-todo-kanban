import dayjs from "dayjs";

export type DateStr = string;

export class UnsupportedTemplateError extends Error {
    readonly template: string;
    readonly expression: string;

    constructor(template: string, expression: string) {
        super(`Unsupported template expression "${expression}" in template "${template}"`);
        this.name = "UnsupportedTemplateError";
        this.template = template;
        this.expression = expression;
    }
}

const DATE_STR_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAILY_NOTE_ATTR_PREFIX = "custom-dailynote-";
const DIGITS_8_RE = /^\d{8}$/;

/**
 * Go layout tokens mapped to dayjs format tokens. Longer tokens must be
 * matched first so that e.g. `2006` is not partially consumed by `06`, and
 * `15` is not consumed by `1`.
 */
const GO_LAYOUT_TOKENS: ReadonlyArray<readonly [string, string]> = [
    ["2006", "YYYY"],
    ["January", "MMMM"],
    ["Monday", "dddd"],
    ["Jan", "MMM"],
    ["Mon", "ddd"],
    ["01", "MM"],
    ["02", "DD"],
    ["15", "HH"],
    ["04", "mm"],
    ["05", "ss"],
    ["06", "YY"],
    ["1", "M"],
    ["2", "D"]
];

const GO_LAYOUT_TOKEN_MAP = new Map(GO_LAYOUT_TOKENS);

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const GO_LAYOUT_RE = new RegExp(
    GO_LAYOUT_TOKENS
        .map(([token]) => token)
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp)
        .join("|"),
    "g"
);

const TEMPLATE_EXPRESSION_RE = /\{\{([^}]*)\}\}/g;
const DATE_FUNCTION_RE = /^date\s+"([^"]*)"$/;

export function formatGoLayout(date: Date, layout: string): string {
    const dayjsLayout = layout.replace(GO_LAYOUT_RE, (token) => GO_LAYOUT_TOKEN_MAP.get(token) ?? token);
    return dayjs(date).format(dayjsLayout);
}

export function renderDailyNotePath(template: string, date: DateStr): string {
    const parsed = parseDateStr(date);
    const rendered = template.replace(TEMPLATE_EXPRESSION_RE, (_match, rawExpression: string) => {
        const parts = rawExpression.split("|").map((part) => part.trim());
        if (parts.length === 2 && parts[0] === "now") {
            const layoutMatch = DATE_FUNCTION_RE.exec(parts[1]);
            if (layoutMatch) {
                return formatGoLayout(parsed, layoutMatch[1]);
            }
        }
        throw new UnsupportedTemplateError(template, rawExpression.trim());
    });
    const withLeadingSlash = rendered.startsWith("/") ? rendered : `/${rendered}`;
    return withLeadingSlash.replace(/\/+$/, "") || "/";
}

export function todayStr(now?: Date): DateStr {
    return dayjs(now ?? new Date()).format("YYYY-MM-DD");
}

export function isDateStr(value: unknown): value is DateStr {
    if (typeof value !== "string" || !DATE_STR_RE.test(value)) {
        return false;
    }
    try {
        parseDateStr(value);
        return true;
    } catch {
        return false;
    }
}

export function parseDateStr(d: DateStr): Date {
    const match = DATE_STR_RE.exec(d);
    if (!match) {
        throw new Error(`Invalid date string: "${d}"`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) {
        throw new Error(`Invalid date string: "${d}"`);
    }
    return parsed;
}

export function compareDates(a: DateStr, b: DateStr): number {
    return parseDateStr(a).getTime() - parseDateStr(b).getTime();
}

export function addDays(d: DateStr, days: number): DateStr {
    return dayjs(parseDateStr(d)).add(days, "day").format("YYYY-MM-DD");
}

export function weekRange(date: DateStr): { start: DateStr; end: DateStr } {
    const isoDay = dayjs(parseDateStr(date)).day() || 7;
    const start = addDays(date, 1 - isoDay);
    return { start, end: addDays(start, 6) };
}

export function coversDate(start: DateStr, end: DateStr | "", date: DateStr): boolean {
    if (end === "") {
        return compareDates(date, start) === 0;
    }
    return compareDates(start, date) <= 0 && compareDates(date, end) <= 0;
}

export function isOverdueRange(start: DateStr, end: DateStr | "", today: DateStr): boolean {
    if (end === "") {
        return compareDates(start, today) < 0;
    }
    return compareDates(end, today) < 0;
}

export function formatMmDd(date: DateStr): string {
    return dayjs(parseDateStr(date)).format("MM-DD");
}

export function dailyNoteAttrToDate(name: string, value: string): DateStr | null {
    if (!name.startsWith(DAILY_NOTE_ATTR_PREFIX)) {
        return null;
    }
    const suffix = name.slice(DAILY_NOTE_ATTR_PREFIX.length);
    if (!DIGITS_8_RE.test(suffix) || !DIGITS_8_RE.test(value)) {
        return null;
    }
    const result = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    return isDateStr(result) ? result : null;
}

export function dateToDailyNoteAttr(date: DateStr): { name: string; value: string } {
    const compact = date.replace(/-/g, "");
    return { name: `${DAILY_NOTE_ATTR_PREFIX}${compact}`, value: compact };
}

export function nowStamp(now?: Date): string {
    return dayjs(now ?? new Date()).format("YYYY-MM-DD HH:mm");
}
