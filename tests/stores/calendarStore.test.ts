import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findDailyNote } from "@/model/dailyNote";
import { listMeetingBlocks } from "@/model/calendar/meetings";
import { normalizeCalendarConfig } from "@/model/calendar/config";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import type { SyncSummary } from "@/model/calendar/sync";
import {
    applyCalendarVisibility,
    applySyncToStore,
    calendarStore,
    EMPTY_CALENDAR_VIEW,
    loadWindowMeetings,
    meetingCardStatus,
    meetingStatusKey
} from "@/stores/calendarStore";

vi.mock("@/model/dailyNote", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/dailyNote")>();
    return { ...actual, findDailyNote: vi.fn() };
});

vi.mock("@/model/calendar/meetings", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/calendar/meetings")>();
    return { ...actual, listMeetingBlocks: vi.fn() };
});

const mockedFind = vi.mocked(findDailyNote);
const mockedList = vi.mocked(listMeetingBlocks);

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1@example",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        date: "2026-12-11",
        start: "2026-12-11 10:00",
        end: "2026-12-11 11:00",
        allDay: false,
        title: "周会",
        location: "",
        attendees: [],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function stored(overrides: Partial<StoredMeeting> = {}): StoredMeeting {
    return {
        blockId: "c1",
        docId: "doc-1",
        titleBlockId: null,
        event: event(),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [],
        ...overrides
    };
}

function config(accounts: unknown[] = [], overrides: Record<string, unknown> = {}) {
    return normalizeCalendarConfig({ accounts, ...overrides });
}

function account(id: string, selected = true) {
    return {
        id,
        name: id,
        serverUrl: "https://cal.example/dav",
        username: "u",
        password: "p",
        enabled: true,
        calendars: [{ href: `https://cal.example/dav/${id}/`, displayName: id, selected }]
    };
}

beforeEach(() => {
    calendarStore.set({ ...EMPTY_CALENDAR_VIEW, meetings: [] });
    vi.clearAllMocks();
});

describe("meetingCardStatus", () => {
    const now = new Date(2026, 11, 11, 12, 0, 0);

    it("derives upcoming, ongoing, pending and recorded from time and content", () => {
        expect(meetingCardStatus(stored(), new Date(2026, 11, 11, 9, 0, 0))).toBe("upcoming");
        expect(meetingCardStatus(stored(), new Date(2026, 11, 11, 10, 30, 0))).toBe("ongoing");
        expect(meetingCardStatus(stored(), now)).toBe("pending");
        expect(meetingCardStatus(stored({ hasConclusion: true }), now)).toBe("recorded");
    });

    it("treats cancelled and removed as cancelled", () => {
        expect(meetingCardStatus(stored({ event: event({ status: "cancelled" }) }), now)).toBe(
            "cancelled"
        );
        expect(meetingCardStatus(stored({ event: event({ status: "removed" }) }), now)).toBe(
            "cancelled"
        );
    });
});

describe("meetingStatusKey", () => {
    const now = new Date(2026, 11, 11, 12, 0, 0);

    it("maps every state to its i18n key, including removed", () => {
        expect(meetingStatusKey(stored(), new Date(2026, 11, 11, 9, 0, 0))).toBe("meetingUpcoming");
        expect(meetingStatusKey(stored(), new Date(2026, 11, 11, 10, 30, 0))).toBe("meetingOngoing");
        expect(meetingStatusKey(stored(), now)).toBe("meetingPending");
        expect(meetingStatusKey(stored({ hasConclusion: true }), now)).toBe("meetingRecorded");
        expect(meetingStatusKey(stored({ event: event({ status: "cancelled" }) }), now)).toBe(
            "meetingCancelled"
        );
        expect(meetingStatusKey(stored({ event: event({ status: "removed" }) }), now)).toBe(
            "meetingRemoved"
        );
    });
});

