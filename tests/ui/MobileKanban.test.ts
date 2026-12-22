import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { PendingMeeting } from "@/model/calendar/apply";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import type { Task, TaskFilter, TaskStatus } from "@/model/tasks";
import { columnViewStore } from "@/stores/columnViewStore";
import { DEFAULT_COLUMN_VIEW_PREFS } from "@/ui/columnViewPreference";
import MobileKanban from "@/ui/mobile/MobileKanban.svelte";

setMessages(
    {
        kanbanTitle: "任务看板",
        mobileAllTasks: "全部任务",
        mobileBack: "返回",
        mobileLayoutSwitch: "切换版式",
        mobileLayoutGrouped: "分组",
        mobileLayoutPaged: "分页",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        noTasks: "暂无任务",
        loading: "加载中…",
        loadFailed: "加载失败",
        retry: "重试",
        newTask: "新建任务",
        notebookNotConfigured: "请先选择并配置日记笔记本",
        openSettings: "打开设置",
        meetingColumnTitle: "会议",
        meetingColumnSubtitleFuture: "今天与未来 {count} 天 · 不计入任务统计",
        meetingTomorrow: "明天",
        meetingEmpty: "今天没有会议",
        meetingPendingBanner: "过去 7 天有 {count} 场会议待补结论：{title}",
        meetingPending: "待补结论",
        meetingPendingEntry: "今日待补 {count}",
        meetingPendingHistory: "历史待补 {count}",
        meetingHistoryEntry: "历史会议",
        cancelledStripCount: "已取消 {count}",
        cancelledTasksAria: "已取消任务",
        filterToday: "今天",
        meetingSyncNormal: "日历同步正常",
        meetingSyncFailed: "{count} 个账号同步失败",
        meetingAccountCount: "{count} 个账号",
        meetingLastSync: "上次同步 {time}",
        meetingFixAccounts: "去修复",
        meetingSyncNow: "立即同步",
        meetingSyncing: "同步中…",
        meetingSyncLastData: "上次同步的数据",
        meetingRescheduled: "已改期",
        meetingRecurring: "循环",
        meetingAttendeesCount: "{count} 人",
        meetingUntitled: "（无标题会议）",
        meetingAllDay: "全天",
        meetingUpcoming: "未开始",
        meetingOngoing: "进行中",
        meetingRecorded: "已记录结论",
        meetingCancelled: "已取消",
        meetingRemoved: "已从日历移除",
        mobileMarkDone: "标记完成",
        mobileMarkUndone: "标记未完成",
        priority0: "P0 高",
        priority1: "P1 中",
        priority2: "P2 低",
        columnViewAll: "全部展示",
        columnViewPriority: "按优先级",
        columnViewStart: "按开始日期",
        columnViewDue: "按到期日期",
        columnViewNoDue: "无到期日",
        columnViewAria: "显示方式",
        recentDoneHeading: "最近完成",
        recentDoneRange: "近 7 天",
        recentDoneToday: "今天 {time} 完成",
        recentDoneYesterday: "昨天 {time} 完成",
        recentDoneDate: "{date} 完成",
        recentDoneTodayNoTime: "今天完成",
        recentDoneYesterdayNoTime: "昨天完成",
        recentDoneJustNow: "刚完成",
        privacyLockNow: "已解锁 · 上锁",
        privacyUnlockNow: "解锁",
        privacyUnlockNowAria: "解锁隐私任务"
    },
    "zh-CN"
);

const NOW = new Date(2026, 11, 11, 12, 0, 0);

