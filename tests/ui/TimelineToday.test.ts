import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task, TaskFilter } from "@/model/tasks";
import MobileTimeline from "@/ui/mobile/MobileTimeline.svelte";
import TimelineView from "@/ui/TimelineView.svelte";

vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 9, 9, 0, 0))
}));

setMessages(
    {
        filterAll: "全部",
        filterToday: "今天",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        timelineRecentFirst: "最近在前",
        timelineSameDay: "同日 {count} 项",
        timelineMore: "还有 {count} 项…",
        timelineExpand: "展开",
        timelineEmpty: "该时间段暂无任务",
        timelineTodayEmpty: "今天暂无任务",
        timelineItemCount: "{count} 项",
        timelineDayCount: "{count} 天",
        timelineRowCount: "{count} 行",
        timelineIndex: "时间索引",
        timelineYear: "{year}年",
        monthCurrent: "本月",
        timelineCloseDay: "关闭任务展开层",
        timelineOpenDay: "展开 {date} 的 {count} 项任务",
        meetingPending: "待补结论",
        meetingAllDay: "全天",
        meetingUntitled: "（无标题会议）",
        meetingTomorrow: "明天",
        meetingHistoryEntry: "历史会议",
        reminderDueIcon: "提醒时间到了",
        noTasks: "暂无任务",
        mobileMarkDone: "标记完成",
        mobileMarkUndone: "标记未完成",
        priority1: "高",
        priority2: "中",
        priority3: "低"
    },
    "zh_CN"
);

const filter: TaskFilter = {
    scope: "all",
    priority: "all",
    search: "",
    today: "2026-12-07"
};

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

