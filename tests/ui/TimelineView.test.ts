import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task, TaskFilter } from "@/model/tasks";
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
        reminderDueIcon: "提醒时间到了"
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

function meetingEvent(overrides: Partial<import("@/model/calendar/types").MeetingEvent> = {}) {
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
        status: "confirmed" as const,
        rrule: "",
        ...overrides
    };
}

function meeting(overrides: Partial<import("@/model/calendar/meetings").StoredMeeting> = {}) {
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

describe("TimelineView", () => {
    it("renders custom priority names in its badges", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [
                    task("a", "2026-12-07", { priority: "0" }),
                    task("b", "2026-12-07", { priority: "0" })
                ],
                filter,
                onOpenDetail: vi.fn()
            }
        });

        expect(getByTestId("timeline-day-2026-12-07").textContent).toContain("紧急");
    });

    it("lists every title in a same-day card", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("Task a");
        expect(card.textContent).toContain("Task b");
        expect(card.textContent).toContain("同日 2 项");
    });

    it("shows three titles plus the remaining count on a busy day", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: ["a", "b", "c", "d"].map((id) => task(id, "2026-12-07")),
                filter,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("Task a");
        expect(card.textContent).toContain("Task b");
        expect(card.textContent).toContain("Task c");
        expect(card.textContent).not.toContain("Task d");
        expect(card.textContent).toContain("还有 1 项…");
    });

    it("opens a single task's detail on click and keyboard", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TimelineView, {
            props: { tasks: [task("a", "2026-12-07")], filter, onOpenDetail }
        });
        await fireEvent.click(getByTestId("timeline-task-a"));
        expect(onOpenDetail).toHaveBeenCalledWith("a");
        await fireEvent.keyDown(getByTestId("timeline-task-a"), { key: "Enter" });
        expect(onOpenDetail).toHaveBeenCalledTimes(2);
    });

    it("shows today's empty node instead of the empty state when there are no tasks at all", () => {
        const { container, getByTestId, queryByText } = render(TimelineView, {
            props: { tasks: [], filter, onOpenDetail: vi.fn() }
        });
        expect(queryByText("该时间段暂无任务")).toBeNull();
        const node = container.querySelector(".timeline-node.is-today.is-empty-today");
        expect(node?.getAttribute("data-date")).toBe("2026-12-07");
        expect(getByTestId("timeline-today-empty").textContent?.trim()).toBe("今天暂无任务");
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("0 项");
        expect(stats.textContent).toContain("1 天");
        expect(stats.textContent).toContain("1 行");
    });

    it("marks today and renders item, day, and row stats", () => {
        const { container, getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-06")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        expect(container.querySelector(".timeline-node.is-today")).toBeTruthy();
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("2 项");
        expect(stats.textContent).toContain("2 天");
        expect(stats.textContent).toContain("1 行");
    });

    it("draws the future arrow at the future end and the terminal at the oldest end", async () => {
        const { container } = render(TimelineView, {
            props: {
                tasks: [task("a", "2027-01-04"), task("b", "2026-12-29")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        await waitFor(() =>
            expect(container.querySelector(".spine-future-arrow")).toBeTruthy()
        );
        const arrow = container.querySelector(".spine-future-arrow");
        expect(arrow?.getAttribute("marker-end")).toBe("url(#timeline-spine-arrow)");
        const main = container.querySelector(".spine-line:not(.spine-future-arrow)");
        expect(main?.getAttribute("marker-end")).toBeNull();
        expect(container.querySelector(".spine-terminal")).toBeTruthy();
    });

    it("renders the start year and the boundary year as ring nodes", async () => {
        const { container } = render(TimelineView, {
            props: {
                tasks: [task("a", "2027-01-04"), task("b", "2026-12-29")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        await waitFor(() =>
            expect(container.querySelectorAll(".spine-year-label")).toHaveLength(2)
        );
        const labels = [...container.querySelectorAll(".spine-year-label")].map(
            (label) => label.textContent
        );
        expect(labels).toEqual(["2027年", "2026年"]);
        expect(container.querySelectorAll(".spine-year-ring")).toHaveLength(2);
    });

    it("opens the day popover from a same-day card", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId, getByRole } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
                filter,
                onOpenDetail
            }
        });
        await fireEvent.click(getByTestId("timeline-day-2026-12-07"));
        expect(getByRole("dialog")).toBeTruthy();
        await fireEvent.click(getByRole("button", { name: /Task a/ }));
        expect(onOpenDetail).toHaveBeenCalledWith("a");
    });

    it("filters the timeline by year and month from the rail", async () => {
        const { getByTestId, getByText, queryByText } = render(TimelineView, {
            props: {
                tasks: [
                    task("a", "2026-12-07"),
                    task("b", "2026-11-03"),
                    task("c", "2027-01-04")
                ],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        await fireEvent.click(getByTestId("rail-year-2026"));
        expect(getByTestId("timeline-filter").textContent).toContain("2026年");
        expect(getByText("Task a")).toBeTruthy();
        expect(getByText("Task b")).toBeTruthy();
        expect(queryByText("Task c")).toBeNull();

        await fireEvent.click(getByTestId("rail-month-2026-11"));
        expect(getByText("Task b")).toBeTruthy();
        expect(queryByText("Task a")).toBeNull();

        await fireEvent.click(getByTestId("rail-all"));
        expect(getByText("Task c")).toBeTruthy();
    });

    it("jumps to today's month and highlights the today node", async () => {
        const { getByTestId, container } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-11-03")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        await fireEvent.click(getByTestId("rail-month-2026-11"));
        expect(container.querySelector(".timeline-node.is-today")).toBeNull();

        await fireEvent.click(getByTestId("timeline-today-button"));
        await waitFor(() =>
            expect(container.querySelector(".timeline-node.is-today")).toBeTruthy()
        );
        expect(getByTestId("timeline-filter").textContent).toContain("2026年12月");
    });

    it("wraps long histories in a scrollable timeline layer", () => {
        const tasks = Array.from({ length: 30 }, (_, index) => {
            const date = new Date(2026, 10, 1 + index);
            const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            return task(`d${index}`, iso);
        });
        const { container } = render(TimelineView, {
            props: { tasks, filter, onOpenDetail: vi.fn() }
        });
        // 30 November days + today's (empty) node = 31 days → 6 rows of 6.
        expect(container.querySelectorAll(".timeline-row")).toHaveLength(6);
        expect(container.querySelector(".timeline-scroll")).toBeTruthy();
        expect(container.querySelector(".timeline-scroll .timeline-spine")).toBeTruthy();
    });

    it("reflows rows when the canvas narrows and restores them when it widens", async () => {
        const tasks = Array.from({ length: 20 }, (_, index) => {
            const date = new Date(2026, 10, 1 + index);
            const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            return task(`d${index}`, iso);
        });
        const { container } = render(TimelineView, {
            props: { tasks, filter, onOpenDetail: vi.fn() }
        });
        expect(container.querySelectorAll(".timeline-row")).toHaveLength(4);

        // clientWidth includes the scroll container's 2 × 28px padding.
        // 656 → 600px content → 3 nodes fit (3×140 + 2×18 = 456; 4 would need 614).
        const scroll = container.querySelector(".timeline-scroll") as HTMLElement;
        Object.defineProperty(scroll, "clientWidth", { configurable: true, value: 656 });
        window.dispatchEvent(new Event("resize"));

        // 20 November days + today's empty node (2026-12-07) = 21 days.
        await waitFor(() =>
            expect(container.querySelectorAll(".timeline-row")).toHaveLength(7)
        );
        const rows = [...container.querySelectorAll(".timeline-row-inner")].map(
            (row) => row.querySelectorAll(".timeline-node").length
        );
        expect(rows).toEqual([3, 3, 3, 3, 3, 3, 3]);
        expect(container.querySelector(".timeline-spine")?.getAttribute("width")).toBe(
            "656"
        );

        // 1156 → 1100px content → the default packing of five per row returns.
        Object.defineProperty(scroll, "clientWidth", { configurable: true, value: 1156 });
        window.dispatchEvent(new Event("resize"));
        await waitFor(() =>
            expect(container.querySelectorAll(".timeline-row")).toHaveLength(4)
        );
        expect(container.querySelector(".timeline-spine")?.getAttribute("width")).toBe(
            "1156"
        );

        // 56 → 0px of content: a measured but unusable canvas falls back to
        // one node per row instead of the unknown-width default packing.
        Object.defineProperty(scroll, "clientWidth", { configurable: true, value: 56 });
        window.dispatchEvent(new Event("resize"));
        await waitFor(() =>
            expect(container.querySelectorAll(".timeline-row")).toHaveLength(21)
        );
    });

    it("keeps the selected period and open day popover across a resize", async () => {
        const tasks = [
            task("a", "2026-12-07"),
            task("b", "2026-12-07"),
            task("c", "2026-12-06")
        ];
        const { container, getByTestId, getByRole } = render(TimelineView, {
            props: { tasks, filter, onOpenDetail: vi.fn() }
        });
        await fireEvent.click(getByTestId("timeline-day-2026-12-07"));
        expect(getByRole("dialog")).toBeTruthy();

        const scroll = container.querySelector(".timeline-scroll") as HTMLElement;
        // 300 → 244px content → only one node fits → each day gets its own row.
        Object.defineProperty(scroll, "clientWidth", { configurable: true, value: 300 });
        window.dispatchEvent(new Event("resize"));

        await waitFor(() =>
            expect(container.querySelectorAll(".timeline-row")).toHaveLength(2)
        );
        expect(getByRole("dialog")).toBeTruthy();
    });

    it("marks the day trigger expanded and restores focus when the popover closes", async () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
                filter,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        card.focus();
        await fireEvent.click(card);
        expect(card.getAttribute("aria-expanded")).toBe("true");
        await fireEvent.keyDown(document, { key: "Escape" });
        expect(card.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(card);
    });

    it("shows the reminder bell on a due task", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07", { remind: "2026-12-08 18:00" })],
                filter,
                onOpenDetail: vi.fn()
            }
        });

        const bell = getByTestId("timeline-reminder-a");
        expect(bell.getAttribute("aria-label")).toBe("提醒时间到了");
    });

    it("hides the reminder bell for future and acknowledged reminders", () => {
        const { queryByTestId } = render(TimelineView, {
            props: {
                tasks: [
                    task("a", "2026-12-07", { remind: "2026-12-09 10:00" }),
                    task("b", "2026-12-07", {
                        remind: "2026-12-08 18:00",
                        remindAck: "2026-12-08 18:00"
                    })
                ],
                filter,
                onOpenDetail: vi.fn()
            }
        });

        expect(queryByTestId("timeline-reminder-a")).toBeNull();
        expect(queryByTestId("timeline-reminder-b")).toBeNull();
    });

    it("renders a meeting-only day and opens its detail", async () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [],
                meetings: [meeting()],
                filter,
                onOpenDetail: vi.fn(),
                onOpenMeeting
            }
        });
        const item = getByTestId("timeline-meeting-m1");
        expect(item.textContent).toContain("13:30–15:30");
        expect(item.textContent).toContain("周会");
        await fireEvent.click(item);
        expect(onOpenMeeting).toHaveBeenCalledWith("m1");
    });

    it("lists meetings before tasks on a same-day card", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07")],
                meetings: [meeting()],
                filter,
                onOpenDetail: vi.fn(),
                onOpenMeeting: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("同日 2 项");
        const rows = [...card.querySelectorAll(".day-title-list li")].map((row) =>
            row.textContent?.trim()
        );
        expect(rows[0]).toContain("周会");
        expect(rows[1]).toContain("Task a");
    });

    it("opens a meeting from the day popover", async () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId, getByRole } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07"), task("b", "2026-12-07")],
                meetings: [meeting()],
                filter,
                onOpenDetail: vi.fn(),
                onOpenMeeting
            }
        });
        await fireEvent.click(getByTestId("timeline-day-2026-12-07"));
        const dialog = getByRole("dialog");
        expect(dialog.textContent).toContain("3 项");
        const meetingButton = dialog.querySelector(
            '[data-testid="timeline-meeting-m1"]'
        ) as HTMLElement;
        expect(meetingButton.textContent).toContain("周会");
        await fireEvent.click(meetingButton);
        expect(onOpenMeeting).toHaveBeenCalledWith("m1");
    });

    it("keeps meetings visible when task filters hide every task", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [],
                meetings: [meeting()],
                filter: { ...filter, search: "no-such-task" },
                onOpenDetail: vi.fn(),
                onOpenMeeting: vi.fn()
            }
        });
        expect(getByTestId("timeline-meeting-m1")).toBeTruthy();
    });

    it("applies the rail period filter to meetings", async () => {
        const { getByTestId, getByText, queryByText } = render(TimelineView, {
            props: {
                tasks: [],
                meetings: [
                    meeting(),
                    meeting({
                        blockId: "jan",
                        event: meetingEvent({
                            uid: "jan",
                            date: "2027-01-04",
                            start: "2027-01-04 09:00",
                            end: "2027-01-04 10:00",
                            title: "一月会"
                        })
                    })
                ],
                filter,
                onOpenDetail: vi.fn(),
                onOpenMeeting: vi.fn()
            }
        });
        expect(getByText("一月会", { selector: ".tm-title" })).toBeTruthy();
        await fireEvent.click(getByTestId("rail-month-2026-12"));
        expect(getByText("周会", { selector: ".tm-title" })).toBeTruthy();
        expect(queryByText("一月会", { selector: ".tm-title" })).toBeNull();
    });

    it("counts meetings in the timeline stats and year rail", () => {
        const { getByTestId } = render(TimelineView, {
            props: {
                tasks: [task("a", "2026-12-07")],
                meetings: [meeting()],
                filter,
                onOpenDetail: vi.fn(),
                onOpenMeeting: vi.fn()
            }
        });
        const stats = getByTestId("timeline-stats");
        expect(stats.textContent).toContain("2 项");
        expect(getByTestId("rail-year-2026").textContent).toContain("2");
    });
});