function task(id: string, status: TaskStatus, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `任务 ${id}`,
        start: "2026-12-05",
        end: "",
        status,
        priority: "2",
        created: "2026-12-05 10:00",
        docId: "doc-1",
        docDate: "2026-12-05",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function filter(): TaskFilter {
    return { scope: "all", priority: "all", search: "", today: "2026-12-11" };
}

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
        location: "Room 1",
        attendees: ["Alice", "Bob"],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function meeting(overrides: Partial<StoredMeeting> = {}): StoredMeeting {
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

function pending(overrides: Partial<PendingMeeting> = {}): PendingMeeting {
    return { blockId: "p1", date: "2026-12-10", title: "昨天的会", ...overrides };
}

function props(overrides: Record<string, unknown> = {}) {
    return {
        tasks: [
            task("t1", "todo"),
            task("t2", "doing"),
            task("t3", "done"),
            task("t4", "cancelled")
        ],
        filter: filter(),
        loading: false,
        error: "",
        notebookConfigured: true,
        calendarVisible: false,
        meetings: [],
        calendarPending: [],
        calendarSyncing: false,
        calendarFailedAccountIds: [],
        calendarAccountCount: 0,
        calendarLastSyncAt: "",
        calendarAccountNames: {},
        calendarCalendarNames: {},
        onClose: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenDetail: vi.fn(),
        onOpenMeeting: vi.fn(),
        onOpenHistory: vi.fn(),
        onCreate: vi.fn(),
        onToggleDone: vi.fn(),
        onLongPress: vi.fn(),
        onSyncNow: vi.fn(),
        onFixAccounts: vi.fn(),
        onRefresh: vi.fn(),
        now: NOW,
        ...overrides
    };
}

function groupIds(): string[] {
    return Array.from(document.querySelectorAll('[data-testid^="mobile-group-"]')).map(
        (element) => element.getAttribute("data-testid") ?? ""
    );
}

beforeEach(() => {
    localStorage.clear();
    columnViewStore.set({ ...DEFAULT_COLUMN_VIEW_PREFS });
});

afterEach(() => {
    localStorage.clear();
});

describe("MobileKanban grouped layout (B)", () => {
    it("renders status groups in the meeting-then-tasks order with counts", () => {
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                calendarAccountCount: 1,
                calendarLastSyncAt: "2026-12-11 11:30"
            })
        });

        expect(groupIds()).toEqual([
            "mobile-group-meeting",
            "mobile-group-todo",
            "mobile-group-doing",
            "mobile-group-done"
        ]);
        expect(document.querySelector('[data-testid="mobile-group-todo"]')?.textContent).toContain(
            "未开始"
        );
        expect(
            document.querySelector('[data-testid="mobile-cancelled-row"]')?.textContent
        ).toContain("已取消 1");
    });

    it("adds month subheadings when a status spans months", () => {
        render(MobileKanban, {
            props: props({
                tasks: [
                    task("t1", "todo", { start: "2026-12-05" }),
                    task("t2", "todo", { start: "2027-01-03" }),
                    task("t3", "doing", { start: "2026-12-06" })
                ]
            })
        });

        expect(document.querySelector('[data-testid="mobile-month-todo-2026-12"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="mobile-month-todo-2027-01"]')).not.toBeNull();
        // A single-month status stays flat, without a redundant month header.
        expect(document.querySelector('[data-testid="mobile-month-doing-2026-12"]')).toBeNull();
    });

    it("hides the meeting group and sync bar when no calendar is visible", () => {
        render(MobileKanban, { props: props() });

        expect(document.querySelector('[data-testid="mobile-group-meeting"]')).toBeNull();
        expect(groupIds()).toEqual([
            "mobile-group-todo",
            "mobile-group-doing",
            "mobile-group-done"
        ]);
        expect(document.querySelector('[data-testid="meeting-sync-bar"]')).toBeNull();
        expect(document.querySelector('[data-testid="mobile-history-entry"]')).toBeNull();
    });

    it("shows the history entry in the meeting group header and opens it", async () => {
        const onOpenHistory = vi.fn();
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                onOpenHistory,
                calendarAccountCount: 1
            })
        });
        const header = document.querySelector(
            '[data-testid="mobile-group-meeting"] .mobile-group-header'
        );
        const entry = header?.querySelector('[data-testid="mobile-history-entry"]');
        expect(entry?.textContent).toContain("历史会议");
        await fireEvent.click(entry as Element);
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
    });

    it("folds the cancelled group into a row that expands and collapses", async () => {
        const onOpenDetail = vi.fn();
        render(MobileKanban, {
            props: props({
                tasks: [task("c1", "cancelled", { title: "取消的任务", start: "2026-12-05" })],
                onOpenDetail
            })
        });
        const row = document.querySelector('[data-testid="mobile-cancelled-row"]');
        expect(row?.textContent).toContain("已取消 1");
        expect(row?.getAttribute("aria-expanded")).toBe("false");
        expect(document.querySelector('[data-testid="mobile-group-cancelled"]')).toBeNull();

        await fireEvent.click(row as Element);
        expect(document.querySelector('[data-testid="mobile-cancelled-row"]')).toBeNull();
        const group = document.querySelector('[data-testid="mobile-group-cancelled"]');
        expect(group).not.toBeNull();
        const collapse = group?.querySelector('[data-testid="mobile-cancelled-collapse"]');
        expect(collapse?.getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(collapse);
        await fireEvent.click(document.querySelector('[data-testid="task-c1"]') as Element);
        expect(onOpenDetail).toHaveBeenCalledWith("c1");

        await fireEvent.keyDown(group as Element, { key: "Escape" });
        expect(document.querySelector('[data-testid="mobile-group-cancelled"]')).toBeNull();
        expect(document.querySelector('[data-testid="mobile-cancelled-row"]')).toBeTruthy();
        expect(document.activeElement).toBe(
            document.querySelector('[data-testid="mobile-cancelled-row"]')
        );
    });

    it("hides the cancelled row when nothing is cancelled", () => {
        render(MobileKanban, { props: props({ tasks: [task("t1", "todo")] }) });
        expect(document.querySelector('[data-testid="mobile-cancelled-row"]')).toBeNull();
        expect(document.querySelector('[data-testid="mobile-group-cancelled"]')).toBeNull();
    });

    it("counts only the filtered cancelled tasks in the row", () => {
        render(MobileKanban, {
            props: props({
                tasks: [
                    task("c1", "cancelled", { title: "保留" }),
                    task("c2", "cancelled", { title: "别的" })
                ],
                filter: { scope: "all", priority: "all", search: "保留", today: "2026-12-11" }
            })
        });
        expect(
            document.querySelector('[data-testid="mobile-cancelled-row"]')?.textContent
        ).toContain("已取消 1");
    });

    it("lists historical pending meetings in the meeting group and opens one", async () => {
        const onOpenMeeting = vi.fn();
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                calendarPending: [pending({ blockId: "p1", title: "昨天的会" })],
                onOpenMeeting,
                calendarAccountCount: 1
            })
        });

        expect(
            document.querySelector('[data-testid="meeting-sync-bar"]')
        ).not.toBeNull();
        expect(document.querySelector('[data-testid="mobile-pending-banner"]')).toBeNull();
        const group = document.querySelector('[data-testid="mobile-group-meeting"]');
        const section = group?.querySelector('[data-testid="meeting-pending-history"]');
        expect(section?.textContent).toContain("历史待补 1");
        const row = section?.querySelector('[data-testid="meeting-pending-history-item"]');
        expect(row?.textContent).toContain("12月10日");
        expect(row?.textContent).toContain("昨天的会");
        await fireEvent.click(row as Element);
        expect(onOpenMeeting).toHaveBeenCalledWith("p1");
    });

    it("hides the historical section when nothing is pending", () => {
        render(MobileKanban, {
            props: props({ calendarVisible: true, meetings: [meeting()] })
        });
        expect(
            document.querySelector('[data-testid="meeting-pending-history"]')
        ).toBeNull();
    });

    it("groups future meetings by day when the forward window is on", () => {
        const tomorrow = meeting({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00",
                title: "明日评审"
            })
        });
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting(), tomorrow],
                calendarForwardDays: 2
            })
        });
        const group = document.querySelector('[data-testid="mobile-group-meeting"]');
        expect(group?.textContent).toContain("会议");
        expect(group?.textContent).toContain("2");
        const future = document.querySelector('[data-testid="mobile-meeting-future-2026-12-12"]');
        expect(future?.textContent).toContain("明天 · 12月12日");
        expect(future?.textContent).toContain("明日评审");
    });

    it("hides future meetings when the forward window is zero", () => {
        const tomorrow = meeting({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00"
            })
        });
        render(MobileKanban, {
            props: props({ calendarVisible: true, meetings: [meeting(), tomorrow] })
        });
        expect(
            document.querySelector('[data-testid="mobile-meeting-future-2026-12-12"]')
        ).toBeNull();
    });

    it("keeps the empty copy away when only future meetings exist", () => {
        const tomorrow = meeting({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00"
            })
        });
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [tomorrow],
                calendarForwardDays: 2
            })
        });
        const group = document.querySelector('[data-testid="mobile-group-meeting"]');
        expect(group?.textContent).not.toContain("今天没有会议");
    });

    it("wires card taps, completion toggles and long-press through to callbacks", async () => {
        const onOpenDetail = vi.fn();
        const onToggleDone = vi.fn();
        const onLongPress = vi.fn();
        render(MobileKanban, {
            props: props({
                tasks: [task("t1", "todo")],
                onOpenDetail,
                onToggleDone,
                onLongPress
            })
        });

        await fireEvent.click(document.querySelector('[data-testid="task-t1"]') as Element);
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
        await fireEvent.click(document.querySelector('[data-testid="card-done-t1"]') as Element);
        expect(onToggleDone).toHaveBeenCalledWith("t1", true);

        vi.useFakeTimers();
        await fireEvent.pointerDown(document.querySelector('[data-testid="task-t1"]') as Element, {
            clientX: 5,
            clientY: 5
        });
        vi.advanceTimersByTime(500);
        vi.useRealTimers();
        expect(onLongPress).toHaveBeenCalledWith("t1");
    });

    it("creates a task from the floating action button", async () => {
        const onCreate = vi.fn();
        render(MobileKanban, { props: props({ onCreate }) });

        await fireEvent.click(document.querySelector('[data-testid="mobile-fab"]') as Element);
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it("shows the header subtitle, back and settings actions", async () => {
        const onClose = vi.fn();
        const onOpenSettings = vi.fn();
        render(MobileKanban, { props: props({ onClose, onOpenSettings }) });

        expect(
            document.querySelector('[data-testid="mobile-kanban-subtitle"]')?.textContent
        ).toContain("全部任务");
        await fireEvent.click(document.querySelector('[data-testid="mobile-back"]') as Element);
        expect(onClose).toHaveBeenCalledTimes(1);
        await fireEvent.click(
            document.querySelector('[data-testid="mobile-settings"]') as Element
        );
        expect(onOpenSettings).toHaveBeenCalledTimes(1);

        const gear = document.querySelector('[data-testid="mobile-settings"] svg');
        expect(gear?.getAttribute("data-icon")).toBe("settings-gear");
        expect(gear?.innerHTML).not.toContain("M10 2.5v2");
    });
});

