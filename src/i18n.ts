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

function currentLocale(): string {
    if (locale !== "") {
        return locale.replace(/_/g, "-");
    }
    if (typeof navigator !== "undefined" && navigator.language) {
        return navigator.language;
    }
    return "zh-CN";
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
