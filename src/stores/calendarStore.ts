import { writable } from "svelte/store";
import type { CalendarConfig } from "@/model/calendar/config";
import { calendarVisible, isMeetingConfigured } from "@/model/calendar/config";
import { findDailyNote } from "@/model/dailyNote";
import { localDateTime } from "@/model/calendar/ical";
import { listMeetingBlocks, type StoredMeeting } from "@/model/calendar/meetings";
import type { PendingMeeting } from "@/model/calendar/apply";
import type { AccountSyncResult, SyncSummary } from "@/model/calendar/sync";

export type MeetingCardStatus = "upcoming" | "ongoing" | "pending" | "recorded" | "cancelled";

/** Per-account result of the last sync run, for settings-card status text. */
export type AccountSyncStatus = AccountSyncResult["status"];

/** The subset of the view state the settings UI reads. */
export interface CalendarSyncStatus {
    syncing: boolean;
    failedAccountIds: string[];
    lastSyncAt: string;
    accountStatuses: Record<string, AccountSyncStatus>;
}

export interface CalendarViewState extends CalendarSyncStatus {
    visible: boolean;
    meetings: StoredMeeting[];
    pending: PendingMeeting[];
    pendingCount: number;
    accountCount: number;
}

export const EMPTY_CALENDAR_VIEW: CalendarViewState = {
    visible: false,
    meetings: [],
    pending: [],
    pendingCount: 0,
    syncing: false,
    failedAccountIds: [],
    lastSyncAt: "",
    accountCount: 0,
    accountStatuses: {}
};

export const calendarStore = writable<CalendarViewState>({
    ...EMPTY_CALENDAR_VIEW,
    meetings: [],
    pending: []
});

function parseStamp(stamp: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(stamp);
    if (match === null) {
        return null;
    }
    return new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5])
    );
}

/**
 * Card state from the wall clock and the conclusion area: upcoming before
 * the start, ongoing until the end, then recorded/pending. Cancelled and
 * removed use the cancelled style.
 */
export function meetingCardStatus(meeting: StoredMeeting, now: Date): MeetingCardStatus {
    const status = meeting.event.status;
    if (status === "cancelled" || status === "removed") {
        return "cancelled";
    }
    const start = parseStamp(meeting.event.start);
    const end = parseStamp(meeting.event.end);
    if (start !== null && now.getTime() < start.getTime()) {
        return "upcoming";
    }
    if (end !== null && now.getTime() < end.getTime()) {
        return "ongoing";
    }
    return meeting.hasConclusion ? "recorded" : "pending";
}

/** i18n key for the card and drawer status text (removed has its own copy). */
export function meetingStatusKey(meeting: StoredMeeting, now: Date): string {
    if (meeting.event.status === "removed") {
        return "meetingRemoved";
    }
    if (meeting.event.status === "cancelled") {
        return "meetingCancelled";
    }
    switch (meetingCardStatus(meeting, now)) {
        case "upcoming":
            return "meetingUpcoming";
        case "ongoing":
            return "meetingOngoing";
        case "pending":
            return "meetingPending";
        default:
            return "meetingRecorded";
    }
}

/**
 * Visibility follows configuration immediately, not the last sync, so
 * enabling/disabling accounts updates the board without waiting for a
 * network round-trip.
 */
export function applyCalendarVisibility(config: CalendarConfig): void {
    calendarStore.update((state) => ({
        ...state,
        visible: calendarVisible(config),
        accountCount: config.accounts.length
    }));
}

/**
 * Today's meeting blocks for the column; an absent note is an empty day.
 * With a config, meetings from disabled accounts or unselected calendars
 * are dropped (spec: disabled/removed accounts disappear from the board).
 */
export async function loadTodayMeetings(
    notebook: string,
    today: string,
    config?: CalendarConfig
): Promise<StoredMeeting[]> {
    const docId = await findDailyNote(notebook, today);
    if (docId === null) {
        return [];
    }
    const meetings = await listMeetingBlocks(docId);
    return config === undefined
        ? meetings
        : meetings.filter((meeting) => isMeetingConfigured(meeting.event, config));
}

/** Publishes one sync result to the board. */
export function applySyncToStore(
    summary: SyncSummary,
    todayMeetings: StoredMeeting[],
    config: CalendarConfig,
    now: Date = new Date()
): void {
    calendarStore.set({
        visible: calendarVisible(config),
        meetings: todayMeetings,
        pending: summary.pending,
        pendingCount: summary.pending.length,
        syncing: false,
        failedAccountIds: summary.perAccount
            .filter((account) => account.status !== "ok")
            .map((account) => account.accountId),
        lastSyncAt: localDateTime(now).stamp,
        accountCount: config.accounts.length,
        accountStatuses: Object.fromEntries(
            summary.perAccount.map((account) => [account.accountId, account.status])
        )
    });
}

/** Marks a running sync for the sync bar without touching the data. */
export function setCalendarSyncing(syncing: boolean): void {
    calendarStore.update((state) => ({ ...state, syncing }));
}