describe("MobileKanban paged layout (A)", () => {
    it("switches between grouped and paged and remembers the choice", async () => {
        render(MobileKanban, { props: props() });
        const root = document.querySelector('[data-testid="mobile-kanban"]');

        expect(root?.getAttribute("data-layout")).toBe("grouped");
        await fireEvent.click(
            document.querySelector('[data-testid="mobile-layout-toggle"]') as Element
        );
        expect(root?.getAttribute("data-layout")).toBe("paged");
        expect(localStorage.getItem("daily-todo-mobile-layout")).toBe("paged");
        expect(document.querySelector('[data-testid="mobile-pills"]')).not.toBeNull();
    });

    it("restores the paged layout and puts the meeting pill first", () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                calendarAccountCount: 1
            })
        });

        const pills = Array.from(
            document.querySelectorAll('[data-testid^="mobile-pill-"]')
        ).map((element) => element.getAttribute("data-testid"));
        expect(pills).toEqual([
            "mobile-pill-meeting",
            "mobile-pill-todo",
            "mobile-pill-doing",
            "mobile-pill-done",
            "mobile-pill-cancelled"
        ]);
        expect(document.querySelector('[data-testid="mobile-page-meeting"]')).not.toBeNull();
    });

    it("shows the historical pending section on the meeting page", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        const onOpenMeeting = vi.fn();
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                calendarPending: [pending({ blockId: "p1", title: "昨天的会" })],
                onOpenMeeting,
                calendarAccountCount: 1
            })
        });

        expect(document.querySelector('[data-testid="mobile-pending-banner"]')).toBeNull();
        const page = document.querySelector('[data-testid="mobile-page-meeting"]');
        const section = page?.querySelector('[data-testid="meeting-pending-history"]');
        expect(section?.textContent).toContain("历史待补 1");
        const row = section?.querySelector('[data-testid="meeting-pending-history-item"]');
        expect(row?.textContent).toContain("12月10日");
        await fireEvent.click(row as Element);
        expect(onOpenMeeting).toHaveBeenCalledWith("p1");
    });

    it("groups future meetings on the meeting page", () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        const tomorrow = meeting({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00",
                title: "明日评审"
            })
        });
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting(), tomorrow],
                calendarForwardDays: 2
            })
        });
        const page = document.querySelector('[data-testid="mobile-page-meeting"]');
        const future = page?.querySelector('[data-testid="mobile-meeting-future-2026-12-12"]');
        expect(future?.textContent).toContain("明天 · 12月12日");
        expect(future?.textContent).toContain("明日评审");
        const pill = document.querySelector('[data-testid="mobile-pill-meeting"]');
        expect(pill?.textContent).toContain("2");
    });

    it("shows the history entry at the top of the meeting page and opens it", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        const onOpenHistory = vi.fn();
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                onOpenHistory,
                calendarAccountCount: 1
            })
        });
        const page = document.querySelector('[data-testid="mobile-page-meeting"]');
        const entry = page?.querySelector('[data-testid="mobile-history-entry"]');
        expect(entry?.textContent).toContain("历史会议");
        await fireEvent.click(entry as Element);
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
    });

    it("shows the history entry at the top of the timeline layout when a calendar is visible", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "timeline");
        const onOpenHistory = vi.fn();
        render(MobileKanban, {
            props: props({
                calendarVisible: true,
                meetings: [meeting()],
                onOpenHistory,
                calendarAccountCount: 1
            })
        });
        const timeline = document.querySelector('[data-testid="mobile-timeline"]');
        const entry = timeline?.querySelector('[data-testid="mobile-history-entry"]');
        expect(entry?.textContent).toContain("历史会议");
        await fireEvent.click(entry as Element);
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
    });

    it("renders the history entry as a pill with the history icon in all three layouts", () => {
        const targets: Record<string, string> = {
            grouped: '[data-testid="mobile-group-meeting"] .mobile-group-header',
            paged: '[data-testid="mobile-page-meeting"] .mobile-page-toolbar',
            timeline: '[data-testid="mobile-timeline"] .mobile-timeline-history-row'
        };
        for (const [layout, container] of Object.entries(targets)) {
            localStorage.setItem("daily-todo-mobile-layout", layout);
            const view = render(MobileKanban, {
                props: props({
                    calendarVisible: true,
                    meetings: [meeting()],
                    calendarAccountCount: 1
                })
            });
            const entry = document.querySelector(
                `${container} [data-testid="mobile-history-entry"]`
            );
            expect(entry, layout).not.toBeNull();
            expect(entry?.classList.contains("mobile-history-entry")).toBe(true);
            expect(entry?.getAttribute("type")).toBe("button");
            expect(entry?.getAttribute("aria-label")).toBe("历史会议");
            const icon = entry?.querySelector("svg");
            expect(icon?.getAttribute("aria-hidden")).toBe("true");
            expect(icon?.getAttribute("viewBox")).toBe("0 0 24 24");
            expect(icon?.querySelectorAll("path")).toHaveLength(3);
            const text = (entry?.textContent ?? "").replace(/\s+/g, " ").trim();
            expect(text).toBe("历史会议");
            expect(entry?.textContent).not.toContain("›");
            view.unmount();
        }
    });

    it("hides the history entry in the timeline layout when no calendar is visible", () => {
        localStorage.setItem("daily-todo-mobile-layout", "timeline");
        render(MobileKanban, { props: props() });
        expect(document.querySelector('[data-testid="mobile-history-entry"]')).toBeNull();
    });

    it("cycles grouped → paged → timeline → grouped and remembers the timeline", async () => {
        render(MobileKanban, { props: props() });
        const root = document.querySelector('[data-testid="mobile-kanban"]');
        const toggle = document.querySelector('[data-testid="mobile-layout-toggle"]') as Element;
        expect(root?.getAttribute("data-layout")).toBe("grouped");
        await fireEvent.click(toggle);
        expect(root?.getAttribute("data-layout")).toBe("paged");
        await fireEvent.click(toggle);
        expect(root?.getAttribute("data-layout")).toBe("timeline");
        expect(document.querySelector('[data-testid="mobile-timeline"]')).not.toBeNull();
        expect(localStorage.getItem("daily-todo-mobile-layout")).toBe("timeline");
        await fireEvent.click(toggle);
        expect(root?.getAttribute("data-layout")).toBe("grouped");
        expect(localStorage.getItem("daily-todo-mobile-layout")).toBe("grouped");
    });

    it("restores the timeline layout and lists meetings before tasks", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "timeline");
        const onOpenMeeting = vi.fn();
        render(MobileKanban, {
            props: props({
                tasks: [task("t1", "todo", { start: "2026-12-11" })],
                calendarVisible: true,
                meetings: [meeting()],
                onOpenMeeting
            })
        });
        const timeline = document.querySelector('[data-testid="mobile-timeline"]');
        expect(timeline).not.toBeNull();
        const day = timeline?.querySelector('[data-testid="mobile-timeline-day-2026-12-11"]');
        const items = [...(day?.querySelectorAll(".timeline-meeting-item, [data-testid^='task-']") ?? [])];
        expect(items[0]?.getAttribute("data-testid")).toBe("timeline-meeting-c1");
        expect(items[1]?.getAttribute("data-testid")).toBe("task-t1");
        await fireEvent.click(document.querySelector('[data-testid="timeline-meeting-c1"]') as Element);
        expect(onOpenMeeting).toHaveBeenCalledWith("c1");
    });

    it("marks the tapped pill active and keeps the meeting page free when hidden", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        render(MobileKanban, { props: props({ tasks: [task("t3", "done")] }) });

        expect(document.querySelector('[data-testid="mobile-pill-meeting"]')).toBeNull();
        await fireEvent.click(
            document.querySelector('[data-testid="mobile-pill-done"]') as Element
        );
        expect(
            document
                .querySelector('[data-testid="mobile-pill-done"]')
                ?.classList.contains("is-active")
        ).toBe(true);
        expect(document.querySelector('[data-testid="mobile-page-done"]')).not.toBeNull();
    });
});

