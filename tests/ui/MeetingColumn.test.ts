import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import MeetingColumn from "@/ui/MeetingColumn.svelte";

const MESSAGES = {
    meetingColumnTitle: "会议",
    meetingColumnSubtitle: "今日 · 按时间 · 不计入任务统计",
    meetingColumnSubtitleFuture: "今天与未来 {count} 天 · 不计入任务统计",
    meetingTomorrow: "明天",
    meetingEmpty: "今天没有会议",
    meetingUpcoming: "未开始",
    meetingOngoing: "进行中",
    meetingPending: "待补结论",
    meetingRecorded: "已记录结论",
    meetingCancelled: "已取消",
    meetingRemoved: "已从日历移除",
    meetingSyncNormal: "日历同步正常",
    meetingSyncFailed: "{count} 个账号同步失败",
    meetingAccountCount: "{count} 个账号",
    meetingLastSync: "上次同步 {time}",
    meetingSyncLastData: "上次同步的数据",
    meetingFixAccounts: "去修复",
    meetingSyncNow: "立即同步",
    meetingSyncing: "同步中…",
    meetingPendingEntry: "今日待补 {count}",
    meetingPendingHistory: "历史待补 {count}",
    meetingHistoryEntry: "历史会议",
    meetingRescheduled: "已改期",
    meetingRecurring: "循环",
    meetingAttendeesCount: "{count} 人",
    meetingUntitled: "（无标题会议）",
    meetingAllDay: "全天"
};

setMessages(MESSAGES, "zh-CN");

const NOW = new Date(2026, 11, 11, 12, 0, 0);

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

function props(overrides: Record<string, unknown> = {}) {
    return {
        visible: true,
        meetings: [stored()],
        pending: [],
        syncing: false,
        failedAccountIds: [],
        accountCount: 1,
        lastSyncAt: "2026-12-11 11:30",
        accountNames: { a1: "工作" },
        calendarNames: { "https://cal.example/dav/c1/": "工作日历" },
        search: "",
        onOpenMeeting: vi.fn(),
        onOpenHistory: vi.fn(),
        onSyncNow: vi.fn(),
        onFixAccounts: vi.fn(),
        now: NOW,
        ...overrides
    };
}

function normalizedMarkup(element: Element | null): string {
    const clone = element?.cloneNode(true) as Element | null;
    if (clone === null) {
        return "";
    }
    // Svelte inserts empty comment nodes at component boundaries; they carry
    // no structure, so normalize them away for a stable desktop DOM snapshot.
    const walker = clone.ownerDocument.createTreeWalker(clone, 128 /* SHOW_COMMENT */);
    const comments: Node[] = [];
    while (walker.nextNode()) {
        comments.push(walker.currentNode);
    }
    for (const comment of comments) {
        comment.parentNode?.removeChild(comment);
    }
    for (const el of [clone, ...Array.from(clone.querySelectorAll("*"))]) {
        const classes = (el.getAttribute("class") ?? "")
            .split(/\s+/)
            .filter(
                (token) =>
                    token !== "" &&
                    !token.startsWith("svelte-") &&
                    !/^s-[a-z0-9]+$/.test(token)
            );
        if (classes.length === 0) {
            el.removeAttribute("class");
        } else {
            el.setAttribute("class", classes.join(" "));
        }
    }
    return clone.outerHTML;
}

