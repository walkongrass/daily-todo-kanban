import { parseDateStr } from "@/model/dates";
import type { Priority } from "@/model/tasks";

let messages: Record<string, string> = {};
let locale = "";

export function setMessages(next: Record<string, string>, nextLocale?: string): void {
    messages = next ?? {};
    if (nextLocale !== undefined) {
        locale = nextLocale;
    }
}

export function t(key: string, fallback?: string): string {
    return messages[key] ?? fallback ?? key;
}

/**
 * Formats a priority level for display: the user's custom name when set,
 * otherwise the localized default. `fallback` covers compact contexts
 * (P0 badges) where no localized message is available.
 */
export function formatPriorityLabel(
    priority: Priority,
    custom?: string,
    fallback?: string
): string {
    const value = custom?.trim() ?? "";
    return value !== "" ? value : t(`priority${priority}`, fallback ?? `P${priority}`);
}

function currentLocale(): string {
    if (locale !== "") {
        return locale.replace(/_/g, "-");
    }
    if (typeof navigator !== "undefined" && navigator.language) {
        return navigator.language;
    }
    return "zh-CN";
}

/** The plugin UI locale (normalized), or the browser's when none was set. */
export function getLocale(): string {
    return currentLocale();
}

/**
 * Formats a `YYYY-MM` month key for a group header. The label follows the
 * SiYuan UI language when the plugin passed it to `setMessages`, falling back
 * to the browser language.
 */
export function formatMonthLabel(month: string): string {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (match === null) {
        return month;
    }
    const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
    try {
        return new Intl.DateTimeFormat(currentLocale(), {
            year: "numeric",
            month: "long"
        }).format(date);
    } catch {
        return month;
    }
}

/** Substitutes `{name}` placeholders; unknown names are left untouched. */
export function tf(key: string, values: Record<string, string | number>): string {
    return t(key).replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = values[name];
        return value === undefined ? match : String(value);
    });
}

/** Formats a `YYYY-MM` key as a short month label (`12月` / `Dec`). */
export function formatMonthShortLabel(month: string): string {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (match === null) {
        return month;
    }
    const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
    try {
        return new Intl.DateTimeFormat(currentLocale(), { month: "short" }).format(date);
    } catch {
        return month;
    }
}

/** Formats a date as a localized month-day label (`12月7日` / `December 7`). */
export function formatMonthDayLabel(date: string): string {
    try {
        return new Intl.DateTimeFormat(currentLocale(), {
            month: "long",
            day: "numeric"
        }).format(parseDateStr(date));
    } catch {
        return date;
    }
}

/** Formats a date's weekday as a short localized label (`周一` / `Mon`). */
export function formatWeekdayShort(date: string): string {
    try {
        return new Intl.DateTimeFormat(currentLocale(), { weekday: "short" }).format(
            parseDateStr(date)
        );
    } catch {
        return "";
    }
}

/** Formats a date with its year (`2025年12月31日` / `December 31, 2025`). */
export function formatYearMonthDayLabel(date: string): string {
    try {
        return new Intl.DateTimeFormat(currentLocale(), {
            year: "numeric",
            month: "long",
            day: "numeric"
        }).format(parseDateStr(date));
    } catch {
        return date;
    }
}
