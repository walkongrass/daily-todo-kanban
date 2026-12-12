import type { StoredMeeting } from "@/model/calendar/meetings";
import type { ActionItem, MeetingEvent, MeetingStatus } from "@/model/calendar/types";

/** Kernel operations the apply step needs; injected so tests stay pure. */
export interface ApplyDeps {
    findDailyNote(notebook: string, date: string): Promise<string | null>;
    ensureDailyNote(notebook: string, date: string): Promise<string>;
    listMeetingBlocks(docId: string): Promise<StoredMeeting[]>;
    ensureMeetingSection(docId: string): Promise<string>;
    insertMeeting(docId: string, event: MeetingEvent): Promise<string>;
    updateMeetingMeta(meeting: StoredMeeting, event: MeetingEvent): Promise<boolean>;
    setMeetingStatus(blockId: string, status: MeetingStatus): Promise<void>;
    relocateMeeting(meeting: StoredMeeting, targetDocId: string, positionEvent?: MeetingEvent): Promise<boolean>;
    setReschedulePending(blockId: string, pending: boolean): Promise<void>;
}

export interface ApplyOptions {
    autoCreateDailyNote: boolean;
    /** Every date in the sync window, including days with no events. */
    dates: string[];
    /** Local today; pending conclusions only count dates before it. */
    today: string;
    maxPerDay?: number;
}

export interface PendingMeeting {
    blockId: string;
    date: string;
    title: string;
}

export interface ApplyResult {
    created: number;
    updated: number;
    moved: number;
    removed: number;
    skipped: number;
    pending: PendingMeeting[];
}

/** Idempotency key: account + calendar + UID + recurrence. */
export function meetingKey(event: MeetingEvent): string {
    return [event.accountId, event.calendarHref, event.uid, event.recurrenceId].join("|");
}

/**
 * Keeps the pending list in step with a conclusion just saved from the
 * drawer, so the history list updates without waiting for a full sync.
 *
 * The eligibility filter mirrors `applyMeetings`: a meeting counts as
 * pending only when it falls inside the sync window (`since` .. yesterday),
 * still has no conclusion, and was not cancelled or removed. A saved
 * conclusion removes its entry; clearing the conclusion puts it back in date
 * order.
 */
export function updatePendingAfterConclusion(
    pending: PendingMeeting[],
    meeting: StoredMeeting,
    today: string,
    since: string
): PendingMeeting[] {
    const date = meeting.event.date;
    const without = pending.filter((entry) => entry.blockId !== meeting.blockId);
    const eligible =
        date >= since &&
        date < today &&
        meeting.event.status !== "cancelled" &&
        meeting.event.status !== "removed" &&
        !meeting.hasConclusion;
    if (!eligible) {
        return without;
    }
    const entry: PendingMeeting = {
        blockId: meeting.blockId,
        date,
        title: meeting.event.title
    };
    const index = without.findIndex((item) => item.date > date);
    if (index === -1) {
        return [...without, entry];
    }
    return [...without.slice(0, index), entry, ...without.slice(index)];
}

/** Groups events by their local date, sorted by start within each day. */
export function groupByDate(events: MeetingEvent[]): Map<string, MeetingEvent[]> {
    const grouped = new Map<string, MeetingEvent[]>();
    for (const event of events) {
        const list = grouped.get(event.date) ?? [];
        list.push(event);
        grouped.set(event.date, list);
    }
    for (const list of grouped.values()) {
        list.sort((left, right) => left.start.localeCompare(right.start));
    }
    return grouped;
}

function emptyStored(blockId: string, docId: string, event: MeetingEvent): StoredMeeting {
    return {
        blockId,
        docId,
        titleBlockId: null,
        event,
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [] as ActionItem[]
    };
}

/**
 * Writes one sync window's events into their daily notes.
 *
 * Reads every note in the window first, so a meeting rescheduled to another
 * day is found in its old document and moved (never duplicated). A failed
 * move keeps the original block and flags it rather than losing user
 * content. New meetings are capped per day (default 50).
 */
