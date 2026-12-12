import { describe, expect, it, vi } from "vitest";
import {
    applyMeetings,
    groupByDate,
    markDisappeared,
    updatePendingAfterConclusion,
    type ApplyDeps,
    type ApplyOptions,
    type PendingMeeting
} from "@/model/calendar/apply";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";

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

function stored(blockId: string, docId: string, meeting: MeetingEvent, overrides: Partial<StoredMeeting> = {}): StoredMeeting {
    return {
        blockId,
        docId,
        titleBlockId: null,
        event: meeting,
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [],
        ...overrides
    };
}

interface Harness {
    deps: ApplyDeps;
    docs: Map<string, string>;
    meetings: Map<string, StoredMeeting[]>;
}

function harness(): Harness {
    const docs = new Map<string, string>();
    const meetings = new Map<string, StoredMeeting[]>();
    const deps: ApplyDeps = {
        findDailyNote: vi.fn(async (_notebook: string, date: string) => docs.get(date) ?? null),
        ensureDailyNote: vi.fn(async (_notebook: string, date: string) => {
            const id = docs.get(date) ?? `doc-${date}`;
            docs.set(date, id);
            return id;
        }),
        listMeetingBlocks: vi.fn(async (docId: string) => meetings.get(docId) ?? []),
        ensureMeetingSection: vi.fn(async (docId: string) => `section-${docId}`),
        insertMeeting: vi.fn(async (docId: string, meeting: MeetingEvent) => {
            const blockId = `new-${meeting.uid}-${meeting.recurrenceId}`;
            const list = meetings.get(docId) ?? [];
            list.push(stored(blockId, docId, meeting));
            meetings.set(docId, list);
            return blockId;
        }),
        updateMeetingMeta: vi.fn(async () => true),
        setMeetingStatus: vi.fn(async () => undefined),
        relocateMeeting: vi.fn(async (meeting: StoredMeeting, targetDocId: string) => {
            const source = meetings.get(meeting.docId) ?? [];
            meetings.set(meeting.docId, source.filter((item) => item.blockId !== meeting.blockId));
            const target = meetings.get(targetDocId) ?? [];
            target.push({ ...meeting, docId: targetDocId });
            meetings.set(targetDocId, target);
            return true;
        }),
        setReschedulePending: vi.fn(async () => undefined)
    };
    return { deps, docs, meetings };
}

const options = (overrides: Partial<ApplyOptions> = {}): ApplyOptions => ({
    autoCreateDailyNote: true,
    dates: ["2026-12-11"],
    today: "2026-12-11",
    ...overrides
});

describe("groupByDate", () => {
    it("groups events per date and sorts by start", () => {
        const grouped = groupByDate([
            event({ uid: "b", start: "2026-12-11 12:00", end: "2026-12-11 13:00" }),
            event({ uid: "a", start: "2026-12-11 09:00", end: "2026-12-11 10:00" }),
            event({ uid: "c", date: "2026-12-10", start: "2026-12-10 08:00", end: "2026-12-10 09:00" })
        ]);
        expect(grouped.get("2026-12-11")?.map((item) => item.uid)).toEqual(["a", "b"]);
        expect(grouped.get("2026-12-10")?.map((item) => item.uid)).toEqual(["c"]);
    });
});