describe("MeetingColumn", () => {
    it("renders nothing when the calendar is not visible", () => {
        const { queryByTestId } = render(MeetingColumn, { props: props({ visible: false }) });
        expect(queryByTestId("meeting-column")).toBeNull();
        expect(queryByTestId("meeting-sync-bar")).toBeNull();
    });

    it("renders the column with count, source and sorted cards", () => {
        const later = stored({
            blockId: "c2",
            event: event({ uid: "uid-2", start: "2026-12-11 15:00", end: "2026-12-11 16:00", title: "评审" })
        });
        const { getByTestId, container } = render(MeetingColumn, {
            props: props({ meetings: [later, stored()] })
        });
        expect(getByTestId("meeting-column").textContent).toContain("会议");
        expect(container.querySelectorAll(".meeting-card")).toHaveLength(2);
        expect(container.querySelectorAll(".meeting-card")[0].textContent).toContain("周会");
        expect(getByTestId("meeting-card-c1").textContent).toContain("工作 · 工作日历");
        expect(getByTestId("meeting-card-c1").textContent).toContain("2 人");
    });

    it("uses the cancelled style and removed copy for cancelled/removed meetings", () => {
        const { getByTestId } = render(MeetingColumn, {
            props: props({
                meetings: [
                    stored({ blockId: "c1", event: event({ status: "cancelled" }) }),
                    stored({ blockId: "c2", event: event({ uid: "u2", status: "removed" }) })
                ]
            })
        });
        expect(getByTestId("meeting-card-c1").classList.contains("is-cancelled")).toBe(true);
        expect(getByTestId("meeting-card-c1").textContent).toContain("已取消");
        expect(getByTestId("meeting-card-c2").textContent).toContain("已从日历移除");
    });

    it("flags a failed account and shows the stale badge", () => {
        const { getByTestId } = render(MeetingColumn, {
            props: props({ failedAccountIds: ["a1"] })
        });
        expect(getByTestId("meeting-sync-bar").textContent).toContain("同步失败");
        expect(getByTestId("meeting-stale")).toBeTruthy();
        fireEvent.click(getByTestId("meeting-fix-accounts"));
    });

    it("shows the reschedule flag", () => {
        const { getByTestId } = render(MeetingColumn, {
            props: props({ meetings: [stored({ reschedulePending: true })] })
        });
        expect(getByTestId("meeting-rescheduled").textContent).toContain("已改期");
    });

    it("filters cards by title or location through the board search", () => {
        const meetings = [
            stored({ blockId: "c1" }),
            stored({
                blockId: "c2",
                event: event({ uid: "u2", title: "评审", location: "Room 9" })
            })
        ];
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ meetings, search: "room 9" })
        });
        expect(queryByTestId("meeting-card-c1")).toBeNull();
        expect(queryByTestId("meeting-card-c2")).not.toBeNull();
    });

    it("counts only today's pending meetings, not past window meetings", () => {
        const pastPending = stored({
            blockId: "past",
            event: event({
                uid: "past",
                date: "2026-12-10",
                start: "2026-12-10 10:00",
                end: "2026-12-10 11:00"
            })
        });
        const todayRecorded = stored({ blockId: "today", hasConclusion: true });
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ meetings: [pastPending, todayRecorded], forwardDays: 0 })
        });
        expect(queryByTestId("meeting-pending-entry")).toBeNull();
    });

    it("renders a pending entry that opens the earliest pending meeting", () => {
        const onOpenMeeting = vi.fn();
        const early = stored({
            blockId: "early",
            event: event({ uid: "u-early", start: "2026-12-11 08:00", end: "2026-12-11 09:00" })
        });
        const late = stored({
            blockId: "late",
            event: event({ uid: "u-late", start: "2026-12-11 10:00", end: "2026-12-11 11:00" })
        });
        const { getByTestId } = render(MeetingColumn, {
            props: props({ meetings: [late, early], onOpenMeeting })
        });
        expect(getByTestId("meeting-pending-entry").textContent).toContain("今日待补 2");
        fireEvent.click(getByTestId("meeting-pending-entry"));
        expect(onOpenMeeting).toHaveBeenCalledWith("early");
    });

    it("lists historical pending meetings above today's cards and opens one", async () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId, getAllByTestId } = render(MeetingColumn, {
            props: props({
                pending: [
                    { blockId: "h1", date: "2026-12-08", title: "客户会" },
                    { blockId: "h2", date: "2026-12-10", title: "评审" }
                ],
                onOpenMeeting
            })
        });
        expect(getByTestId("meeting-pending-history").textContent).toContain("历史待补 2");
        const rows = getAllByTestId("meeting-pending-history-item");
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain("12月8日");
        expect(rows[0].textContent).toContain("客户会");
        const card = getByTestId("meeting-card-c1");
        expect(
            rows[0].compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        await fireEvent.click(rows[1]);
        expect(onOpenMeeting).toHaveBeenCalledWith("h2");
    });

    it("hides the historical section when nothing is pending", () => {
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ pending: [] })
        });
        expect(queryByTestId("meeting-pending-history")).toBeNull();
    });

    it("shows the history entry even when nothing is pending and opens it", async () => {
        const onOpenHistory = vi.fn();
        const { getByTestId, queryByTestId, container } = render(MeetingColumn, {
            props: props({ meetings: [], pending: [], onOpenHistory })
        });
        expect(queryByTestId("meeting-pending-entry")).toBeNull();
        expect(container.querySelector(".meeting-column-actions")).toBeNull();
        const entry = getByTestId("meeting-history-entry");
        expect(entry.textContent).toContain("历史会议");
        await fireEvent.click(entry);
        expect(onOpenHistory).toHaveBeenCalledTimes(1);
    });

    it("moves the history entry into the column header's first row, before the subtitle", () => {
        const { getByTestId } = render(MeetingColumn, { props: props() });
        const header = getByTestId("meeting-column").querySelector("header");
        const title = header?.querySelector(".kanban-column-title");
        const subtitle = header?.querySelector(".meeting-column-subtitle");
        const historyEntry = getByTestId("meeting-history-entry");
        const pendingEntry = getByTestId("meeting-pending-entry");
        const actions = pendingEntry.closest(".meeting-column-actions");

        // The history pill sits in row 1 beside the title (margin-left:auto
        // pushes it right), not in the pending row below the subtitle.
        expect(historyEntry.parentElement).toBe(header);
        expect(actions).not.toBeNull();
        expect(actions?.contains(historyEntry)).toBe(false);
        expect(pendingEntry.parentElement).toBe(actions);

        const children = [...(header?.children ?? [])];
        expect(children.indexOf(title as Element)).toBeGreaterThanOrEqual(0);
        expect(children.indexOf(title as Element)).toBeLessThan(children.indexOf(historyEntry));
        expect(children.indexOf(historyEntry)).toBeLessThan(children.indexOf(subtitle as Element));
        expect(children.indexOf(subtitle as Element)).toBeLessThan(
            children.indexOf(actions as Element)
        );
    });

    it("renders the history entry as a quiet pill with the shared history icon and no arrow", () => {
        const { getByTestId } = render(MeetingColumn, { props: props() });
        const entry = getByTestId("meeting-history-entry");
        expect(entry.getAttribute("type")).toBe("button");
        expect(entry.getAttribute("aria-label")).toBe("历史会议");
        expect(entry.classList.contains("meeting-history-entry")).toBe(true);

        const icon = entry.querySelector("svg");
        expect(icon).not.toBeNull();
        expect(icon?.getAttribute("aria-hidden")).toBe("true");
        expect(icon?.getAttribute("viewBox")).toBe("0 0 24 24");
        expect(icon?.querySelectorAll("path")).toHaveLength(3);

        const text = (entry.textContent ?? "").replace(/\s+/g, " ").trim();
        expect(text).toBe("历史会议");
        expect(entry.textContent).not.toContain("›");
    });

    it("uses the localized label for the history pill", () => {
        setMessages({ ...MESSAGES, meetingHistoryEntry: "Meeting history" }, "en-US");
        try {
            const { getByTestId } = render(MeetingColumn, { props: props() });
            const entry = getByTestId("meeting-history-entry");
            const text = (entry.textContent ?? "").replace(/\s+/g, " ").trim();
            expect(text).toBe("Meeting history");
            expect(entry.getAttribute("aria-label")).toBe("Meeting history");
        } finally {
            setMessages(MESSAGES, "zh-CN");
        }
    });

    it("keeps today's list without the empty state when only history is pending", () => {
        const { queryByTestId, getByTestId } = render(MeetingColumn, {
            props: props({
                meetings: [],
                pending: [{ blockId: "h1", date: "2026-12-10", title: "评审" }]
            })
        });
        expect(queryByTestId("meeting-empty")).toBeNull();
        expect(getByTestId("meeting-pending-history")).toBeTruthy();
    });

    it("marks the bar as syncing and disables the manual button", () => {
        const { getByTestId } = render(MeetingColumn, { props: props({ syncing: true }) });
        expect(getByTestId("meeting-sync-bar").textContent).toContain("同步中");
        expect((getByTestId("meeting-sync-now") as HTMLButtonElement).disabled).toBe(true);
    });

    it("shows the empty state and calls sync now", () => {
        const onSyncNow = vi.fn();
        const { getByTestId } = render(MeetingColumn, {
            props: props({ meetings: [], onSyncNow })
        });
        expect(getByTestId("meeting-empty").textContent).toContain("今天没有会议");
        fireEvent.click(getByTestId("meeting-sync-now"));
        expect(onSyncNow).toHaveBeenCalled();
    });

    it("groups future meetings by day with tomorrow labeled", () => {
        const tomorrow = stored({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00",
                title: "明日评审"
            })
        });
        const dayAfter = stored({
            blockId: "f2",
            event: event({
                uid: "f2",
                date: "2026-12-13",
                start: "2026-12-13 09:00",
                end: "2026-12-13 10:00",
                title: "后天沟通"
            })
        });
        const { getByTestId, container } = render(MeetingColumn, {
            props: props({ meetings: [dayAfter, stored(), tomorrow], forwardDays: 2 })
        });
        expect(getByTestId("meeting-future-2026-12-12").textContent).toContain(
            "明天 · 12月12日"
        );
        expect(getByTestId("meeting-future-2026-12-13").textContent).toContain("12月13日");
        expect(container.querySelector(".kanban-column-title")?.textContent).toContain("3");
        const cards = [...container.querySelectorAll(".meeting-card")];
        expect(cards.map((card) => card.getAttribute("data-testid"))).toEqual([
            "meeting-card-c1",
            "meeting-card-f1",
            "meeting-card-f2"
        ]);
    });

    it("hides future groups when the forward window is zero", () => {
        const tomorrow = stored({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00"
            })
        });
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ meetings: [stored(), tomorrow], forwardDays: 0 })
        });
        expect(queryByTestId("meeting-future-2026-12-12")).toBeNull();
        expect(queryByTestId("meeting-card-f1")).toBeNull();
    });

    it("drops past meetings from the cards", () => {
        const past = stored({
            blockId: "p1",
            event: event({
                uid: "p1",
                date: "2026-12-09",
                start: "2026-12-09 09:00",
                end: "2026-12-09 10:00"
            })
        });
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ meetings: [stored(), past] })
        });
        expect(queryByTestId("meeting-card-p1")).toBeNull();
        expect(queryByTestId("meeting-card-c1")).not.toBeNull();
    });

    it("does not show the empty state when only future meetings exist", () => {
        const tomorrow = stored({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00"
            })
        });
        const { queryByTestId, getByTestId } = render(MeetingColumn, {
            props: props({ meetings: [tomorrow], forwardDays: 2 })
        });
        expect(queryByTestId("meeting-empty")).toBeNull();
        expect(getByTestId("meeting-card-f1")).toBeTruthy();
    });

    it("filters future cards through the board search", () => {
        const tomorrow = stored({
            blockId: "f1",
            event: event({
                uid: "f1",
                date: "2026-12-12",
                start: "2026-12-12 09:00",
                end: "2026-12-12 10:00",
                title: "明日评审"
            })
        });
        const { queryByTestId } = render(MeetingColumn, {
            props: props({ meetings: [stored(), tomorrow], forwardDays: 2, search: "明日" })
        });
        expect(queryByTestId("meeting-card-c1")).toBeNull();
        expect(queryByTestId("meeting-card-f1")).not.toBeNull();
        expect(queryByTestId("meeting-future-2026-12-12")).not.toBeNull();
    });

    it("uses the future subtitle when the forward window is on", () => {
        const { getByTestId } = render(MeetingColumn, {
            props: props({ forwardDays: 3 })
        });
        expect(getByTestId("meeting-column").textContent).toContain("今天与未来 3 天");
    });

    it("keeps the desktop column DOM stable", () => {
        const { getByTestId } = render(MeetingColumn, {
            props: props({
                meetings: [
                    stored({ blockId: "c1", reschedulePending: true }),
                    stored({
                        blockId: "c2",
                        event: event({ uid: "u2", status: "cancelled", title: "取消的会" })
                    })
                ],
                failedAccountIds: ["a1"]
            })
        });
        expect(normalizedMarkup(getByTestId("meeting-column"))).toMatchSnapshot();
    });
});
