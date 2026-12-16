import { describe, expect, it } from "vitest";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import type { Task } from "@/model/tasks";
import {
    buildTimelineDays,
    buildTimelineRows,
    buildTimelineSpine,
    groupTasksByDay,
    withEmptyDay
} from "@/model/timeline";

function task(id: string, start: string): Task {
    return {
        id,
        title: `Task ${id}`,
        start,
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-01-01 00:00",
        docId: `doc-${id}`,
        docDate: start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: ""
    };
}

function meetingEvent(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        date: "2026-12-07",
        start: "2026-12-07 10:00",
        end: "2026-12-07 11:00",
        allDay: false,
        title: "周会",
        location: "",
        attendees: [],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function meeting(overrides: Partial<StoredMeeting> = {}): StoredMeeting {
    return {
        blockId: "m1",
        docId: "doc-1",
        titleBlockId: null,
        event: meetingEvent(),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [],
        ...overrides
    };
}

describe("withEmptyDay", () => {
    const a = { date: "2026-12-10", meetings: [], tasks: [] };
    const b = { date: "2026-12-01", meetings: [], tasks: [] };

    it("returns the list unchanged when no date is given or the date already exists", () => {
        const days = [a, b];
        expect(withEmptyDay(days)).toBe(days);
        expect(withEmptyDay(days, "2026-12-10")).toBe(days);
        expect(withEmptyDay(days, "2026-12-01")).toBe(days);
    });

    it("inserts the empty group at its descending-date position without mutating the input", () => {
        const days = [{ ...a }, { ...b }];
        const middle = withEmptyDay(days, "2026-12-07");
        expect(middle.map((day) => day.date)).toEqual(["2026-12-10", "2026-12-07", "2026-12-01"]);
        expect(middle[1]).toEqual({ date: "2026-12-07", meetings: [], tasks: [] });
        expect(days.map((day) => day.date)).toEqual(["2026-12-10", "2026-12-01"]);

        // Newest date → first.
        expect(withEmptyDay(days, "2026-12-20").map((day) => day.date)).toEqual([
            "2026-12-20",
            "2026-12-10",
            "2026-12-01"
        ]);
        // Oldest date → last.
        expect(withEmptyDay(days, "2026-11-15").map((day) => day.date)).toEqual([
            "2026-12-10",
            "2026-12-01",
            "2026-11-15"
        ]);
        // Empty input → single empty group.
        expect(withEmptyDay([], "2026-12-07")).toEqual([{ date: "2026-12-07", meetings: [], tasks: [] }]);
    });
});

describe("buildTimelineDays with ensureDate (today placeholder)", () => {
    it("keeps the existing 2-argument behaviour (no empty day is injected)", () => {
        const days = buildTimelineDays([task("a", "2026-12-01")], []);
        expect(days.map((day) => day.date)).toEqual(["2026-12-01"]);
        expect(groupTasksByDay([task("b", "2026-12-02")]).map((day) => day.date)).toEqual(["2026-12-02"]);
    });

    it("adds an empty group for ensureDate when that date has neither tasks nor meetings", () => {
        const days = buildTimelineDays(
            [task("future", "2026-12-10"), task("past", "2026-12-01")],
            [],
            "2026-12-07"
        );
        expect(days.map((day) => day.date)).toEqual(["2026-12-10", "2026-12-07", "2026-12-01"]);
        const today = days[1];
        expect(today.tasks).toEqual([]);
        expect(today.meetings).toEqual([]);
    });

    it("puts today first when it is the newest date and last when it is the oldest", () => {
        expect(buildTimelineDays([task("p", "2026-12-01")], [], "2026-12-07").map((d) => d.date)).toEqual([
            "2026-12-07",
            "2026-12-01"
        ]);
        expect(buildTimelineDays([task("f", "2026-12-10")], [], "2026-12-07").map((d) => d.date)).toEqual([
            "2026-12-10",
            "2026-12-07"
        ]);
    });

    it("does not duplicate today when it already has tasks or meetings (or both)", () => {
        const withTask = buildTimelineDays([task("a", "2026-12-07"), task("b", "2026-12-01")], [], "2026-12-07");
        expect(withTask.map((day) => day.date)).toEqual(["2026-12-07", "2026-12-01"]);
        expect(withTask[0].tasks.map((t) => t.id)).toEqual(["a"]);

        const withMeeting = buildTimelineDays([], [meeting({ event: meetingEvent({ date: "2026-12-07" }) })], "2026-12-07");
        expect(withMeeting.map((day) => day.date)).toEqual(["2026-12-07"]);
        expect(withMeeting[0].meetings).toHaveLength(1);
        expect(withMeeting[0].tasks).toEqual([]);

        const withBoth = buildTimelineDays(
            [task("a", "2026-12-07")],
            [meeting({ event: meetingEvent({ date: "2026-12-07" }) })],
            "2026-12-07"
        );
        expect(withBoth).toHaveLength(1);
        expect(withBoth[0].tasks).toHaveLength(1);
        expect(withBoth[0].meetings).toHaveLength(1);
    });

    it("returns only today's empty group when there is no data at all", () => {
        const days = buildTimelineDays([], [], "2026-12-07");
        expect(days).toEqual([{ date: "2026-12-07", meetings: [], tasks: [] }]);
    });

    it("feeds rows and the spine with the injected empty day", () => {
        const days = buildTimelineDays([task("a", "2026-12-10"), task("b", "2026-12-01")], [], "2026-12-07");
        const rows = buildTimelineRows(days, 6);
        expect(rows).toHaveLength(1);
        expect(rows[0].days.map((day) => day.date)).toEqual(["2026-12-10", "2026-12-07", "2026-12-01"]);

        const layout = [
            {
                ltr: true,
                dots: [
                    { x: 100, y: 50, date: "2026-12-10" as const },
                    { x: 200, y: 50, date: "2026-12-07" as const },
                    { x: 300, y: 50, date: "2026-12-01" as const }
                ]
            }
        ];
        const spine = buildTimelineSpine(layout, 400);
        expect(spine).not.toBeNull();
        expect(spine!.yearNodes.map((node) => node.year)).toEqual(["2026"]);
        expect(spine!.terminal).toEqual({ x: 330, y: 50 });
    });
});
