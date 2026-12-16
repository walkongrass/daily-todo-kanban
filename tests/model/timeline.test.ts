import { describe, expect, it } from "vitest";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import type { Task } from "@/model/tasks";
import {
    buildTimelineDays,
    buildTimelineRows,
    buildTimelineSpine,
    groupTasksByDay,
    groupTasksByYear,
    TIMELINE_NODE_GAP,
    TIMELINE_NODE_MIN_WIDTH,
    TIMELINE_SCROLL_PADDING_X,
    timelineFitPerRow
} from "@/model/timeline";

function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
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
        description: "",
        ...overrides
    };
}

function day(date: string) {
    return { date, tasks: [] as Task[], meetings: [] as StoredMeeting[] };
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

describe("buildTimelineDays", () => {
    it("merges meetings and tasks per day, newest day first", () => {
        const days = buildTimelineDays(
            [task("a", "2026-12-07"), task("b", "2026-12-08")],
            [
                meeting({
                    blockId: "m1",
                    event: meetingEvent({ date: "2026-12-07", uid: "m1" })
                }),
                meeting({
                    blockId: "m2",
                    event: meetingEvent({
                        date: "2026-12-09",
                        uid: "m2",
                        start: "2026-12-09 09:00",
                        end: "2026-12-09 10:00"
                    })
                })
            ]
        );
        expect(days.map((group) => group.date)).toEqual([
            "2026-12-09",
            "2026-12-08",
            "2026-12-07"
        ]);
        const day7 = days[2];
        expect(day7.tasks.map((item) => item.id)).toEqual(["a"]);
        expect(day7.meetings.map((item) => item.blockId)).toEqual(["m1"]);
        expect(days[0].tasks).toEqual([]);
        expect(days[0].meetings.map((item) => item.blockId)).toEqual(["m2"]);
    });

    it("sorts meetings with all-day first, then by start time", () => {
        const days = buildTimelineDays(
            [],
            [
                meeting({
                    blockId: "late",
                    event: meetingEvent({
                        uid: "late",
                        start: "2026-12-07 15:00",
                        end: "2026-12-07 16:00"
                    })
                }),
                meeting({
                    blockId: "all-day",
                    event: meetingEvent({
                        uid: "all-day",
                        start: "2026-12-07 00:00",
                        end: "2026-12-07 23:59",
                        allDay: true
                    })
                }),
                meeting({
                    blockId: "early",
                    event: meetingEvent({
                        uid: "early",
                        start: "2026-12-07 09:00",
                        end: "2026-12-07 10:00"
                    })
                })
            ]
        );
        expect(days).toHaveLength(1);
        expect(days[0].meetings.map((item) => item.blockId)).toEqual([
            "all-day",
            "early",
            "late"
        ]);
    });
});

describe("groupTasksByDay", () => {
    it("groups by start date, newest first, priority-sorted within a day", () => {
        const groups = groupTasksByDay([
            task("a", "2026-12-07", { priority: "2" }),
            task("b", "2026-12-08", { priority: "0" }),
            task("c", "2026-12-07", { priority: "0" })
        ]);
        expect(groups.map((group) => group.date)).toEqual(["2026-12-08", "2026-12-07"]);
        expect(groups[1].tasks.map((item) => item.id)).toEqual(["c", "a"]);
    });
});

describe("buildTimelineRows", () => {
    it("returns no rows for no days", () => {
        expect(buildTimelineRows([])).toEqual([]);
    });

    it("packs 20 days into four serpentine rows of five", () => {
        const days = Array.from({ length: 20 }, (_, index) =>
            day(`2026-12-${String(20 - index).padStart(2, "0")}`)
        );
        const rows = buildTimelineRows(days);
        expect(rows.map((row) => row.days.length)).toEqual([5, 5, 5, 5]);
        expect(rows.map((row) => row.ltr)).toEqual([true, false, true, false]);
    });

    it("splits seven days into two rows", () => {
        const days = Array.from({ length: 7 }, (_, index) =>
            day(`2026-12-${String(10 - index).padStart(2, "0")}`)
        );
        expect(buildTimelineRows(days).map((row) => row.days.length)).toEqual([4, 3]);
    });

    it("keeps at most six days per row and lets long histories exceed four rows", () => {
        const days = Array.from({ length: 30 }, (_, index) =>
            day(`2026-12-${String(30 - index).padStart(2, "0")}`)
        );
        const rows = buildTimelineRows(days);
        expect(rows).toHaveLength(5);
        expect(rows.every((row) => row.days.length <= 6)).toBe(true);
    });
});

describe("timelineFitPerRow", () => {
    it("uses the default packing when the canvas width is unknown", () => {
        expect(timelineFitPerRow(null)).toBe(6);
        expect(timelineFitPerRow(Number.NaN)).toBe(6);
    });

    it("caps wide canvases at six nodes per row", () => {
        expect(timelineFitPerRow(1600)).toBe(6);
        expect(timelineFitPerRow(4000)).toBe(6);
    });

    it("fits as many nodes as keep the minimum width and gap", () => {
        const two = TIMELINE_NODE_MIN_WIDTH * 2 + TIMELINE_NODE_GAP;
        expect(timelineFitPerRow(two)).toBe(2);
        expect(timelineFitPerRow(two - 1)).toBe(1);

        const five = TIMELINE_NODE_MIN_WIDTH * 5 + TIMELINE_NODE_GAP * 4;
        expect(timelineFitPerRow(five)).toBe(5);
        expect(timelineFitPerRow(five - 1)).toBe(4);
    });

    it("falls back to one node per row on very narrow canvases", () => {
        expect(timelineFitPerRow(TIMELINE_NODE_MIN_WIDTH)).toBe(1);
        expect(timelineFitPerRow(10)).toBe(1);
        // A measured canvas with no room for a node is not "unknown": a card
        // wider than the canvas would overlap its neighbours.
        expect(timelineFitPerRow(0)).toBe(1);
        expect(timelineFitPerRow(-5)).toBe(1);
        expect(TIMELINE_NODE_MIN_WIDTH).toBe(140);
        expect(TIMELINE_NODE_GAP).toBe(18);
        expect(TIMELINE_SCROLL_PADDING_X).toBe(28);
    });
});

describe("buildTimelineRows with a fitted per-row cap", () => {
    const twentyDays = Array.from({ length: 20 }, (_, index) =>
        day(`2026-12-${String(20 - index).padStart(2, "0")}`)
    );
    const sevenDays = Array.from({ length: 7 }, (_, index) =>
        day(`2026-12-${String(10 - index).padStart(2, "0")}`)
    );

    it("wraps into more serpentine rows when the canvas fits three nodes", () => {
        const rows = buildTimelineRows(twentyDays, 3);
        expect(rows.map((row) => row.days.length)).toEqual([3, 3, 3, 3, 3, 3, 2]);
        expect(rows.map((row) => row.ltr)).toEqual([
            true,
            false,
            true,
            false,
            true,
            false,
            true
        ]);
    });

    it("puts one day on each row when only one node fits", () => {
        expect(buildTimelineRows(sevenDays, 1).map((row) => row.days.length)).toEqual([
            1, 1, 1, 1, 1, 1, 1
        ]);
    });

    it("keeps the default packing when the cap exceeds what the default uses", () => {
        const rows = buildTimelineRows(sevenDays, 6);
        expect(rows.map((row) => row.days.length)).toEqual([4, 3]);
    });

    it("clamps out-of-range caps safely", () => {
        expect(buildTimelineRows(sevenDays, 0).map((row) => row.days.length)).toEqual([
            1, 1, 1, 1, 1, 1, 1
        ]);
        expect(buildTimelineRows(sevenDays, 99).map((row) => row.days.length)).toEqual([
            4, 3
        ]);
        expect(buildTimelineRows(sevenDays, Number.NaN).map((row) => row.days.length)).toEqual([
            4, 3
        ]);
    });
});

describe("groupTasksByYear", () => {
    it("groups years and months newest first with counts", () => {
        expect(
            groupTasksByYear([
                task("a", "2026-12-01"),
                task("b", "2026-12-08"),
                task("c", "2026-11-03"),
                task("d", "2027-01-04")
            ])
        ).toEqual([
            { year: "2027", count: 1, months: [{ month: "01", count: 1 }] },
            {
                year: "2026",
                count: 3,
                months: [
                    { month: "12", count: 2 },
                    { month: "11", count: 1 }
                ]
            }
        ]);
    });
});

const dot = (x: number, y: number, date: string) => ({ x, y, date });

describe("buildTimelineSpine", () => {
    it("starts at the future end and closes with a terminal dot at the oldest end", () => {
        const spine = buildTimelineSpine(
            [{ ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] }],
            400
        );
        expect(spine).not.toBeNull();
        expect(spine!.path).toBe("M 70 50 L 100 50 L 200 50 L 230 50");
        expect(spine!.futureArrowPath).toBe("M 70 50 L 44 50");
        expect(spine!.terminal).toEqual({ x: 230, y: 50 });
        expect(spine!.yearNodes).toEqual([
            { x: 70, y: 50, year: "2026", atStart: true, labelX: 52 }
        ]);
    });

    it("marks the start year and puts a year node between years", () => {
        const spine = buildTimelineSpine(
            [{ ltr: true, dots: [dot(100, 50, "2027-01-04"), dot(200, 50, "2026-12-29")] }],
            400
        );
        expect(spine!.yearNodes).toEqual([
            { x: 70, y: 50, year: "2027", atStart: true, labelX: 52 },
            { x: 150, y: 50, year: "2026", atStart: false, labelX: 150 }
        ]);
    });

    it("turns at the canvas edge and ends left on an rtl row", () => {
        const spine = buildTimelineSpine(
            [
                { ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] },
                { ltr: false, dots: [dot(300, 150, "2026-12-05"), dot(100, 150, "2026-12-04")] }
            ],
            400
        );
        expect(spine!.path).toContain("Q 380 50 380 60");
        expect(spine!.path).toContain("L 380 140 Q 380 150 370 150");
        expect(spine!.terminal).toEqual({ x: 70, y: 150 });
    });

    it("recomputes edge turns for a narrower canvas", () => {
        const rows = [
            { ltr: true, dots: [dot(100, 50, "2026-12-07"), dot(200, 50, "2026-12-06")] },
            { ltr: false, dots: [dot(300, 150, "2026-12-05"), dot(100, 150, "2026-12-04")] }
        ];
        expect(buildTimelineSpine(rows, 1200)!.path).toContain("Q 1180 50 1180 60");
        expect(buildTimelineSpine(rows, 400)!.path).toContain("Q 380 50 380 60");
    });

    it("returns null when there are no dots", () => {
        expect(buildTimelineSpine([], 400)).toBeNull();
        expect(buildTimelineSpine([{ ltr: true, dots: [] }], 400)).toBeNull();
    });

    it("places a year boundary on the edge when the year changes across a row wrap", () => {
        const spine = buildTimelineSpine(
            [
                { ltr: true, dots: [dot(100, 50, "2026-12-31"), dot(200, 50, "2026-12-30")] },
                { ltr: false, dots: [dot(300, 150, "2025-12-31"), dot(100, 150, "2025-12-30")] }
            ],
            400
        );
        expect(spine!.yearNodes).toEqual([
            { x: 70, y: 50, year: "2026", atStart: true, labelX: 52 },
            { x: 380, y: 100, year: "2025", atStart: false, labelX: 380 }
        ]);
    });

    it("omits year nodes when the first dot has no date", () => {
        const spine = buildTimelineSpine(
            [{ ltr: true, dots: [dot(100, 50, ""), dot(200, 50, "2026-12-07")] }],
            400
        );
        expect(spine!.yearNodes).toEqual([]);
    });
});
