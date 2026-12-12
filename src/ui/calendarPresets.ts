import { resolveCalendarBaseUrl, normalizeServerUrl } from "@/model/calendar/caldav";
import type { CalendarConfig } from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";

/** Preset flavour of an account, inferred from its stored address. */
export type CalendarService = "dingtalk" | "generic";

const DINGTALK_CALDAV_BASE = "https://calendar.dingtalk.com/dav";

/**
 * Service inference for display and editing only — never persisted.
 * DingTalk's stored addresses (bare domain, `/dav`, or the user-level
 * `/dav/<user>/primary/` written by v1.5.0) map to the preset; other paths
 * on the same host keep the user's raw address and edit as generic CalDAV.
 */
export function inferCalendarService(serverUrl: string): CalendarService {
    let parsed: URL;
    try {
        parsed = new URL(normalizeServerUrl(serverUrl));
    } catch {
        return "generic";
    }
    if (parsed.hostname !== "calendar.dingtalk.com") {
        return "generic";
    }
    let path = parsed.pathname;
    while (path.endsWith("/")) {
        path = path.slice(0, -1);
    }
    if (path === "" || path === "/dav") {
        return "dingtalk";
    }
    return /^\/dav\/[^/]+\/primary$/.test(path) ? "dingtalk" : "generic";
}

/** The user-level DingTalk address for a non-empty CalDAV username. */
export function dingTalkUserLevelUrl(username: string): string {
    return resolveCalendarBaseUrl(DINGTALK_CALDAV_BASE, username.trim());
}

/** Host part for display; falls back to the raw input when unparsable. */
export function accountHost(serverUrl: string): string {
    try {
        return new URL(normalizeServerUrl(serverUrl)).host;
    } catch {
        return serverUrl.trim();
    }
}

export interface ConnectionFormInput {
    service: CalendarService;
    serverUrl: string;
    username: string;
    password: string;
}

/**
 * Whether the wizard's connection fields still match the saved account
 * (spec §5.5): address compared normalized, blank password means "keep the
 * stored one".
 */
export function connectionFieldsUnchanged(
    account: CalendarAccount,
    form: ConnectionFormInput
): boolean {
    if (form.password !== "") {
        return false;
    }
    if (form.username !== account.username) {
        return false;
    }
    const current =
        form.service === "dingtalk" ? dingTalkUserLevelUrl(form.username) : form.serverUrl;
    return normalizeServerUrl(current) === normalizeServerUrl(account.serverUrl);
}

function choiceEquals(
    a: CalendarAccount["calendars"][number],
    b: CalendarAccount["calendars"][number]
): boolean {
    return a.href === b.href && a.displayName === b.displayName && a.selected === b.selected;
}

function accountEquals(a: CalendarAccount, b: CalendarAccount): boolean {
    if (
        a.name !== b.name ||
        a.serverUrl !== b.serverUrl ||
        a.username !== b.username ||
        a.password !== b.password ||
        a.enabled !== b.enabled ||
        a.calendars.length !== b.calendars.length
    ) {
        return false;
    }
    return a.calendars.every((calendar, index) => choiceEquals(calendar, b.calendars[index]));
}

/** Whether this draft account still equals the on-disk account with its id. */
export function accountMatchesSaved(account: CalendarAccount, saved: CalendarConfig): boolean {
    const stored = saved.accounts.find((item) => item.id === account.id);
    return stored !== undefined && accountEquals(account, stored);
}

/** Whether any account or sync option differs from the saved configuration. */
export function calendarConfigChanged(draft: CalendarConfig, saved: CalendarConfig): boolean {
    if (
        draft.autoSyncOnOpen !== saved.autoSyncOnOpen ||
        draft.syncInterval !== saved.syncInterval ||
        draft.backfillDays !== saved.backfillDays ||
        draft.forwardDays !== saved.forwardDays ||
        draft.includeAllDay !== saved.includeAllDay ||
        draft.autoCreateDailyNote !== saved.autoCreateDailyNote
    ) {
        return true;
    }
    if (draft.accounts.length !== saved.accounts.length) {
        return true;
    }
    return draft.accounts.some((account) => !accountMatchesSaved(account, saved));
}