describe("applyMeetings", () => {
    it("creates new meetings in the day's note", async () => {
        const { deps, docs } = harness();
        docs.set("2026-12-11", "doc-d1");
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [event()]]]),
            options(),
            deps
        );
        expect(deps.insertMeeting).toHaveBeenCalledWith("doc-d1", event());
        expect(result).toMatchObject({ created: 1, updated: 0, moved: 0, skipped: 0 });
    });

    it("updates an existing meeting instead of inserting a duplicate", async () => {
        const { deps, docs, meetings } = harness();
        docs.set("2026-12-11", "doc-d1");
        meetings.set("doc-d1", [stored("c1", "doc-d1", event())]);
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [event({ title: "周会（改名）" })]]]),
            options(),
            deps
        );
        expect(deps.insertMeeting).not.toHaveBeenCalled();
        expect(deps.updateMeetingMeta).toHaveBeenCalledWith(
            expect.objectContaining({ blockId: "c1" }),
            expect.objectContaining({ title: "周会（改名）" })
        );
        expect(result).toMatchObject({ created: 0, updated: 1 });
    });

    it("moves a meeting to its new date and updates its metadata", async () => {
        const { deps, docs, meetings } = harness();
        docs.set("2026-12-10", "doc-old");
        docs.set("2026-12-11", "doc-new");
        const oldEvent = event({ date: "2026-12-10", start: "2026-12-10 10:00", end: "2026-12-10 11:00" });
        meetings.set("doc-old", [stored("c1", "doc-old", oldEvent)]);
        const moved = event({ start: "2026-12-11 15:00", end: "2026-12-11 16:00" });
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [moved]]]),
            options({ dates: ["2026-12-10", "2026-12-11"] }),
            deps
        );
        expect(deps.relocateMeeting).toHaveBeenCalledWith(
            expect.objectContaining({ blockId: "c1" }),
            "doc-new",
            moved
        );
        expect(deps.updateMeetingMeta).toHaveBeenCalledWith(
            expect.objectContaining({ blockId: "c1", docId: "doc-new" }),
            moved
        );
        expect(result).toMatchObject({ created: 0, moved: 1 });
    });

    it("keeps the original block and flags it when the move fails", async () => {
        const { deps, docs, meetings } = harness();
        docs.set("2026-12-10", "doc-old");
        docs.set("2026-12-11", "doc-new");
        const oldEvent = event({ date: "2026-12-10", start: "2026-12-10 10:00", end: "2026-12-10 11:00" });
        meetings.set("doc-old", [stored("c1", "doc-old", oldEvent)]);
        vi.mocked(deps.relocateMeeting).mockResolvedValueOnce(false);
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [event({ start: "2026-12-11 15:00", end: "2026-12-11 16:00" })]]]),
            options({ dates: ["2026-12-10", "2026-12-11"] }),
            deps
        );
        expect(deps.setReschedulePending).toHaveBeenCalledWith("c1", true);
        expect(deps.insertMeeting).not.toHaveBeenCalled();
        expect(result.moved).toBe(0);
    });

    it("skips days without a note when auto-create is off", async () => {
        const { deps } = harness();
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [event()]]]),
            options({ autoCreateDailyNote: false }),
            deps
        );
        expect(deps.ensureDailyNote).not.toHaveBeenCalled();
        expect(deps.insertMeeting).not.toHaveBeenCalled();
        expect(result.skipped).toBe(1);
    });

    it("skips a future day without a note when auto-create is off", async () => {
        const { deps } = harness();
        const future = event({
            uid: "future",
            date: "2026-12-13",
            start: "2026-12-13 09:00",
            end: "2026-12-13 10:00"
        });
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-13", [future]]]),
            options({ autoCreateDailyNote: false, dates: ["2026-12-13"] }),
            deps
        );
        expect(deps.ensureDailyNote).not.toHaveBeenCalled();
        expect(deps.insertMeeting).not.toHaveBeenCalled();
        expect(result.skipped).toBe(1);
    });

    it("writes a future meeting into an existing note with auto-create off", async () => {
        const { deps, docs } = harness();
        docs.set("2026-12-13", "doc-13");
        const future = event({
            uid: "future-kept",
            date: "2026-12-13",
            start: "2026-12-13 09:00",
            end: "2026-12-13 10:00"
        });
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-13", [future]]]),
            options({ autoCreateDailyNote: false, dates: ["2026-12-13"] }),
            deps
        );
        expect(deps.ensureDailyNote).not.toHaveBeenCalled();
        expect(deps.insertMeeting).toHaveBeenCalledWith("doc-13", expect.objectContaining({ uid: "future-kept" }));
        expect(result).toMatchObject({ created: 1, skipped: 0 });
    });

    it("creates a future daily note when auto-create is on", async () => {
        const { deps } = harness();
        const future = event({
            uid: "future-created",
            date: "2026-12-13",
            start: "2026-12-13 09:00",
            end: "2026-12-13 10:00"
        });
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-13", [future]]]),
            options({ dates: ["2026-12-13"] }),
            deps
        );
        expect(deps.ensureDailyNote).toHaveBeenCalledWith("nb", "2026-12-13");
        expect(deps.insertMeeting).toHaveBeenCalledWith(
            "doc-2026-12-13",
            expect.objectContaining({ uid: "future-created" })
        );
        expect(result.created).toBe(1);
    });

    it("caps one day at 50 meetings", async () => {
        const { deps, docs } = harness();
        docs.set("2026-12-11", "doc-d1");
        const events = Array.from({ length: 51 }, (_value, index) =>
            event({
                uid: `uid-${index}`,
                start: `2026-12-11 ${String(8 + Math.floor(index / 2)).padStart(2, "0")}:00`,
                end: `2026-12-11 ${String(9 + Math.floor(index / 2)).padStart(2, "0")}:00`
            })
        );
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", events]]),
            options(),
            deps
        );
        expect(deps.insertMeeting).toHaveBeenCalledTimes(50);
        expect(result).toMatchObject({ created: 50, skipped: 1 });
    });

    it("reports only past dates with unfinished conclusions", async () => {
        const { deps, docs, meetings } = harness();
        docs.set("2026-12-10", "doc-10");
        docs.set("2026-12-11", "doc-11");
        docs.set("2026-12-12", "doc-12");
        meetings.set("doc-10", [
            stored("c-past", "doc-10", event({ date: "2026-12-10", uid: "past" }))
        ]);
        meetings.set("doc-11", [
            stored("c-today", "doc-11", event({ uid: "today" })),
            stored("c-cancelled", "doc-11", event({ uid: "cancelled", status: "cancelled" }))
        ]);
        meetings.set("doc-12", [
            stored("c-future", "doc-12", event({ date: "2026-12-12", uid: "future" }))
        ]);
        const result = await applyMeetings(
            "nb",
            new Map(),
            options({ dates: ["2026-12-10", "2026-12-11", "2026-12-12"] }),
            deps
        );
        expect(result.pending).toEqual([
            { blockId: "c-past", date: "2026-12-10", title: "周会" }
        ]);
    });
});