function meetingEvent(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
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

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

function nodeDates(container: HTMLElement): string[] {
    return [...container.querySelectorAll<HTMLElement>(".timeline-node")].map(
        (node) => node.dataset.date ?? ""
    );
}

describe("TimelineView — today's empty node (desktop)", () => {
    it("keeps the today node unchanged when today already has a task", () => {
        const { container, queryByTestId } = render(TimelineView, {
            props: { tasks: [task("a", "2026-12-07")], filter, onOpenDetail: vi.fn() }
        });
        expect(queryByTestId("timeline-today-empty")).toBeNull();
        const node = container.querySelector(".timeline-node.is-today");
        expect(node).toBeTruthy();
        expect(node?.classList.contains("is-empty-today")).toBe(false);
        expect(container.querySelector(".node-dot.is-today")?.classList.contains("is-empty-today")).toBe(false);
        expect(container.querySelector('[data-testid="timeline-task-a"]')).toBeTruthy();
    });

    it("keeps the today node unchanged when today only has a meeting", () => {
        const { container, queryByTestId } = render(TimelineView, {
            props: {
                tasks: [],
                meetings: [meeting({ event: meetingEvent({ date: "2026-12-07" }) })],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        expect(queryByTestId("timeline-today-empty")).toBeNull();
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeNull();
        expect(container.querySelector(".meeting-node-card")).toBeTruthy();
    });

    it("keeps the stacked day card unchanged when today has a task and a meeting", () => {
        const { container, getByTestId, queryByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07")],
                meetings: [meeting({ event: meetingEvent({ date: "2026-12-07" }) })],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        expect(queryByTestId("timeline-today-empty")).toBeNull();
        expect(getByTestId("timeline-day-2026-12-07")).toBeTruthy();
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeNull();
    });

    it("adds a highlighted empty today node in date order with an empty ring dot and placeholder card", () => {
        const { container, getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("future", "2026-12-10"), task("past", "2026-12-01")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        // Order: future task → today (empty) → past task.
        expect(nodeDates(container)).toEqual(["2026-12-10", "2026-12-07", "2026-12-01"]);
        const node = container.querySelector('.timeline-node[data-date="2026-12-07"]') as HTMLElement;
        expect(node.classList.contains("is-today")).toBe(true);
        expect(node.classList.contains("is-empty-today")).toBe(true);
        // Date label keeps the today format.
        const dateLabel = node.querySelector(".node-date");
        expect(dateLabel?.textContent?.trim()).toBe("今天 · 12/07");
        expect(dateLabel?.classList.contains("is-today")).toBe(true);
        // Dot: today class + empty ring class, and NOT status-meeting.
        const dot = node.querySelector(".node-dot") as HTMLElement;
        expect(dot.classList.contains("is-today")).toBe(true);
        expect(dot.classList.contains("is-empty-today")).toBe(true);
        expect(dot.className).not.toContain("status-meeting");
        expect(dot.className).not.toContain("status-todo");
        // Stem + placeholder card.
        expect(node.querySelector(".node-stem")).toBeTruthy();
        const placeholder = getByTestId("timeline-today-empty");
        expect(placeholder.textContent?.trim()).toBe("今天暂无任务");
        expect(placeholder.classList.contains("node-card")).toBe(true);
        expect(placeholder.classList.contains("is-empty-today")).toBe(true);
        // Stats: items unchanged; days and rows count the displayed node.
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("2 项");
        expect(stats.textContent).toContain("3 天");
        expect(stats.textContent).toContain("1 行");
    });

    it("puts today's empty node first when it is the newest date", () => {
        const { container } = render(TimelineView, {
            props: { tasks: [task("past", "2026-12-01")], filter, onOpenDetail: vi.fn() }
        });
        expect(nodeDates(container)).toEqual(["2026-12-07", "2026-12-01"]);
        const first = container.querySelector(".timeline-node");
        expect(first?.classList.contains("is-empty-today")).toBe(true);
    });

    it("renders the placeholder as non-interactive (no role, no tabindex, no button, click does nothing)", async () => {
        const { container, getByTestId } = render(TimelineView, {
            props: { tasks: [task("a", "2026-12-01")], filter, onOpenDetail: vi.fn() }
        });
        const placeholder = getByTestId("timeline-today-empty");
        expect(placeholder.getAttribute("role")).toBeNull();
        expect(placeholder.getAttribute("tabindex")).toBeNull();
        expect(placeholder.tagName).toBe("DIV");
        expect(placeholder.querySelector("button, a, [role='button']")).toBeNull();
        expect(document.activeElement).not.toBe(placeholder);
        await fireEvent.click(placeholder);
        await fireEvent.keyDown(placeholder, { key: "Enter" });
        expect(container.querySelector('[role="dialog"]')).toBeNull();
        expect(container.querySelector("[aria-haspopup='dialog']")).toBeNull();
    });

    it("adds today only when the selected period includes today", async () => {
        const { container, getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("nov", "2026-11-03"), task("jan", "2027-01-04")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        // all → today's placeholder present.
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeTruthy();

        // 2026 year includes today (2026-12-07) → present.
        await fireEvent.click(getByTestId("rail-year-2026"));
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeTruthy();
        expect(nodeDates(container)).toEqual(["2026-12-07", "2026-11-03"]);

        // 2026-11 month excludes today → no today node, no placeholder.
        await fireEvent.click(getByTestId("rail-month-2026-11"));
        expect(container.querySelector(".timeline-node.is-today")).toBeNull();
        expect(container.querySelector('[data-testid="timeline-today-empty"]')).toBeNull();
        expect(nodeDates(container)).toEqual(["2026-11-03"]);

        // 2027 year excludes today → no today node.
        await fireEvent.click(getByTestId("rail-year-2027"));
        expect(container.querySelector(".timeline-node.is-today")).toBeNull();
        expect(nodeDates(container)).toEqual(["2027-01-04"]);

        // Back to all → today returns.
        await fireEvent.click(getByTestId("rail-all"));
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeTruthy();
        expect(nodeDates(container)).toEqual(["2027-01-04", "2026-12-07", "2026-11-03"]);
    });

    it("keeps the period empty state when the selected period excludes today and has no items", async () => {
        const { container, getByTestId, rerender, queryByText } = render(TimelineView, {
            props: {
                tasks: [task("nov", "2026-11-03"), task("today", "2026-12-07")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        // Pick November, then the task list is filtered down to nothing (e.g. a search filter).
        await fireEvent.click(getByTestId("rail-month-2026-11"));
        await rerender({ tasks: [], filter, onOpenDetail: vi.fn() });
        expect(queryByText("该时间段暂无任务")).toBeTruthy();
        expect(container.querySelector(".timeline-node")).toBeNull();
        expect(container.querySelector('[data-testid="timeline-today-empty"]')).toBeNull();
        // In "all" the same empty data shows today's placeholder instead of the period empty text.
        await fireEvent.click(getByTestId("rail-all"));
        expect(queryByText("该时间段暂无任务")).toBeNull();
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeTruthy();
    });

    it("shows the placeholder when filters remove today's tasks, and restores the cards when cleared", async () => {
        const props = { tasks: [task("today", "2026-12-07"), task("other", "2026-12-01")], filter, onOpenDetail: vi.fn() };
        const { container, rerender, getByTestId, queryByTestId } = render(TimelineView, { props });
        expect(queryByTestId("timeline-today-empty")).toBeNull();
        expect(container.querySelector('[data-testid="timeline-task-today"]')).toBeTruthy();

        // Simulate a search / priority filter hiding today's task.
        await rerender({ ...props, tasks: [task("other", "2026-12-01")] });
        expect(getByTestId("timeline-today-empty").textContent?.trim()).toBe("今天暂无任务");
        expect(container.querySelector('[data-testid="timeline-task-today"]')).toBeNull();
        expect(getByTestId("timeline-stats").textContent).toContain("1 项");
        expect(getByTestId("timeline-stats").textContent).toContain("2 天");

        // Clearing the filter restores the real card and removes the placeholder.
        await rerender({ ...props, tasks: [task("today", "2026-12-07"), task("other", "2026-12-01")] });
        expect(queryByTestId("timeline-today-empty")).toBeNull();
        expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeNull();
        expect(container.querySelector('[data-testid="timeline-task-today"]')).toBeTruthy();
    });

    it("shows only today's empty node when the whole library is empty (all) and the stats count it", () => {
        const { container, getByTestId } = render(TimelineView, {
            props: { tasks: [], filter, onOpenDetail: vi.fn() }
        });
        expect(nodeDates(container)).toEqual(["2026-12-07"]);
        expect(getByTestId("timeline-today-empty")).toBeTruthy();
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("0 项");
        expect(stats.textContent).toContain("1 天");
        expect(stats.textContent).toContain("1 行");
        // Rail counts are unaffected (no extra month/year entries).
        expect(container.querySelectorAll(".rail-item").length).toBeGreaterThanOrEqual(1);
        expect(container.querySelector('[data-testid^="rail-month-"]')).toBeNull();
    });

    it("jumps to today from another month and flashes the placeholder card", async () => {
        const { container, getByTestId } = render(TimelineView, {
            props: { tasks: [task("nov", "2026-11-03")], filter, onOpenDetail: vi.fn() }
        });
        await fireEvent.click(getByTestId("rail-month-2026-11"));
        expect(container.querySelector(".timeline-node.is-today")).toBeNull();

        await fireEvent.click(getByTestId("timeline-today-button"));
        await waitFor(() => expect(container.querySelector(".timeline-node.is-today.is-empty-today")).toBeTruthy());
        expect(getByTestId("timeline-filter").textContent).toContain("2026年12月");
        const placeholder = getByTestId("timeline-today-empty");
        expect(placeholder.classList.contains("is-flash")).toBe(true);
    });

    it("draws the spine through today's empty dot and keeps year nodes", async () => {
        const { container } = render(TimelineView, {
            props: {
                tasks: [task("future", "2027-01-04"), task("past", "2026-11-03")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        await waitFor(() => expect(container.querySelector(".timeline-spine")).toBeTruthy());
        // The empty today node's dot participates in the spine.
        expect(container.querySelectorAll(".timeline-node[data-date] .node-dot")).toHaveLength(3);
        await waitFor(() =>
            expect(container.querySelectorAll(".spine-year-label")).toHaveLength(2)
        );
        expect([...container.querySelectorAll(".spine-year-label")].map((el) => el.textContent)).toEqual([
            "2027年",
            "2026年"
        ]);
    });
});

describe("MobileTimeline — today's empty placeholder", () => {
    const NOW = new Date(2026, 11, 11, 12, 0, 0);

    function mobileProps(overrides: Record<string, unknown> = {}) {
        return {
            tasks: [] as Task[],
            meetings: [] as StoredMeeting[],
            calendarVisible: true,
            now: NOW,
            ...overrides
        };
    }

    it("renders today's group header and placeholder when today is empty, with no interactions", () => {
        const { container, getByTestId, queryByText } = render(
            MobileTimeline,
            { props: mobileProps({ tasks: [task("p", "2026-12-09")] }) }
        );
        // Newest first: today (empty) before the past task day.
        const days = [...container.querySelectorAll(".mobile-timeline-day")].map(
            (el) => el.getAttribute("data-testid")
        );
        expect(days).toEqual(["mobile-timeline-day-2026-12-11", "mobile-timeline-day-2026-12-09"]);
        const todaySection = getByTestId("mobile-timeline-day-2026-12-11");
        const head = todaySection.querySelector(".mobile-timeline-day-head");
        expect(head?.classList.contains("is-today")).toBe(true);
        expect(head?.textContent?.trim()).toBe("今天 · 12月11日");
        const placeholder = getByTestId("mobile-timeline-today-empty");
        expect(placeholder.textContent?.trim()).toBe("今天暂无任务");
        expect(placeholder.classList.contains("mobile-timeline-today-empty")).toBe(true);
        expect(placeholder.getAttribute("role")).toBeNull();
        expect(placeholder.getAttribute("tabindex")).toBeNull();
        expect(placeholder.querySelector("button, [role='button']")).toBeNull();
        expect(queryByText("该时间段暂无任务")).toBeNull();
    });

    it("places today between future and past task days", () => {
        const { container } = render(MobileTimeline, {
            props: mobileProps({
                tasks: [task("future", "2026-12-15"), task("past", "2026-12-09")]
            })
        });
        const days = [...container.querySelectorAll(".mobile-timeline-day")].map(
            (el) => el.getAttribute("data-testid")
        );
        expect(days).toEqual([
            "mobile-timeline-day-2026-12-15",
            "mobile-timeline-day-2026-12-11",
            "mobile-timeline-day-2026-12-09"
        ]);
    });

    it("keeps today's normal cards when today has a task or a meeting", () => {
        const withTask = render(MobileTimeline, {
            props: mobileProps({ tasks: [task("t1", "2026-12-11")] })
        });
        expect(withTask.queryByTestId("mobile-timeline-today-empty")).toBeNull();
        expect(withTask.container.querySelector('[data-testid="mobile-timeline-day-2026-12-11"]')).toBeTruthy();

        const withMeeting = render(MobileTimeline, {
            props: mobileProps({
                tasks: [],
                meetings: [meeting({ event: meetingEvent({ date: "2026-12-11" }) })]
            })
        });
        expect(withMeeting.queryByTestId("mobile-timeline-today-empty")).toBeNull();
    });

    it("shows only today's group and placeholder when everything is empty (calendar hidden too)", () => {
        const { container, getByTestId } = render(MobileTimeline, {
            props: mobileProps({ tasks: [], meetings: [], calendarVisible: false })
        });
        expect(container.querySelectorAll(".mobile-timeline-day")).toHaveLength(1);
        expect(getByTestId("mobile-timeline-day-2026-12-11")).toBeTruthy();
        expect(getByTestId("mobile-timeline-today-empty")).toBeTruthy();
        expect(container.querySelector(".mobile-timeline-empty")).toBeNull();
        expect(container.querySelector('[data-testid="mobile-history-entry"]')).toBeNull();
    });

    it("hides meetings when the calendar is not visible but still adds today's placeholder", () => {
        const { container, getByTestId } = render(MobileTimeline, {
            props: mobileProps({
                tasks: [task("p", "2026-12-09")],
                meetings: [meeting({ event: meetingEvent({ date: "2026-12-11" }) })],
                calendarVisible: false
            })
        });
        expect(container.querySelectorAll(".mobile-timeline-day")).toHaveLength(2);
        expect(getByTestId("mobile-timeline-today-empty")).toBeTruthy();
        expect(container.textContent).not.toContain("周会");
    });
});
