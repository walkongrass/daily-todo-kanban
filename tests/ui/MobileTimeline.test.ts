import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import type { Task, TaskFilter } from "@/model/tasks";
import MobileTimeline from "@/ui/mobile/MobileTimeline.svelte";

setMessages(
    {
        filterToday: "今天",
        meetingTomorrow: "明天",
        meetingUntitled: "（无标题会议）",
        meetingAllDay: "全天",
        meetingPending: "待补结论",
        meetingHistoryEntry: "历史会议",
        timelineEmpty: "该时间段暂无任务",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        noTasks: "暂无任务",
        mobileMarkDone: "标记完成",
        mobileMarkUndone: "标记未完成"
    },
    "zh-CN"
);

const NOW = new Date(2026, 11, 11, 12, 0, 0);

const filter: TaskFilter = {
    scope: "all",
    priority: "all",
    search: "",
    today: "2026-12-11"
};

function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `任务 ${id}`,
        start,
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-01 10:00",
        docId: "doc-1",
        docDate: start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function meetingEvent(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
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
        location: "Room 1",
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

function props(overrides: Record<string, unknown> = {}) {
    return {
        tasks: [],
        meetings: [],
        calendarVisible: true,
        onOpenDetail: vi.fn(),
        onOpenMeeting: vi.fn(),
        onOpenHistory: vi.fn(),
        onToggleDone: vi.fn(),
        onLongPress: vi.fn(),
        now: NOW,
        ...overrides
    };
}

describe("MobileTimeline", () => {
    it("orders meetings before tasks within a day", () => {
        const { getByTestId } = render(MobileTimeline, {
            props: props({
                tasks: [task("t1", "2026-12-11")],
                meetings: [meeting()]
            })
        });
        const day = getByTestId("mobile-timeline-day-2026-12-11");
        const items = [...day.querySelectorAll(".timeline-meeting-item, [data-testid^='task-']")];
        expect(items[0].getAttribute("data-testid")).toBe("timeline-meeting-m1");
        expect(items[1].getAttribute("data-testid")).toBe("task-t1");
    });

    it("shows a meeting-only day and opens its detail", async () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId } = render(MobileTimeline, {
            props: props({ meetings: [meeting()], onOpenMeeting })
        });
        const item = getByTestId("timeline-meeting-m1");
        expect(item.textContent).toContain("周会");
        await fireEvent.click(item);
        expect(onOpenMeeting).toHaveBeenCalledWith("m1");
    });

    it("opens a task's detail", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(MobileTimeline, {
            props: props({ tasks: [task("t1", "2026-12-11")], onOpenDetail })
        });
        await fireEvent.click(getByTestId("task-t1"));
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("orders days newest first and labels today and tomorrow", () => {
        const { getByTestId, getByText } = render(MobileTimeline, {
            props: props({
                tasks: [task("t1", "2026-12-11"), task("t2", "2026-12-12")],
                meetings: []
            })
        });
        const days = [...document.querySelectorAll("[data-testid^='mobile-timeline-day-']")];
        expect(days.map((day) => day.getAttribute("data-testid"))).toEqual([
            "mobile-timeline-day-2026-12-12",
            "mobile-timeline-day-2026-12-11"
        ]);
        expect(getByText(/今天/)).toBeTruthy();
        expect(getByText(/明天/)).toBeTruthy();
        expect(getByTestId("mobile-timeline-day-2026-12-12")).toBeTruthy();
    });

    it("hides meetings when no calendar is visible", () => {
        const { queryByTestId, getByTestId } = render(MobileTimeline, {
            props: props({
                tasks: [task("t1", "2026-12-11")],
                meetings: [meeting()],
                calendarVisible: false
            })
        });
        expect(queryByTestId("timeline-meeting-m1")).toBeNull();
        expect(getByTestId("task-t1")).toBeTruthy();
    });

    it("shows today's node with a placeholder when there is no item at all", () => {
        const { container, getByTestId } = render(MobileTimeline, { props: props() });
        expect(getByTestId("mobile-timeline-day-2026-12-11")).toBeTruthy();
        const placeholder = getByTestId("mobile-timeline-today-empty");
        expect(placeholder.textContent?.trim()).toBe("今天暂无任务");
        expect(container.querySelector(".mobile-timeline-empty")).toBeNull();
        expect(container.querySelectorAll(".mobile-timeline-day")).toHaveLength(1);
    });

    it("shows the history entry at the top when a calendar is visible and opens it", async () => {
        const onOpenHistory = vi.fn();
        const { getByTestId } = render(MobileTimeline, {
            props: props({ tasks: [task("t1", "2026-12-11")], onOpenHistory })
        });
        const entry = getByTestId("mobile-history-entry");
        expect(entry.textContent).toContain("历史会议");
        const timeline = getByTestId("mobile-timeline");
        expect(timeline.firstElementChild?.contains(entry)).toBe(true);
        await fireEvent.click(entry);
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
    });

    it("renders the history entry as a pill with the shared history icon and no arrow", () => {
        const { getByTestId } = render(MobileTimeline, {
            props: props({ tasks: [task("t1", "2026-12-11")] })
        });
        const entry = getByTestId("mobile-history-entry");
        expect(entry.classList.contains("mobile-history-entry")).toBe(true);
        expect(entry.getAttribute("type")).toBe("button");
        expect(entry.getAttribute("aria-label")).toBe("历史会议");
        const icon = entry.querySelector("svg");
        expect(icon).not.toBeNull();
        expect(icon?.getAttribute("aria-hidden")).toBe("true");
        expect(icon?.getAttribute("viewBox")).toBe("0 0 24 24");
        expect(icon?.querySelectorAll("path")).toHaveLength(3);
        const text = (entry.textContent ?? "").replace(/\s+/g, " ").trim();
        expect(text).toBe("历史会议");
        expect(entry.textContent).not.toContain("›");
    });

    it("hides the history entry when no calendar is visible", () => {
        const { queryByTestId } = render(MobileTimeline, {
            props: props({ calendarVisible: false })
        });
        expect(queryByTestId("mobile-history-entry")).toBeNull();
    });
});