describe("markDisappeared", () => {
    it("marks only href-confirmed 404 events as removed", async () => {
        const { deps } = harness();
        const meetings = [
            stored("gone", "d1", event({ uid: "gone", href: "https://x/gone.ics" })),
            stored("unknown", "d1", event({ uid: "unknown", href: "https://x/unknown.ics" })),
            stored("other", "d1", event({ uid: "other", accountId: "a2" }))
        ];
        const exists = vi.fn(async (href: string) => {
            if (href.endsWith("gone.ics")) {
                return "missing" as const;
            }
            return "unknown" as const;
        });
        const count = await markDisappeared(
            meetings,
            [event({ uid: "kept" })],
            exists,
            deps
        );
        expect(count).toBe(1);
        expect(deps.setMeetingStatus).toHaveBeenCalledWith("gone", "removed");
        expect(deps.setMeetingStatus).toHaveBeenCalledTimes(1);
    });
});

describe("cross-account adoption", () => {
    it("adopts an existing block from another account instead of inserting a duplicate", async () => {
        const { deps, docs, meetings } = harness();
        docs.set("2026-12-11", "doc-1");
        const storedEvent = event({ accountId: "b", uid: "same" });
        meetings.set("doc-1", [stored("block-b", "doc-1", storedEvent)]);
        const winner = event({ accountId: "a", uid: "same" });
        const result = await applyMeetings(
            "nb",
            new Map([["2026-12-11", [winner]]]),
            options(),
            deps
        );
        expect(deps.insertMeeting).not.toHaveBeenCalled();
        expect(deps.updateMeetingMeta).toHaveBeenCalledWith(
            expect.objectContaining({ blockId: "block-b" }),
            winner
        );
        expect(result).toMatchObject({ created: 0, updated: 1 });
    });
});

describe("updatePendingAfterConclusion", () => {
    const pending: PendingMeeting[] = [
        { blockId: "b1", date: "2026-12-08", title: "周会" },
        { blockId: "b3", date: "2026-12-11", title: "评审" }
    ];

    it("removes the entry after a conclusion is saved", () => {
        const meeting = stored("b1", "doc-1", event({ date: "2026-12-08" }), {
            hasConclusion: true
        });
        const result = updatePendingAfterConclusion(pending, meeting, "2026-12-12", "2026-12-05");
        expect(result).toEqual([{ blockId: "b3", date: "2026-12-11", title: "评审" }]);
        expect(result).not.toBe(pending);
    });

    it("restores the entry in date order when the conclusion is cleared", () => {
        const meeting = stored("b2", "doc-2", event({ date: "2026-12-10", title: "客户会" }));
        const result = updatePendingAfterConclusion(pending, meeting, "2026-12-12", "2026-12-05");
        expect(result.map((item) => item.blockId)).toEqual(["b1", "b2", "b3"]);
        expect(result[1]).toEqual({ blockId: "b2", date: "2026-12-10", title: "客户会" });
    });

    it("does not restore a meeting outside the backfill window", () => {
        const meeting = stored("b1", "doc-1", event({ date: "2026-12-04" }));
        const result = updatePendingAfterConclusion([], meeting, "2026-12-12", "2026-12-05");
        expect(result).toEqual([]);
    });

    it("removes an ineligible entry that is somehow listed", () => {
        const listed: PendingMeeting[] = [
            { blockId: "b1", date: "2026-12-12", title: "周会" },
            { blockId: "b2", date: "2026-12-10", title: "评审" }
        ];
        const todayMeeting = stored("b1", "doc-1", event({ date: "2026-12-12" }));
        expect(updatePendingAfterConclusion(listed, todayMeeting, "2026-12-12", "2026-12-05")).toEqual(
            [{ blockId: "b2", date: "2026-12-10", title: "评审" }]
        );
        const cancelled = stored("b2", "doc-2", event({ date: "2026-12-10", status: "cancelled" }));
        expect(updatePendingAfterConclusion(listed, cancelled, "2026-12-12", "2026-12-05")).toEqual(
            [{ blockId: "b1", date: "2026-12-12", title: "周会" }]
        );
    });

    it("is idempotent when the entry is already listed", () => {
        const meeting = stored("b1", "doc-1", event({ date: "2026-12-08" }));
        const once = updatePendingAfterConclusion(pending, meeting, "2026-12-12", "2026-12-05");
        const twice = updatePendingAfterConclusion(once, meeting, "2026-12-12", "2026-12-05");
        expect(twice).toEqual(once);
    });
});