describe("MobileKanban states", () => {
    it("shows loading and error states with a retry action", async () => {
        const onRefresh = vi.fn();
        const view = render(MobileKanban, { props: props({ loading: true }) });
        expect(document.body.textContent).toContain("加载中");
        view.unmount();

        render(MobileKanban, { props: props({ error: "挂掉了", onRefresh }) });
        expect(document.body.textContent).toContain("加载失败");
        await fireEvent.click(document.querySelector('[data-testid="mobile-retry"]') as Element);
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it("prompts for a notebook when none is configured", async () => {
        const onOpenSettings = vi.fn();
        render(MobileKanban, {
            props: props({
                notebookConfigured: false,
                tasks: [],
                onOpenSettings
            })
        });

        expect(document.body.textContent).toContain("请先选择并配置日记笔记本");
        await fireEvent.click(
            document.querySelector('[data-testid="mobile-open-settings"]') as Element
        );
        expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });
});

describe("MobileKanban column display modes", () => {
    function modeButton(status: string): Element | null {
        return document.querySelector(
            `[data-testid="mobile-group-${status}"] [data-testid="column-view-button"]`
        );
    }

    it("offers the display-mode menu on todo and doing group headers only", () => {
        render(MobileKanban, { props: props() });
        expect(modeButton("todo")).not.toBeNull();
        expect(modeButton("doing")).not.toBeNull();
        expect(modeButton("done")).toBeNull();
        expect(document.querySelectorAll('[data-testid="column-view-button"]').length).toBe(2);
    });

    it("groups the todo column by priority in the grouped layout", async () => {
        render(MobileKanban, {
            props: props({
                tasks: [
                    task("p2", "todo", { priority: "2", start: "2026-12-09" }),
                    task("p0", "todo", { priority: "0", start: "2026-12-10" })
                ]
            })
        });
        await fireEvent.click(modeButton("todo") as Element);
        await fireEvent.click(
            document.querySelector('[data-testid="column-view-priority"]') as Element
        );
        const headers = [
            ...document.querySelectorAll(
                '[data-testid^="mobile-task-group-header-todo-"]'
            )
        ];
        expect(headers.map((header) => header.getAttribute("data-group"))).toEqual(["p0", "p2"]);
        expect(headers[0].textContent).toContain("P0 高");
    });

    it("shares the saved mode and the control with the paged layout", () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        columnViewStore.set({ todo: "due", doing: "flat" });
        render(MobileKanban, {
            props: props({
                tasks: [task("a", "todo", { end: "2026-12-20" }), task("b", "todo")]
            })
        });
        const page = document.querySelector('[data-testid="mobile-page-todo"]');
        expect(page).not.toBeNull();
        expect(
            page?.querySelector('[data-testid="column-view-button"]')?.textContent
        ).toContain("按到期日期");
        const headers = [
            ...(page?.querySelectorAll('[data-testid^="mobile-task-group-header-todo-"]') ?? [])
        ];
        expect(headers.map((header) => header.getAttribute("data-group"))).toEqual([
            "due-2026-12-20",
            "no-due"
        ]);
        expect(page?.textContent).toContain("无到期日");
    });
});

describe("MobileKanban recent done", () => {
    // NOW is 2026-12-11, so the recent window is 12-05..12-11.
    function doneTasks(): Task[] {
        return [
            task("r1", "done", {
                title: "今天最新",
                start: "2026-11-20",
                end: "2026-12-11",
                doneAt: "2026-12-11 11:05",
                marker: "x",
                progress: 100
            }),
            task("r2", "done", {
                title: "昨天完成",
                start: "2026-12-01",
                end: "2026-12-10",
                doneAt: "2026-12-10 09:00",
                marker: "x",
                progress: 100
            }),
            task("old1", "done", {
                title: "十一月旧任务",
                start: "2026-11-10",
                doneAt: "2026-11-10 10:00",
                marker: "x",
                progress: 100
            }),
            task("old2", "done", {
                title: "十二月旧任务",
                start: "2026-12-01",
                doneAt: "2026-11-30 10:00",
                marker: "x",
                progress: 100
            })
        ];
    }

    it("puts the recent-done area at the top of the done group, collapsed by default, and excludes it from months", async () => {
        render(MobileKanban, { props: props({ tasks: doneTasks() }) });
        const group = document.querySelector('[data-testid="mobile-group-done"]');
        expect(group).not.toBeNull();
        const body = group?.querySelector(".mobile-group-body");
        expect(body?.firstElementChild?.getAttribute("data-testid")).toBe(
            "mobile-recent-done-group"
        );
        expect(group?.querySelector(".mobile-group-title")?.textContent).toContain("4");

        const recent = group?.querySelector('[data-testid="mobile-recent-done-group"]');
        const label = recent?.querySelector('[data-testid="mobile-recent-done-label"]');
        // Spec 1.6.0 §10: the mobile recent-done block starts collapsed; the header row is a
        // button that toggles it and shows the count even while collapsed.
        expect(label?.tagName).toBe("BUTTON");
        expect(label?.getAttribute("aria-expanded")).toBe("false");
        expect(label?.textContent).toContain("最近完成");
        expect(label?.textContent).toContain("近 7 天");
        expect(
            recent?.querySelector('[data-testid="mobile-recent-done-count"]')?.textContent
        ).toBe("2");
        expect(recent?.querySelectorAll(".task-card").length ?? 0).toBe(0);

        await fireEvent.click(label!);
        expect(label?.getAttribute("aria-expanded")).toBe("true");
        const recentCards = Array.from(recent?.querySelectorAll(".task-card") ?? []);
        expect(recentCards.map((card) => card.getAttribute("data-testid"))).toEqual([
            "task-r1",
            "task-r2"
        ]);
        for (const card of recentCards) {
            expect(card.getAttribute("data-recent-done")).toBe("1");
        }
        expect(
            recent?.querySelector('[data-testid="recent-done-label-r1"]')?.textContent
        ).toBe("今天 11:05 完成");
        expect(
            recent?.querySelector('[data-testid="recent-done-label-r2"]')?.textContent
        ).toBe("昨天 09:00 完成");

        const decLabel = document.querySelector('[data-testid="mobile-month-done-2026-12"]');
        const novLabel = document.querySelector('[data-testid="mobile-month-done-2026-11"]');
        expect(decLabel?.textContent).toContain("2026年12月");
        expect(novLabel?.textContent).toContain("2026年11月");
        const oldDec = group?.querySelector('[data-testid="task-old2"]');
        const oldNov = group?.querySelector('[data-testid="task-old1"]');
        expect(oldDec?.getAttribute("data-recent-done")).toBeNull();
        expect(oldNov?.getAttribute("data-recent-done")).toBeNull();
        // Month labels sit after the recent area and before their rest cards.
        expect(
            decLabel!.compareDocumentPosition(oldDec!) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            novLabel!.compareDocumentPosition(oldNov!) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(recent?.querySelector('[data-testid="task-old2"]')).toBeNull();
        expect(recent?.querySelector('[data-testid="task-old1"]')).toBeNull();
        expect(
            document
                .querySelector('[data-testid="mobile-month-done-2026-12"]')
                ?.querySelector('[data-testid="task-r1"]')
        ).toBeNull();
        expect(
            document
                .querySelector('[data-testid="mobile-month-done-2026-11"]')
                ?.querySelector('[data-testid="task-r2"]')
        ).toBeNull();
    });

    it("hides the mobile recent-done area when no completion is recent", () => {
        render(MobileKanban, {
            props: props({
                tasks: [
                    task("old", "done", {
                        start: "2026-11-10",
                        doneAt: "2026-11-10 10:00",
                        marker: "x",
                        progress: 100
                    })
                ]
            })
        });
        expect(
            document.querySelector(
                '[data-testid="mobile-group-done"] [data-testid="mobile-recent-done-group"]'
            )
        ).toBeNull();
        expect(document.querySelector('[data-testid="mobile-month-done-2026-11"]')).toBeNull();
    });

    it("highlights a newly completed mobile card for 3 seconds without auto-expanding or scrolling", async () => {
        const original = HTMLElement.prototype.scrollIntoView;
        const scrolled: string[] = [];
        HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
            scrolled.push(this.dataset.testid ?? "");
        } as typeof HTMLElement.prototype.scrollIntoView;
        vi.useFakeTimers();
        try {
            const todo = task("t1", "todo", { title: "刚做完", start: "2026-12-11" });
            const done = task("r0", "done", {
                title: "更早完成",
                start: "2026-12-11",
                doneAt: "2026-12-11 09:00",
                marker: "x",
                progress: 100
            });
            const { rerender } = render(MobileKanban, {
                props: props({ tasks: [todo, done] })
            });
            expect(document.querySelector('[data-testid="just-done-tag"]')).toBeNull();
            const header = () =>
                document.querySelector<HTMLButtonElement>(
                    '[data-testid="mobile-recent-done-label"]'
                )!;
            expect(header().getAttribute("aria-expanded")).toBe("false");

            await rerender({
                ...props({
                    tasks: [
                        {
                            ...todo,
                            status: "done",
                            marker: "x",
                            progress: 100,
                            end: "2026-12-11",
                            doneAt: "2026-12-11 11:05"
                        },
                        done
                    ]
                })
            });
            await tick();

            // Spec 1.6.0 §10: the mobile recent-done block stays collapsed — the count updates
            // and nothing scrolls; the card is rendered once the block is expanded.
            expect(header().getAttribute("aria-expanded")).toBe("false");
            expect(
                document.querySelector('[data-testid="mobile-recent-done-count"]')?.textContent
            ).toBe("2");
            expect(document.querySelector('[data-testid="task-t1"]')).toBeNull();
            expect(scrolled).toEqual([]);

            await fireEvent.click(header());
            expect(header().getAttribute("aria-expanded")).toBe("true");
            const card = document.querySelector('[data-testid="task-t1"]');
            expect(card?.getAttribute("data-recent-done")).toBe("1");
            expect(card?.classList.contains("is-just-done")).toBe(true);
            expect(card?.querySelector('[data-testid="just-done-tag"]')?.textContent).toBe(
                "刚完成"
            );
            expect(
                card?.querySelector('[data-testid="recent-done-label-t1"]')?.textContent
            ).toBe("今天 11:05 完成");
            expect(scrolled).toEqual([]);

            vi.advanceTimersByTime(3000);
            await tick();
            expect(
                document
                    .querySelector('[data-testid="task-t1"]')
                    ?.classList.contains("is-just-done")
            ).toBe(false);
            expect(document.querySelector('[data-testid="just-done-tag"]')).toBeNull();
            expect(
                document
                    .querySelector('[data-testid="mobile-recent-done-group"]')
                    ?.querySelector('[data-testid="task-t1"]')
            ).not.toBeNull();
        } finally {
            vi.useRealTimers();
            HTMLElement.prototype.scrollIntoView = original;
        }
    });

    it("shows the recent-done area on the done page in the paged layout", async () => {
        localStorage.setItem("daily-todo-mobile-layout", "paged");
        render(MobileKanban, { props: props({ tasks: doneTasks() }) });
        const page = document.querySelector('[data-testid="mobile-page-done"]');
        expect(page).not.toBeNull();
        const recent = page?.querySelector('[data-testid="mobile-recent-done-group"]');
        expect(recent).not.toBeNull();
        expect(
            recent?.querySelector('[data-testid="mobile-recent-done-count"]')?.textContent
        ).toBe("2");
        // The paged layout uses the same collapsed-by-default block; expand it to see the cards.
        const header = recent?.querySelector<HTMLButtonElement>(
            '[data-testid="mobile-recent-done-label"]'
        );
        expect(header?.getAttribute("aria-expanded")).toBe("false");
        await fireEvent.click(header!);
        expect(header?.getAttribute("aria-expanded")).toBe("true");
        expect(page?.querySelector('[data-testid="mobile-month-done-2026-12"]')).not.toBeNull();
        expect(page?.querySelector('[data-testid="mobile-month-done-2026-11"]')).not.toBeNull();
        const oldDec = page?.querySelector('[data-testid="task-old2"]');
        const oldNov = page?.querySelector('[data-testid="task-old1"]');
        expect(oldDec).not.toBeNull();
        expect(oldDec?.getAttribute("data-recent-done")).toBeNull();
        expect(oldDec?.closest('[data-testid="mobile-recent-done-group"]')).toBeNull();
        expect(oldNov).not.toBeNull();
        expect(oldNov?.getAttribute("data-recent-done")).toBeNull();
        expect(
            page?.querySelector('[data-testid="task-r1"]')?.closest(
                '[data-testid="mobile-recent-done-group"]'
            )
        ).not.toBeNull();
        // The pill count stays the filtered done total.
        expect(
            document.querySelector('[data-testid="mobile-pill-done"]')?.textContent
        ).toContain("4");
    });

    it("leaves the cancelled group and timeline view without a recent-done area", () => {
        const cancelled = task("c1", "cancelled", {
            start: "2026-12-11",
            end: "2026-12-11",
            doneAt: "2026-12-11 11:05"
        });
        const first = render(MobileKanban, { props: props({ tasks: [cancelled] }) });
        expect(document.querySelector('[data-testid="mobile-recent-done-group"]')).toBeNull();
        expect(
            document.querySelector('[data-testid="mobile-cancelled-row"]')
        ).not.toBeNull();
        first.unmount();

        localStorage.setItem("daily-todo-mobile-layout", "timeline");
        render(MobileKanban, { props: props({ tasks: doneTasks() }) });
        expect(document.querySelector('[data-testid="mobile-timeline"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="mobile-recent-done-group"]')).toBeNull();
        expect(document.querySelector('[data-testid="task-r1"]')).not.toBeNull();
    });
});

describe("MobileKanban recent-done default collapse (spec 1.6.0 §10)", () => {
    function recentTasks(): Task[] {
        return [
            task("r1", "done", {
                title: "今天最新",
                start: "2026-12-11",
                end: "2026-12-11",
                doneAt: "2026-12-11 11:05",
                marker: "x",
                progress: 100
            }),
            task("r2", "done", {
                title: "昨天完成",
                start: "2026-12-01",
                end: "2026-12-10",
                doneAt: "2026-12-10 09:00",
                marker: "x",
                progress: 100
            }),
            task("old1", "done", {
                title: "旧任务",
                start: "2026-11-10",
                doneAt: "2026-11-10 10:00",
                marker: "x",
                progress: 100
            })
        ];
    }

    it("starts collapsed, toggles from the header, and is not persisted across remounts", async () => {
        const first = render(MobileKanban, { props: props({ tasks: recentTasks() }) });
        const header = (): HTMLButtonElement =>
            document.querySelector<HTMLButtonElement>(
                '[data-testid="mobile-group-done"] [data-testid="mobile-recent-done-label"]'
            )!;
        const recentCards = (): number =>
            document.querySelectorAll(
                '[data-testid="mobile-group-done"] [data-testid="mobile-recent-done-group"] .task-card'
            ).length;

        expect(header().getAttribute("aria-expanded")).toBe("false");
        expect(
            document.querySelector(
                '[data-testid="mobile-group-done"] [data-testid="mobile-recent-done-count"]'
            )?.textContent
        ).toBe("2");
        expect(recentCards()).toBe(0);

        await fireEvent.click(header());
        expect(header().getAttribute("aria-expanded")).toBe("true");
        expect(recentCards()).toBe(2);

        await fireEvent.click(header());
        expect(header().getAttribute("aria-expanded")).toBe("false");
        expect(recentCards()).toBe(0);

        // Still expanded when remounted: the open state is session-only and never persisted.
        await fireEvent.click(header());
        expect(recentCards()).toBe(2);
        first.unmount();
        render(MobileKanban, { props: props({ tasks: recentTasks() }) });
        expect(header().getAttribute("aria-expanded")).toBe("false");
        expect(recentCards()).toBe(0);
    });
});

describe("MobileKanban privacy lock-now button (spec 1.6.0 §7.3 / AC-19)", () => {
    it("renders 已解锁 · 上锁 in the header only when asked and reports clicks", async () => {
        const onLockNow = vi.fn();
        render(MobileKanban, {
            props: props({
                tasks: [task("p1", "todo", { private: true })],
                showLockNow: true,
                onLockNow
            })
        });
        const button = document.querySelector<HTMLButtonElement>(
            '[data-testid="privacy-lock-now"]'
        );
        expect(button).not.toBeNull();
        expect(button!.textContent).toContain("已解锁 · 上锁");
        // Left of the update pill slot (the header buttons before the settings button).
        expect(button!.nextElementSibling?.getAttribute("data-testid")).toBe("mobile-settings");
        await fireEvent.click(button!);
        expect(onLockNow).toHaveBeenCalledTimes(1);

        document.body.innerHTML = "";
        render(MobileKanban, {
            props: props({ tasks: [task("p1", "todo", { private: true })] })
        });
        expect(document.querySelector('[data-testid="privacy-lock-now"]')).toBeNull();
    });

    it("renders the 解锁 button in the header slot only when asked, reports clicks and disables while busy", async () => {
        const onUnlockNow = vi.fn();
        render(MobileKanban, {
            props: props({
                tasks: [task("p1", "todo", { private: true })],
                showUnlockNow: true,
                onUnlockNow
            })
        });
        const button = document.querySelector<HTMLButtonElement>(
            '[data-testid="privacy-unlock-now"]'
        );
        expect(button).not.toBeNull();
        expect(button!.textContent).toContain("解锁");
        expect(button!.getAttribute("aria-label")).toBe("解锁隐私任务");
        expect(button!.getAttribute("title")).toBe("解锁隐私任务");
        // Same slot as 已解锁 · 上锁: left of the settings button (and the update pill slot).
        expect(button!.nextElementSibling?.getAttribute("data-testid")).toBe("mobile-settings");
        expect(document.querySelector('[data-testid="privacy-lock-now"]')).toBeNull();
        await fireEvent.click(button!);
        expect(onUnlockNow).toHaveBeenCalledTimes(1);

        document.body.innerHTML = "";
        render(MobileKanban, {
            props: props({
                tasks: [task("p1", "todo", { private: true })],
                showUnlockNow: true,
                unlockNowBusy: true,
                onUnlockNow
            })
        });
        const busy = document.querySelector<HTMLButtonElement>(
            '[data-testid="privacy-unlock-now"]'
        )!;
        expect(busy.disabled).toBe(true);
        await fireEvent.click(busy);
        expect(onUnlockNow).toHaveBeenCalledTimes(1);

        document.body.innerHTML = "";
        render(MobileKanban, {
            props: props({ tasks: [task("p1", "todo", { private: true })] })
        });
        expect(document.querySelector('[data-testid="privacy-unlock-now"]')).toBeNull();
    });
});