describe("loadWindowMeetings", () => {
    it("merges the meeting blocks of every day in the configured window", async () => {
        mockedFind.mockImplementation(async (_notebook, date) => {
            if (date === "2026-12-11") {
                return "doc-11";
            }
            if (date === "2026-12-13") {
                return "doc-13";
            }
            return null;
        });
        mockedList.mockImplementation(async (docId) => {
            if (docId === "doc-11") {
                return [
                    stored({
                        event: event({ calendarHref: "https://cal.example/dav/a1/" })
                    })
                ];
            }
            return [
                stored({
                    blockId: "c-future",
                    docId: "doc-13",
                    event: event({
                        uid: "future",
                        calendarHref: "https://cal.example/dav/a1/",
                        date: "2026-12-13",
                        start: "2026-12-13 09:00",
                        end: "2026-12-13 10:00"
                    })
                })
            ];
        });
        const meetings = await loadWindowMeetings(
            "nb",
            "2026-12-11",
            config([account("a1")], { backfillDays: 2, forwardDays: 2 })
        );
        expect(meetings.map((meeting) => meeting.blockId)).toEqual(["c1", "c-future"]);
        expect(mockedFind).toHaveBeenCalledTimes(5);
        expect(mockedFind).toHaveBeenCalledWith("nb", "2026-12-09");
        expect(mockedFind).toHaveBeenCalledWith("nb", "2026-12-13");
    });

    it("loads only today when no configuration is passed", async () => {
        mockedFind.mockResolvedValueOnce("doc-1");
        mockedList.mockResolvedValueOnce([stored()]);
        await expect(loadWindowMeetings("nb", "2026-12-11")).resolves.toEqual([stored()]);
        expect(mockedFind).toHaveBeenCalledTimes(1);
        expect(mockedFind).toHaveBeenCalledWith("nb", "2026-12-11");
    });

    it("skips a day without a note without listing blocks", async () => {
        mockedFind.mockResolvedValue(null);
        await expect(
            loadWindowMeetings(
                "nb",
                "2026-12-11",
                config([account("a1")], { backfillDays: 0, forwardDays: 0 })
            )
        ).resolves.toEqual([]);
        expect(mockedList).not.toHaveBeenCalled();
    });

    it("issues one lookup per day for a 91-day window", async () => {
        mockedFind.mockResolvedValue(null);
        await loadWindowMeetings(
            "nb",
            "2026-12-11",
            config([account("a1")], { backfillDays: 90, forwardDays: 0 })
        );
        expect(mockedFind).toHaveBeenCalledTimes(91);
    });

});

describe("applySyncToStore", () => {
    it("publishes visibility, today's meetings, pending, failures and account count", () => {
        const summary: SyncSummary = {
            perAccount: [
                { accountId: "a1", status: "ok", events: [] },
                { accountId: "a2", status: "unauthorized", events: [] }
            ],
            created: 0,
            updated: 0,
            moved: 0,
            removed: 0,
            skipped: 0,
            pending: [{ blockId: "p1", date: "2026-12-10", title: "待补会议" }]
        };
        applySyncToStore(
            summary,
            [stored()],
            config([account("a1"), account("a2")], { backfillDays: 7, forwardDays: 2 })
        );
        const state = get(calendarStore);
        expect(state.visible).toBe(true);
        expect(state.meetings).toEqual([stored()]);
        expect(state.pendingCount).toBe(1);
        expect(state.failedAccountIds).toEqual(["a2"]);
        expect(state.accountCount).toBe(2);
        expect(state.forwardDays).toBe(2);
        expect(state.lastSyncAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    });

    it("records each account's sync status for the settings cards", () => {
        const summary: SyncSummary = {
            perAccount: [
                { accountId: "a1", status: "ok", events: [] },
                { accountId: "a2", status: "unauthorized", events: [] }
            ],
            created: 0,
            updated: 0,
            moved: 0,
            removed: 0,
            skipped: 0,
            pending: []
        };
        applySyncToStore(summary, [], config([account("a1"), account("a2")]));
        expect(get(calendarStore).accountStatuses).toEqual({
            a1: "ok",
            a2: "unauthorized"
        });
        expect(get(calendarStore).failedAccountIds).toEqual(["a2"]);
    });

    it("hides the calendar when no account has a selected calendar", () => {
        applySyncToStore(
            {
                perAccount: [],
                created: 0,
                updated: 0,
                moved: 0,
                removed: 0,
                skipped: 0,
                pending: []
            },
            [],
            config([account("a1", false)])
        );
        expect(get(calendarStore).visible).toBe(false);
        expect(get(calendarStore).meetings).toEqual([]);
    });
});

describe("configuration-driven visibility and filtering", () => {
    it("updates visibility from configuration without waiting for a sync", () => {
        applyCalendarVisibility(config([account("a1")], { forwardDays: 3 }));
        expect(get(calendarStore).visible).toBe(true);
        expect(get(calendarStore).accountCount).toBe(1);
        expect(get(calendarStore).forwardDays).toBe(3);
        applyCalendarVisibility(config([]));
        expect(get(calendarStore).visible).toBe(false);
        expect(get(calendarStore).accountCount).toBe(0);
        expect(get(calendarStore).forwardDays).toBe(0);
    });

    it("drops meetings from disabled accounts and unselected calendars", async () => {
        const kept = stored({
            event: event({ accountId: "a1", calendarHref: "https://cal.example/dav/a1/" })
        });
        const meeting = stored({
            event: event({ accountId: "a2", calendarHref: "https://cal.example/dav/a2/" })
        });
        mockedFind.mockResolvedValueOnce("doc-1");
        mockedList.mockResolvedValueOnce([kept, meeting]);
        const only = await loadWindowMeetings("nb", "2026-12-11", config([account("a1")]));
        expect(only).toHaveLength(1);
        expect(only[0].event.accountId).toBe("a1");
    });
});
