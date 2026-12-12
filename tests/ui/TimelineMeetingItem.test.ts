import { fireEvent, render, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import TimelineMeetingItem from "@/ui/TimelineMeetingItem.svelte";

setMessages(
    {
        meetingUntitled: "（无标题会议）",
        meetingAllDay: "全天",
        meetingPending: "待补结论"
    },
    "zh-CN"
);

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        date: "2026-12-07",
        start: "2026-12-07 13:30",
        end: "2026-12-07 15:30",
        allDay: false,
        title: "周会",
        location: "Room 1",
        attendees: [],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function stored(overrides: Partial<StoredMeeting> = {}): StoredMeeting {
    return {
        blockId: "m1",
        docId: "doc-1",
        titleBlockId: null,
        event: event(),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [],
        ...overrides
    };
}

const AFTER = new Date(2026, 11, 7, 18, 0, 0);

describe("TimelineMeetingItem", () => {
    it("shows the time range, title and location", () => {
        const { getByTestId } = render(TimelineMeetingItem, {
            props: { meeting: stored(), current: AFTER, onOpen: vi.fn() }
        });
        const item = getByTestId("timeline-meeting-m1");
        expect(item.textContent).toContain("13:30–15:30");
        expect(item.textContent).toContain("周会");
        expect(item.textContent).toContain("Room 1");
    });

    it("shows 全天 for an all-day event", () => {
        const { getByTestId } = render(TimelineMeetingItem, {
            props: {
                meeting: stored({
                    event: event({
                        allDay: true,
                        start: "2026-12-07 00:00",
                        end: "2026-12-07 23:59"
                    })
                }),
                current: AFTER,
                onOpen: vi.fn()
            }
        });
        expect(getByTestId("timeline-meeting-m1").textContent).toContain("全天");
    });

    it("marks a finished meeting without a conclusion as pending", () => {
        const { getByTestId } = render(TimelineMeetingItem, {
            props: { meeting: stored(), current: AFTER, onOpen: vi.fn() }
        });
        expect(getByTestId("timeline-meeting-m1").textContent).toContain("待补结论");

        const recorded = render(TimelineMeetingItem, {
            props: {
                meeting: stored({ hasConclusion: true }),
                current: AFTER,
                onOpen: vi.fn()
            }
        });
        expect(
            within(recorded.container).getByTestId("timeline-meeting-m1").textContent
        ).not.toContain("待补结论");
    });

    it("opens the meeting with its block id", async () => {
        const onOpen = vi.fn();
        const { getByTestId } = render(TimelineMeetingItem, {
            props: { meeting: stored(), current: AFTER, onOpen }
        });
        await fireEvent.click(getByTestId("timeline-meeting-m1"));
        expect(onOpen).toHaveBeenCalledWith("m1");
    });

    it("falls back to the untitled copy and hides an empty location", () => {
        const { getByTestId } = render(TimelineMeetingItem, {
            props: {
                meeting: stored({ event: event({ title: "", location: "" }) }),
                current: AFTER,
                onOpen: vi.fn()
            }
        });
        const item = getByTestId("timeline-meeting-m1");
        expect(item.textContent).toContain("（无标题会议）");
        expect(item.querySelector(".tm-location")).toBeNull();
    });
});
