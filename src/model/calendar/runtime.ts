import { get } from "svelte/store";
import { applyMeetings } from "@/model/calendar/apply";
import { checkEventExists, queryEvents } from "@/model/calendar/caldav";
import {
    calendarVisible,
    isMeetingConfigured,
    type CalendarConfig
} from "@/model/calendar/config";
import {
    ensureMeetingSection,
    insertMeeting,
    listMeetingBlocks,
    relocateMeeting,
    setMeetingStatus,
    setReschedulePending,
    updateMeetingMeta
} from "@/model/calendar/meetings";
import { createCalendarScheduler, type CalendarScheduler } from "@/model/calendar/scheduler";
import { syncCalendar, type SyncDeps, type SyncSummary } from "@/model/calendar/sync";
import { todayStr } from "@/model/dates";
import { ensureDailyNote, findDailyNote } from "@/model/dailyNote";
import { settingsStore } from "@/model/settings";
import {
    applyCalendarVisibility,
    applySyncToStore,
    loadWindowMeetings,
    setCalendarSyncing
} from "@/stores/calendarStore";

/** Binds the pure sync pipeline to the real kernel operations. */
export function buildSyncDeps(config: CalendarConfig): SyncDeps {
    const configured = (meetings: Awaited<ReturnType<typeof listMeetingBlocks>>) =>
        meetings.filter((meeting) => isMeetingConfigured(meeting.event, config));
    const applyDeps = {
        findDailyNote,
        ensureDailyNote,
        listMeetingBlocks: async (docId: string) => configured(await listMeetingBlocks(docId)),
        ensureMeetingSection,
        insertMeeting,
        updateMeetingMeta,
        setMeetingStatus,
        relocateMeeting,
        setReschedulePending
    };
    return {
        listEvents: (account, calendarHref, start, end) =>
            queryEvents(account, calendarHref, start, end, {
                includeAllDay: config.includeAllDay
            }),
        listStoredMeetings: async (dates) => {
            const notebook = get(settingsStore).dailyNoteNotebook;
            if (notebook === "") {
                return [];
            }
            const meetings = [];
            for (const date of dates) {
                const docId = await findDailyNote(notebook, date);
                if (docId !== null) {
                    meetings.push(...configured(await listMeetingBlocks(docId)));
                }
            }
            return meetings;
        },
        checkEventExists,
        setMeetingStatus,
        apply: (notebook, grouped, options) =>
            applyMeetings(notebook, grouped, { ...options, maxPerDay: 50 }, applyDeps)
    };
}

/**
 * Runs one sync and publishes it to the board. Does nothing while the
 * calendar is invisible, so an unconfigured install never touches the
 * network.
 */
export async function runCalendarSync(reason: string): Promise<SyncSummary | null> {
    const settings = get(settingsStore);
    const notebook = settings.dailyNoteNotebook;
    const config = settings.calendar;
    applyCalendarVisibility(config);
    if (notebook === "" || !calendarVisible(config)) {
        return null;
    }
    void reason;
    setCalendarSyncing(true);
    try {
        const today = todayStr();
        const summary = await syncCalendar(notebook, config, today, buildSyncDeps(config));
        const meetings = await loadWindowMeetings(notebook, today, config);
        applySyncToStore(summary, meetings, config);
        return summary;
    } catch (error) {
        console.error("[daily-todo] calendar sync failed", error);
        return null;
    } finally {
        setCalendarSyncing(false);
    }
}

export const calendarScheduler: CalendarScheduler = createCalendarScheduler(
    () => get(settingsStore).calendar,
    {
        now: () => new Date(),
        setInterval: (callback, ms) => window.setInterval(callback, ms),
        clearInterval: (id) => window.clearInterval(id),
        sync: async (reason) => {
            await runCalendarSync(reason);
        }
    }
);

/** Starts the scheduler and keeps it in step with settings changes. */
export function startCalendarRuntime(): () => void {
    const unsubscribe = settingsStore.subscribe((settings) => {
        applyCalendarVisibility(settings.calendar);
        calendarScheduler.start();
    });
    return () => {
        calendarScheduler.stop();
        unsubscribe();
    };
}
