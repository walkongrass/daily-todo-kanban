import { describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { meetingDayLabel, splitMeetingDays } from "@/model/calendar/meetingDays";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";

setMessages({ meetingTomorrow: "明天" }, "zh-CN");

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1",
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

describe("splitMeetingDays", () => {
    const today = "2026-12-11";

    it("drops past meetings and keeps today", () => {
        const past = stored({ blockId: "past", event: event({ date: "2026-12-10" }) });
        const current = stored({ blockId: "today", event: event() });
        const result = splitMeetingDays([past, current], today);
        expect(result.today.map((meeting) => meeting.blockId)).toEqual(["today"]);
        expect(result.future).toEqual([]);
    });

    it("sorts today's meetings with all-day first, then by start", () => {
        const late = stored({
            blockId: "late",
            event: event({ start: "2026-12-11 15:00", end: "2026-12-11 16:00" })
        });
        const allDay = stored({
            blockId: "all-day",
            event: event({
                start: "2026-12-11 00:00",
                end: "2026-12-11 23:59",
                allDay: true
            })
        });
        const early = stored({
            blockId: "early",
            event: event({ start: "2026-12-11 09:00", end: "2026-12-11 10:00" })
        });
        const result = splitMeetingDays([late, early, allDay], today);
        expect(result.today.map((meeting) => meeting.blockId)).toEqual([
            "all-day",
            "early",
            "late"
        ]);
    });

    it("groups future meetings by ascending date, all-day first within a day", () => {
        const day12Late = stored({
            blockId: "12-late",
            event: event({ date: "2026-12-12", start: "2026-12-12 16:00", end: "2026-12-12 17:00" })
        });
        const day12AllDay = stored({
            blockId: "12-all-day",
            event: event({
                date: "2026-12-12",
                start: "2026-12-12 00:00",
                end: "2026-12-12 23:59",
                allDay: true
            })
        });
        const day13 = stored({
            blockId: "13-early",
            event: event({ date: "2026-12-13", start: "2026-12-13 09:00", end: "2026-12-13 10:00" })
        });
        const result = splitMeetingDays([day13, day12Late, day12AllDay], today);
        expect(result.future.map((group) => group.date)).toEqual(["2026-12-12", "2026-12-13"]);
        expect(result.future[0].meetings.map((meeting) => meeting.blockId)).toEqual([
            "12-all-day",
            "12-late"
        ]);
    });
});

describe("meetingDayLabel", () => {
    it("marks tomorrow and localizes other dates", () => {
        expect(meetingDayLabel("2026-12-12", "2026-12-11")).toBe("明天 · 12月12日");
        expect(meetingDayLabel("2026-12-13", "2026-12-11")).toBe("12月13日");
    });
});