export async function applyMeetings(
    notebook: string,
    eventsByDate: Map<string, MeetingEvent[]>,
    options: ApplyOptions,
    deps: ApplyDeps
): Promise<ApplyResult> {
    const result: ApplyResult = {
        created: 0,
        updated: 0,
        moved: 0,
        removed: 0,
        skipped: 0,
        pending: []
    };
    const dates = [...options.dates].sort();
    const index = new Map<string, StoredMeeting>();
    const stored: StoredMeeting[] = [];
    for (const date of dates) {
        const docId = await deps.findDailyNote(notebook, date);
        if (docId === null) {
            continue;
        }
        for (const meeting of await deps.listMeetingBlocks(docId)) {
            index.set(meetingKey(meeting.event), meeting);
            stored.push(meeting);
        }
    }
    // Same UID + occurrence across accounts is one meeting. When the winner
    // changes, adopt the existing block instead of inserting a second one.
    const crossIndex = new Map<string, StoredMeeting>();
    for (const meeting of stored) {
        const key = `${meeting.event.uid}|${meeting.event.recurrenceId}`;
        if (!crossIndex.has(key)) {
            crossIndex.set(key, meeting);
        }
    }

    const cap = options.maxPerDay ?? 50;
    for (const date of dates) {
        const events = [...(eventsByDate.get(date) ?? [])].sort((left, right) =>
            left.start.localeCompare(right.start)
        );
        if (events.length === 0) {
            continue;
        }
        let docId = await deps.findDailyNote(notebook, date);
        if (docId === null) {
            if (!options.autoCreateDailyNote) {
                result.skipped += events.length;
                continue;
            }
            docId = await deps.ensureDailyNote(notebook, date);
        }
        const limited = events.slice(0, cap);
        result.skipped += events.length - limited.length;
        for (const event of limited) {
            const key = meetingKey(event);
            const crossKey = `${event.uid}|${event.recurrenceId}`;
            const existing = index.get(key);
            if (existing !== undefined) {
                if (existing.docId !== docId) {
                    const moved = await deps.relocateMeeting(existing, docId, event);
                    if (!moved) {
                        await deps.setReschedulePending(existing.blockId, true);
                        result.skipped += 1;
                        continue;
                    }
                    const relocated: StoredMeeting = { ...existing, docId };
                    await deps.updateMeetingMeta(relocated, event);
                    await deps.setReschedulePending(existing.blockId, false);
                    index.set(key, relocated);
                    result.moved += 1;
                    continue;
                }
                await deps.updateMeetingMeta(existing, event);
                result.updated += 1;
                continue;
            }
            const adopted = crossIndex.get(crossKey);
            if (adopted !== undefined) {
                if (adopted.docId !== docId) {
                    const moved = await deps.relocateMeeting(adopted, docId, event);
                    if (!moved) {
                        await deps.setReschedulePending(adopted.blockId, true);
                        result.skipped += 1;
                        continue;
                    }
                    const relocated: StoredMeeting = { ...adopted, docId };
                    await deps.updateMeetingMeta(relocated, event);
                    await deps.setReschedulePending(adopted.blockId, false);
                    index.set(key, relocated);
                    crossIndex.set(crossKey, relocated);
                    result.moved += 1;
                    continue;
                }
                await deps.updateMeetingMeta(adopted, event);
                index.set(key, adopted);
                result.updated += 1;
                continue;
            }
            const blockId = await deps.insertMeeting(docId, event);
            const created = emptyStored(blockId, docId, event);
            index.set(key, created);
            crossIndex.set(crossKey, created);
            stored.push(created);
            result.created += 1;
        }
    }

    for (const meeting of stored) {
        if (meeting.event.date >= options.today) {
            continue;
        }
        if (meeting.hasConclusion) {
            continue;
        }
        if (meeting.event.status === "cancelled" || meeting.event.status === "removed") {
            continue;
        }
        result.pending.push({
            blockId: meeting.blockId,
            date: meeting.event.date,
            title: meeting.event.title
        });
    }
    return result;
}

/**
 * Marks stored meetings that vanished from the calendar as `removed`, but
 * only after a targeted href check confirms 404. Network/auth/server errors
 * ("unknown") keep the previous status.
 */
export async function markDisappeared(
    meetings: StoredMeeting[],
    events: MeetingEvent[],
    exists: (href: string) => Promise<"exists" | "missing" | "unknown">,
    deps: Pick<ApplyDeps, "setMeetingStatus">
): Promise<number> {
    const present = new Set(events.map(meetingKey));
    let removed = 0;
    for (const meeting of meetings) {
        if (present.has(meetingKey(meeting.event))) {
            continue;
        }
        const state = await exists(meeting.event.href);
        if (state === "missing") {
            await deps.setMeetingStatus(meeting.blockId, "removed");
            removed += 1;
        }
    }
    return removed;
}
