import {
    groupByDate,
    markDisappeared,
    type ApplyOptions,
    type ApplyResult
} from "@/model/calendar/apply";
import { CalDavError } from "@/model/calendar/caldav";
import type { CalendarConfig } from "@/model/calendar/config";
import { localDateTime, type RawOccurrence } from "@/model/calendar/ical";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { CalendarAccount, MeetingEvent, MeetingStatus } from "@/model/calendar/types";

export interface SyncWindow {
    start: Date;
    /** Exclusive: the day after the last forward day, 00:00 local. */
    end: Date;
    dates: string[];
}

/**
 * `[today − past days 00:00, today + forward days + 1 00:00)`; includes
 * today in full and every date of the window in ascending order.
 */
export function syncWindow(
    today: string,
    backfillDays: number,
    forwardDays: number
): SyncWindow {
    const [year, month, day] = today.split("-").map(Number);
    const start = new Date(year, month - 1, day - backfillDays);
    const end = new Date(year, month - 1, day + forwardDays + 1);
    const dates: string[] = [];
    for (let offset = -backfillDays; offset <= forwardDays; offset += 1) {
        dates.push(localDateTime(new Date(year, month - 1, day + offset)).date);
    }
    return { start, end, dates };
}

export interface AccountSyncResult {
    accountId: string;
    status: "ok" | "unauthorized" | "network" | "server";
    events: MeetingEvent[];
}

export interface SyncSummary {
    perAccount: AccountSyncResult[];
    created: number;
    updated: number;
    moved: number;
    removed: number;
    skipped: number;
    pending: ApplyResult["pending"];
}

export interface SyncDeps {
    listEvents(
        account: CalendarAccount,
        calendarHref: string,
        start: Date,
        end: Date
    ): Promise<RawOccurrence[]>;
    listStoredMeetings(dates: string[]): Promise<StoredMeeting[]>;
    checkEventExists(
        account: CalendarAccount,
        href: string
    ): Promise<"exists" | "missing" | "unknown">;
    setMeetingStatus(blockId: string, status: MeetingStatus): Promise<void>;
    /** Bound applyMeetings (the composition root supplies its kernel deps). */
    apply(
        notebook: string,
        eventsByDate: Map<string, MeetingEvent[]>,
        options: Omit<ApplyOptions, "maxPerDay">
    ): Promise<ApplyResult>;
}

function statusOfError(error: unknown): AccountSyncResult["status"] {
    const kind = (error as { kind?: string } | null)?.kind;
    if (kind === "unauthorized" || kind === "network" || kind === "server") {
        return kind;
    }
    if (error instanceof CalDavError) {
        return error.kind === "unauthorized" || error.kind === "network" ? error.kind : "server";
    }
    return "network";
}

/** Converts one expanded occurrence into a local-time meeting event. */
export function toMeetingEvent(
    accountId: string,
    calendarHref: string,
    occurrence: RawOccurrence
): MeetingEvent {
    const start = localDateTime(occurrence.start);
    const end = localDateTime(occurrence.end);
    return {
        accountId,
        calendarHref,
        uid: occurrence.uid,
        recurrenceId: occurrence.recurrenceId,
        href: occurrence.href,
        date: start.date,
        start: start.stamp,
        end: end.stamp,
        allDay: occurrence.allDay,
        title: occurrence.title,
        location: occurrence.location,
        attendees: occurrence.attendees,
        status: occurrence.status,
        rrule: occurrence.rrule
    };
}

/**
 * Same UID + occurrence across accounts is one meeting; the account listed
 * first in settings wins.
 */
export function dedupeAcrossAccounts(
    events: MeetingEvent[],
    accountOrder: string[]
): MeetingEvent[] {
    const rank = new Map(accountOrder.map((id, index) => [id, index]));
    const chosen = new Map<string, MeetingEvent>();
    for (const event of events) {
        const key = `${event.uid}|${event.recurrenceId}`;
        const existing = chosen.get(key);
        const eventRank = rank.get(event.accountId) ?? Number.MAX_SAFE_INTEGER;
        const existingRank =
            existing === undefined
                ? Number.MAX_SAFE_INTEGER
                : rank.get(existing.accountId) ?? Number.MAX_SAFE_INTEGER;
        if (existing === undefined || eventRank < existingRank) {
            chosen.set(key, event);
        }
    }
    return [...chosen.values()];
}

let inFlight: Promise<SyncSummary> | null = null;

/**
 * Runs one sync window with an in-flight mutex: board-open, interval and
 * manual triggers can overlap, and two concurrent read-then-write passes
 * would insert duplicates.
 */
export function syncCalendar(
    notebook: string,
    config: CalendarConfig,
    today: string,
    deps: SyncDeps
): Promise<SyncSummary> {
    if (inFlight !== null) {
        return inFlight;
    }
    const run = runSync(notebook, config, today, deps).finally(() => {
        inFlight = null;
    });
    inFlight = run;
    return run;
}

async function runSync(
    notebook: string,
    config: CalendarConfig,
    today: string,
    deps: SyncDeps
): Promise<SyncSummary> {
    const window = syncWindow(today, config.backfillDays, config.forwardDays);
    const accounts = config.accounts.filter(
        (account) => account.enabled && account.calendars.some((calendar) => calendar.selected)
    );
    const summary: SyncSummary = {
        perAccount: [],
        created: 0,
        updated: 0,
        moved: 0,
        removed: 0,
        skipped: 0,
        pending: []
    };
    if (accounts.length === 0) {
        return summary;
    }

    const eventsByAccount = new Map<string, MeetingEvent[]>();
    const allEvents: MeetingEvent[] = [];
    for (const account of accounts) {
        try {
            const events: MeetingEvent[] = [];
            for (const calendar of account.calendars.filter((item) => item.selected)) {
                const occurrences = await deps.listEvents(
                    account,
                    calendar.href,
                    window.start,
                    window.end
                );
                for (const occurrence of occurrences) {
                    events.push(toMeetingEvent(account.id, calendar.href, occurrence));
                }
            }
            events.sort((left, right) => left.start.localeCompare(right.start));
            summary.perAccount.push({ accountId: account.id, status: "ok", events });
            eventsByAccount.set(account.id, events);
            allEvents.push(...events);
        } catch (error) {
            summary.perAccount.push({
                accountId: account.id,
                status: statusOfError(error),
                events: []
            });
        }
    }

    const deduped = dedupeAcrossAccounts(allEvents, accounts.map((account) => account.id));
    const applied = await deps.apply(notebook, groupByDate(deduped), {
        autoCreateDailyNote: config.autoCreateDailyNote,
        dates: window.dates,
        today
    });
    summary.created = applied.created;
    summary.updated = applied.updated;
    summary.moved = applied.moved;
    summary.removed = applied.removed;
    summary.skipped = applied.skipped;
    summary.pending = applied.pending;

    const stored = await deps.listStoredMeetings(window.dates);
    for (const account of accounts) {
        const events = eventsByAccount.get(account.id);
        if (events === undefined) {
            // A failed account keeps its last data; never infer deletions.
            continue;
        }
        const own = stored.filter((meeting) => meeting.event.accountId === account.id);
        if (own.length === 0) {
            continue;
        }
        summary.removed += await markDisappeared(
            own,
            events,
            (href) => deps.checkEventExists(account, href),
            deps
        );
    }
    return summary;
}
