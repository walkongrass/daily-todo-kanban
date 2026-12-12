import { normalizeServerUrl } from "@/model/calendar/caldav";
import type { CalendarAccount, CalendarChoice } from "@/model/calendar/types";

export type SyncInterval = "30min" | "open" | "manual";

/** Calendar sync configuration persisted in the plugin's local settings. */
export interface CalendarConfig {
    accounts: CalendarAccount[];
    autoSyncOnOpen: boolean;
    syncInterval: SyncInterval;
    /** Past days to sync; 0 means today only. Clamped to 0–90. */
    backfillDays: number;
    /** Future days to sync; 0 means no future daily notes. Clamped to 0–90. */
    forwardDays: number;
    includeAllDay: boolean;
    autoCreateDailyNote: boolean;
}

export const MAX_SYNC_DAYS = 90;

export const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
    accounts: [],
    autoSyncOnOpen: true,
    syncInterval: "30min",
    backfillDays: 7,
    forwardDays: 0,
    includeAllDay: false,
    autoCreateDailyNote: true
};

/** Integer day count clamped to 0–90; invalid input falls back. */
function normalizeDays(value: unknown, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(MAX_SYNC_DAYS, Math.max(0, Math.trunc(value)));
}

/** Local-only stable account id; never derived from the server. */
export function newAccountId(now: Date = new Date()): string {
    return `cal-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeChoice(raw: unknown): CalendarChoice | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return null;
    }
    const source = raw as Record<string, unknown>;
    const href = typeof source.href === "string" ? source.href.trim() : "";
    if (href === "") {
        return null;
    }
    return {
        href,
        displayName:
            typeof source.displayName === "string" && source.displayName.trim() !== ""
                ? source.displayName
                : href,
        selected: source.selected === true
    };
}

function normalizeAccount(raw: unknown, seenIds: Set<string>): CalendarAccount | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        return null;
    }
    const source = raw as Record<string, unknown>;
    const serverUrl = typeof source.serverUrl === "string" ? source.serverUrl.trim() : "";
    if (serverUrl === "") {
        return null;
    }
    const rawId = typeof source.id === "string" ? source.id.trim() : "";
    let id = rawId === "" ? newAccountId() : rawId;
    if (seenIds.has(id)) {
        id = newAccountId();
    }
    seenIds.add(id);
    const calendars = Array.isArray(source.calendars)
        ? source.calendars
              .map((calendar) => normalizeChoice(calendar))
              .filter((calendar): calendar is CalendarChoice => calendar !== null)
        : [];
    const name = typeof source.name === "string" && source.name.trim() !== "" ? source.name : serverUrl;
    return {
        id,
        name,
        serverUrl,
        username: typeof source.username === "string" ? source.username : "",
        password: typeof source.password === "string" ? source.password : "",
        enabled: source.enabled !== false,
        calendars
    };
}

/** Coerces persisted calendar settings into a complete, safe configuration. */
export function normalizeCalendarConfig(raw: unknown): CalendarConfig {
    const source =
        raw !== null && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : {};
    const accounts: CalendarAccount[] = [];
    const seenIds = new Set<string>();
    if (Array.isArray(source.accounts)) {
        for (const rawAccount of source.accounts) {
            const account = normalizeAccount(rawAccount, seenIds);
            if (account !== null) {
                accounts.push(account);
            }
        }
    }
    const syncInterval =
        source.syncInterval === "open" || source.syncInterval === "manual"
            ? source.syncInterval
            : "30min";
    return {
        accounts,
        autoSyncOnOpen:
            typeof source.autoSyncOnOpen === "boolean"
                ? source.autoSyncOnOpen
                : DEFAULT_CALENDAR_CONFIG.autoSyncOnOpen,
        syncInterval,
        backfillDays: normalizeDays(
            source.backfillDays,
            DEFAULT_CALENDAR_CONFIG.backfillDays
        ),
        forwardDays: normalizeDays(
            source.forwardDays,
            DEFAULT_CALENDAR_CONFIG.forwardDays
        ),
        includeAllDay: source.includeAllDay === true,
        autoCreateDailyNote:
            typeof source.autoCreateDailyNote === "boolean"
                ? source.autoCreateDailyNote
                : DEFAULT_CALENDAR_CONFIG.autoCreateDailyNote
    };
}

/**
 * Owner rule: the meeting column appears only when at least one enabled
 * account has at least one selected calendar; otherwise no calendar UI and
 * no calendar network request at all.
 */
export function calendarVisible(config: CalendarConfig): boolean {
    return config.accounts.some(
        (account) => account.enabled && account.calendars.some((calendar) => calendar.selected)
    );
}

/** Requires https; plain http is allowed only for a local mock server. */
export function validateServerUrl(url: string): string | null {
    const trimmed = url.trim();
    if (trimmed === "") {
        return "settingsCalendarServerRequired";
    }
    const normalized = normalizeServerUrl(trimmed);
    let parsed: URL;
    try {
        parsed = new URL(normalized);
    } catch {
        return "settingsCalendarServerInvalid";
    }
    if (parsed.protocol === "https:") {
        return null;
    }
    if (
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]"
    ) {
        return null;
    }
    return "settingsCalendarHttpsRequired";
}

/** Returns the first server-URL problem across all accounts, or null. */
export function validateCalendarAccounts(config: CalendarConfig): string | null {
    for (const account of config.accounts) {
        const error = validateServerUrl(account.serverUrl);
        if (error !== null) {
            return error;
        }
        // Only enabled accounts sync; a disabled placeholder must not block
        // saving unrelated settings (Cindy's review observation).
        if (account.enabled && account.password.trim() === "") {
            return "settingsCalendarPasswordRequired";
        }
    }
    return null;
}

/** Deep copy for settings drafts; edits never leak into the live store. */
export function cloneCalendarConfig(config: CalendarConfig): CalendarConfig {
    return {
        ...config,
        accounts: config.accounts.map((account) => ({
            ...account,
            calendars: account.calendars.map((calendar) => ({ ...calendar }))
        }))
    };
}

/**
 * Whether a stored meeting is allowed on the board: its account is enabled
 * and its calendar is selected. Account removal/disablement hides its
 * meetings from the board while leaving the diary records intact.
 */
export function isMeetingConfigured(
    meeting: { accountId: string; calendarHref: string },
    config: CalendarConfig
): boolean {
    const account = config.accounts.find((item) => item.id === meeting.accountId);
    if (account === undefined || !account.enabled) {
        return false;
    }
    return account.calendars.some(
        (calendar) => calendar.selected && calendar.href === meeting.calendarHref
    );
}

/** Account fields safe for UI, logs and messages — never the password. */
export function accountSummary(account: CalendarAccount): {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
} {
    return {
        id: account.id,
        name: account.name,
        serverUrl: normalizeServerUrl(account.serverUrl),
        username: account.username
    };
}
