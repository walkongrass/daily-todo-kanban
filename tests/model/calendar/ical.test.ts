import { describe, expect, it } from "vitest";
import { expandIcs, localDateTime } from "@/model/calendar/ical";

const SHANGHAI = `BEGIN:VTIMEZONE
TZID:Asia/Shanghai
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0800
TZOFFSETTO:+0800
TZNAME:CST
END:STANDARD
END:VTIMEZONE`;

const NEW_YORK = `BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:DAYLIGHT
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
TZNAME:EDT
END:DAYLIGHT
BEGIN:STANDARD
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
TZNAME:EST
END:STANDARD
END:VTIMEZONE`;

function calendar(body: string, timezone = SHANGHAI): string {
    return [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Test//CalDAV//EN",
        timezone,
        body,
        "END:VCALENDAR"
    ].join("\n");
}

const RANGE_START = new Date(2026, 11, 1, 0, 0, 0);
const RANGE_END = new Date(2027, 0, 1, 0, 0, 0);

function expand(body: string, options = { includeAllDay: false }) {
    return expandIcs(calendar(body), "https://cal.example/e.ics", RANGE_START, RANGE_END, options);
}

describe("expandIcs", () => {
    it("parses a single TZID event into local time and metadata", () => {
        const [event] = expand(`BEGIN:VEVENT
UID:single@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261211T100000
DTEND;TZID=Asia/Shanghai:20261211T110000
SUMMARY:周会
LOCATION:Room 1
ATTENDEE;CN=Alice:mailto:alice@example.com
ATTENDEE:mailto:bob@example.com
END:VEVENT`);
        expect(event).toMatchObject({
            uid: "single@test",
            recurrenceId: "",
            href: "https://cal.example/e.ics",
            allDay: false,
            title: "周会",
            location: "Room 1",
            attendees: ["Alice", "bob@example.com"],
            status: "confirmed"
        });
        expect(localDateTime(event.start)).toEqual({ date: "2026-12-11", stamp: "2026-12-11 10:00" });
        expect(localDateTime(event.end)).toEqual({ date: "2026-12-11", stamp: "2026-12-11 11:00" });
    });

    it("converts UTC events to local time", () => {
        const [event] = expand(`BEGIN:VEVENT
UID:utc@test
DTSTAMP:20261201T000000Z
DTSTART:20261211T020000Z
DTEND:20261211T030000Z
SUMMARY:UTC 会议
END:VEVENT`);
        expect(localDateTime(event.start).stamp).toBe("2026-12-11 10:00");
    });

    it("expands a weekly RRULE inside the range", () => {
        const events = expand(`BEGIN:VEVENT
UID:weekly@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261201T100000
DTEND;TZID=Asia/Shanghai:20261201T110000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:周会
END:VEVENT`);
        expect(events.map((event) => localDateTime(event.start).date)).toEqual([
            "2026-12-01",
            "2026-12-08",
            "2026-12-15"
        ]);
        expect(events.every((event) => event.recurrenceId !== "")).toBe(true);
        expect(new Set(events.map((event) => event.recurrenceId)).size).toBe(3);
    });

    it("skips EXDATE instances", () => {
        const events = expand(`BEGIN:VEVENT
UID:exdate@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261201T100000
DTEND;TZID=Asia/Shanghai:20261201T110000
RRULE:FREQ=WEEKLY;COUNT=3
EXDATE;TZID=Asia/Shanghai:20261208T100000
SUMMARY:周会
END:VEVENT`);
        expect(events.map((event) => localDateTime(event.start).date)).toEqual([
            "2026-12-01",
            "2026-12-15"
        ]);
    });

    it("replaces an instance from a RECURRENCE-ID exception", () => {
        const events = expand(`BEGIN:VEVENT
UID:override@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261201T100000
DTEND;TZID=Asia/Shanghai:20261201T110000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:周会
END:VEVENT
BEGIN:VEVENT
UID:override@test
RECURRENCE-ID;TZID=Asia/Shanghai:20261215T100000
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261215T140000
DTEND;TZID=Asia/Shanghai:20261215T150000
SUMMARY:周会（改期）
END:VEVENT`);
        expect(events.map((event) => localDateTime(event.start).stamp)).toEqual([
            "2026-12-01 10:00",
            "2026-12-08 10:00",
            "2026-12-15 14:00"
        ]);
        expect(events[2].title).toBe("周会（改期）");
    });

    it("drops all-day events unless includeAllDay is set", () => {
        const body = `BEGIN:VEVENT
UID:allday@test
DTSTAMP:20261201T000000Z
DTSTART;VALUE=DATE:20261211
DTEND;VALUE=DATE:20261212
SUMMARY:团建
END:VEVENT`;
        expect(expand(body)).toEqual([]);
        const [event] = expand(body, { includeAllDay: true });
        expect(event.allDay).toBe(true);
        expect(event.title).toBe("团建");
    });

    it("keeps the New York wall clock across DST", () => {
        const events = expandIcs(
            calendar(`BEGIN:VEVENT
UID:dst@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=America/New_York:20260301T090000
DTEND;TZID=America/New_York:20260301T100000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:DST 会议
END:VEVENT`, NEW_YORK),
            "https://cal.example/e.ics",
            new Date(2026, 2, 1, 0, 0, 0),
            new Date(2026, 3, 1, 0, 0, 0),
            { includeAllDay: false }
        );
        // US DST starts on the second Sunday of March (2026-03-08): the
        // 09:00 New York wall clock is EST on Mar 1 (14:00Z) and EDT after.
        expect(events.map((event) => event.start.toISOString())).toEqual([
            "2026-03-01T14:00:00.000Z",
            "2026-03-08T13:00:00.000Z",
            "2026-03-15T13:00:00.000Z"
        ]);
    });

    it("keeps cancelled events with their status", () => {
        const [event] = expand(`BEGIN:VEVENT
UID:cancelled@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261211T100000
DTEND;TZID=Asia/Shanghai:20261211T110000
STATUS:CANCELLED
SUMMARY:取消的会
END:VEVENT`);
        expect(event.status).toBe("cancelled");
    });

    it("filters occurrences outside the range", () => {
        const events = expand(`BEGIN:VEVENT
UID:range@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261201T100000
DTEND;TZID=Asia/Shanghai:20261201T110000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:周会
END:VEVENT`,
        { includeAllDay: false });
        expect(events).toHaveLength(3);
    });
});

describe("localDateTime", () => {
    it("formats a local date and stamp", () => {
        expect(localDateTime(new Date(2026, 11, 11, 9, 5, 0))).toEqual({
            date: "2026-12-11",
            stamp: "2026-12-11 09:05"
        });
    });
});
