import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "@/api";
import { setMessages } from "@/i18n";
import { DEFAULT_CALENDAR_CONFIG, type CalendarConfig } from "@/model/calendar/config";
import type { HistoryAttrRow } from "@/model/calendar/history";
import MeetingHistoryPanel from "@/ui/MeetingHistoryPanel.svelte";

setMessages(
    {
        loading: "加载中…",
        loadFailed: "加载失败",
        retry: "重试",
        close: "关闭",
        meetingUntitled: "（无标题会议）",
        meetingAllDay: "全天",
        meetingPending: "待补结论",
        meetingRecorded: "已记录结论",
        meetingCancelled: "已取消",
        meetingRemoved: "已从日历移除",
        meetingHistoryEntry: "历史会议",
        meetingHistoryTitle: "历史会议",
        meetingHistorySubtitle: "共 {count} 场 · 按日期倒序 · 每次载入 {size} 场",
        meetingHistorySubtitleSearch: "搜索「{query}」：找到 {count} 场 · 全部历史 {total} 场",
        meetingHistorySearchPlaceholder: "搜索会议标题…",
        meetingHistoryClear: "清空",
        meetingHistoryLoadMore: "加载更多（还有 {count} 场）",
        meetingHistoryEmpty: "还没有历史会议",
        meetingHistoryNoMatch: "没有找到匹配的会议",
        meetingHistoryDayCount: "{count} 场"
    },
    "zh-CN"
);

const NOW = new Date(2026, 11, 15, 12, 0, 0);

const CALENDAR: CalendarConfig = {
    ...DEFAULT_CALENDAR_CONFIG,
    accounts: [
        {
            id: "a1",
            name: "工作",
            serverUrl: "https://cal.example/dav/",
            username: "u",
            password: "p",
            enabled: true,
            calendars: [
                {
                    href: "https://cal.example/dav/c1/",
                    displayName: "工作日历",
                    selected: true
                }
            ]
        }
    ]
};

interface FakeMeeting {
    blockId: string;
    date: string;
    start: string;
    end: string;
    title: string;
    status?: "confirmed" | "tentative" | "cancelled" | "removed";
    accountId?: string;
    calendarHref?: string;
    allDay?: boolean;
    hasConclusion?: boolean;
}

let meetings: FakeMeeting[] = [];
let sqlCalls: string[] = [];
let childRequests: string[] = [];
let failSql = 0;
let failChildren = 0;
let children: Record<string, { id: string; type: string; markdown: string }[]> = {};
let attrs: Record<string, Record<string, string>> = {};

function rowsFor(meeting: FakeMeeting): HistoryAttrRow[] {
    const values: Record<string, string> = {
        "custom-calendar-account": meeting.accountId ?? "a1",
        "custom-calendar-calendar":
            meeting.calendarHref ?? "https://cal.example/dav/c1/",
        "custom-calendar-uid": `uid-${meeting.blockId}`,
        "custom-calendar-date": meeting.date,
        "custom-calendar-start": meeting.start,
        "custom-calendar-end": meeting.end,
        "custom-calendar-title": meeting.title,
        "custom-calendar-status": meeting.status ?? "confirmed",
        "custom-calendar-allday": meeting.allDay ? "1" : "0"
    };
    return Object.entries(values).map(([name, value]) => ({
        block_id: meeting.blockId,
        name,
        value
    }));
}

function installKernel(): void {
    sqlCalls = [];
    childRequests = [];
    children = {};
    attrs = {};
    for (const meeting of meetings) {
        const titleId = `${meeting.blockId}-title`;
        const list: { id: string; type: string; markdown: string }[] = [
            { id: titleId, type: "p", markdown: `${meeting.start.slice(11)} ${meeting.title}` }
        ];
        attrs[titleId] = { "custom-calendar-title-block": "1" };
        if (meeting.hasConclusion === true) {
            const conclusionId = `${meeting.blockId}-conclusion`;
            list.push({ id: conclusionId, type: "p", markdown: "已记录的结论" });
            attrs[conclusionId] = {};
        }
        children[meeting.blockId] = list;
    }
    configureApi(async (url, body) => {
        if (url === "/api/query/sql") {
            sqlCalls.push(String(body?.stmt ?? ""));
            if (failSql > 0) {
                failSql -= 1;
                return { code: -1, msg: "sql failed" };
            }
            return { code: 0, data: meetings.flatMap(rowsFor) };
        }
        if (url === "/api/block/getChildBlocks") {
            const id = String(body?.id ?? "");
            childRequests.push(id);
            if (failChildren > 0) {
                failChildren -= 1;
                return { code: -1, msg: "children failed" };
            }
            return { code: 0, data: children[id] ?? [] };
        }
        if (url === "/api/attr/getBlockAttrs") {
            return { code: 0, data: attrs[String(body?.id ?? "")] ?? {} };
        }
        return { code: 0, data: null };
    });
}

function statusReadIds(): string[] {
    return [...new Set(childRequests)];
}

function pastMeetings(): FakeMeeting[] {
    return [
        {
            blockId: "h1",
            date: "2026-12-14",
            start: "2026-12-14 16:00",
            end: "2026-12-14 17:00",
            title: "对齐会",
            hasConclusion: true
        },
        {
            blockId: "h2",
            date: "2026-12-14",
            start: "2026-12-14 09:30",
            end: "2026-12-14 10:30",
            title: "研发周会"
        },
        {
            blockId: "h3",
            date: "2026-12-10",
            start: "2026-12-10 13:30",
            end: "2026-12-10 15:30",
            title: "投交OSG例会",
            status: "cancelled"
        },
        {
            blockId: "h4",
            date: "2025-12-31",
            start: "2025-12-31 10:00",
            end: "2025-12-31 11:00",
            title: "跨年会",
            status: "removed"
        },
        {
            blockId: "today",
            date: "2026-12-15",
            start: "2026-12-15 09:00",
            end: "2026-12-15 10:00",
            title: "今天的会"
        }
    ];
}

/** 26 meetings: two per day for 13 days, newest first after sorting. */
function manyMeetings(count: number): FakeMeeting[] {
    const list: FakeMeeting[] = [];
    for (let index = 0; index < count; index += 1) {
        const day = 13 - Math.floor(index / 2);
        const date = `2026-12-${String(day).padStart(2, "0")}`;
        const morning = index % 2 === 0;
        list.push({
            blockId: `m${String(index).padStart(2, "0")}`,
            date,
            start: `${date} ${morning ? "09:00" : "14:00"}`,
            end: `${date} ${morning ? "10:00" : "15:00"}`,
            title: `会议 ${index}`,
            hasConclusion: index % 2 === 0
        });
    }
    return list;
}

function panelProps(overrides: Record<string, unknown> = {}) {
    return {
        open: true,
        mobile: false,
        notebook: "nb",
        calendar: CALENDAR,
        detailOpen: false,
        conclusionUpdates: {} as Record<string, boolean>,
        now: NOW,
        onClose: vi.fn(),
        onOpenMeeting: vi.fn(),
        ...overrides
    };
}

function visibleItems(container: HTMLElement): string[] {
    return Array.from(
        container.querySelectorAll<HTMLElement>('[data-testid^="meeting-history-item-"]')
    ).map((element) => (element.dataset.testid ?? "").slice("meeting-history-item-".length));
}

beforeEach(() => {
    meetings = [];
    failSql = 0;
    failChildren = 0;
    installKernel();
});

describe("MeetingHistoryPanel", () => {
    it("does not query the index until opened and discards results on close", async () => {
        meetings = pastMeetings();
        installKernel();
        const { queryByTestId, rerender } = render(MeetingHistoryPanel, {
            props: panelProps({ open: false })
        });
        expect(sqlCalls).toHaveLength(0);
        expect(queryByTestId("meeting-history-panel")).toBeNull();

        await rerender(panelProps({ open: true }));
        await waitFor(() => expect(queryByTestId("meeting-history-panel")).not.toBeNull());
        await waitFor(() => expect(visibleItems(document.body)).toHaveLength(4));
        expect(sqlCalls).toHaveLength(1);

        await rerender(panelProps({ open: false }));
        await tick();
        expect(queryByTestId("meeting-history-panel")).toBeNull();

        // Reopening queries again: closing discarded the previous index.
        await rerender(panelProps({ open: true }));
        await waitFor(() => expect(sqlCalls).toHaveLength(2));
        await waitFor(() => expect(visibleItems(document.body)).toHaveLength(4));
    });

    it("groups past meetings by date descending with weekday labels and badges", async () => {
        meetings = pastMeetings();
        installKernel();
        const { getByTestId, queryByText, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("已记录结论")
        );

        expect(visibleItems(container)).toEqual(["h2", "h1", "h3", "h4"]);
        expect(getByTestId("meeting-history-sub").textContent).toBe(
            "共 4 场 · 按日期倒序 · 每次载入 20 场"
        );

        const days = Array.from(
            container.querySelectorAll<HTMLElement>('[data-testid="meeting-history-day"]')
        ).map((element) => (element.textContent ?? "").replace(/\s+/g, " ").trim());
        expect(days).toHaveLength(3);
        expect(days[0]).toContain("12月14日 周一");
        expect(days[0]).toContain("2 场");
        expect(days[1]).toContain("12月10日 周四");
        expect(days[1]).toContain("1 场");
        expect(days[2]).toContain("2025年12月31日 周三");
        expect(days[2]).toContain("1 场");

        const row = (blockId: string) => getByTestId(`meeting-history-item-${blockId}`);
        expect(row("h2").textContent).toContain("09:30–10:30");
        expect(row("h2").textContent).toContain("研发周会");
        expect(getByTestId("meeting-history-badge-h1").textContent).toBe("已记录结论");
        expect(getByTestId("meeting-history-badge-h2").textContent).toBe("待补结论");
        expect(getByTestId("meeting-history-badge-h3").textContent).toBe("已取消");
        expect(getByTestId("meeting-history-badge-h4").textContent).toBe("已从日历移除");
        expect(queryByText("今天的会")).toBeNull();
    });

    it("reads conclusion state only for the current page and reads the next page on load more", async () => {
        meetings = manyMeetings(26);
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(20));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-m19").textContent).toBe("待补结论")
        );
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-m18").textContent).toBe("已记录结论")
        );

        expect(statusReadIds()).toHaveLength(20);
        expect(statusReadIds()).not.toContain("m20");
        expect(statusReadIds()).not.toContain("m25");
        expect(getByTestId("meeting-history-load-more").textContent).toBe(
            "加载更多（还有 6 场）"
        );

        await fireEvent.click(getByTestId("meeting-history-load-more"));
        await waitFor(() => expect(visibleItems(container)).toHaveLength(26));
        await waitFor(() => expect(getByTestId("meeting-history-badge-m25").textContent).toBe("待补结论"));
        expect(statusReadIds()).toHaveLength(26);
        expect(getByTestId("meeting-history-badge-m24").textContent).toBe("已记录结论");
        expect(container.querySelector('[data-testid="meeting-history-load-more"]')).toBeNull();
    });

    it("searches titles across the whole history, resetting the page and reading only matches", async () => {
        meetings = manyMeetings(26);
        meetings[25] = { ...meetings[25], title: "年度复盘会", hasConclusion: true };
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(20));
        await waitFor(() => expect(statusReadIds()).toHaveLength(20));
        expect(statusReadIds()).not.toContain("m25");

        const search = getByTestId("meeting-history-search") as HTMLInputElement;
        expect(search.placeholder).toBe("搜索会议标题…");
        await fireEvent.input(search, { target: { value: "复盘" } });

        await waitFor(() => expect(visibleItems(container)).toEqual(["m25"]));
        await waitFor(() => expect(getByTestId("meeting-history-badge-m25").textContent).toBe("已记录结论"));
        expect(statusReadIds()).toContain("m25");
        expect(getByTestId("meeting-history-sub").textContent).toBe(
            "搜索「复盘」：找到 1 场 · 全部历史 26 场"
        );
        expect(getByTestId("meeting-history-clear")).toBeTruthy();
        expect(getByTestId("meeting-history-day").textContent).toContain("12月1日 周二");

        await fireEvent.input(search, { target: { value: "不存在的会议" } });
        await waitFor(() =>
            expect(getByTestId("meeting-history-empty").textContent).toBe("没有找到匹配的会议")
        );

        await fireEvent.click(getByTestId("meeting-history-clear"));
        await waitFor(() => expect(visibleItems(container)).toHaveLength(20));
        expect((getByTestId("meeting-history-search") as HTMLInputElement).value).toBe("");
        expect(getByTestId("meeting-history-load-more").textContent).toBe(
            "加载更多（还有 6 场）"
        );
    });

    it("shows the empty state when there are no past meetings", async () => {
        meetings = [];
        installKernel();
        const { getByTestId } = render(MeetingHistoryPanel, { props: panelProps() });
        await waitFor(() =>
            expect(getByTestId("meeting-history-empty").textContent).toBe("还没有历史会议")
        );
        expect(getByTestId("meeting-history-sub").textContent).toContain("共 0 场");
        expect(document.querySelector('[data-testid="meeting-history-load-more"]')).toBeNull();
    });

    it("shows 全天 for all-day meetings and the untitled fallback", async () => {
        meetings = [
            {
                blockId: "allday",
                date: "2026-12-09",
                start: "2026-12-09 00:00",
                end: "2026-12-10 00:00",
                title: "",
                allDay: true
            }
        ];
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(1));
        const row = getByTestId("meeting-history-item-allday");
        expect(row.textContent).toContain("全天");
        expect(row.textContent).toContain("（无标题会议）");
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-allday").textContent).toBe("待补结论")
        );
    });

    it("shows an error with retry when the index query fails", async () => {
        meetings = pastMeetings();
        failSql = 1;
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() =>
            expect(getByTestId("meeting-history-error").textContent).toContain("加载失败")
        );
        await fireEvent.click(getByTestId("meeting-history-retry"));
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        expect(sqlCalls).toHaveLength(2);
    });

    it("offers a retry when reading the page's conclusion state fails", async () => {
        meetings = pastMeetings();
        failChildren = 1;
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        await waitFor(() => expect(getByTestId("meeting-history-status-error")).toBeTruthy());

        await fireEvent.click(getByTestId("meeting-history-status-retry"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("已记录结论")
        );
        expect(getByTestId("meeting-history-badge-h2").textContent).toBe("待补结论");
        expect(container.querySelector('[data-testid="meeting-history-status-error"]')).toBeNull();
    });

    it("applies saved conclusion updates immediately without re-reading", async () => {
        meetings = pastMeetings();
        installKernel();
        const { getByTestId, rerender, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h2").textContent).toBe("待补结论")
        );
        const readsBefore = childRequests.filter((id) => id === "h2").length;

        await rerender(panelProps({ conclusionUpdates: { h1: true, h2: true } }));
        await tick();
        expect(getByTestId("meeting-history-badge-h2").textContent).toBe("已记录结论");
        expect(childRequests.filter((id) => id === "h2").length).toBe(readsBefore);

        await rerender(panelProps({ conclusionUpdates: { h1: true, h2: false } }));
        await tick();
        expect(getByTestId("meeting-history-badge-h2").textContent).toBe("待补结论");
        expect(childRequests.filter((id) => id === "h2").length).toBe(readsBefore);
        expect(visibleItems(container)).toHaveLength(4);
    });

    it("does not read conclusion state for cancelled or removed meetings", async () => {
        meetings = pastMeetings();
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps()
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("已记录结论")
        );
        expect(statusReadIds().sort()).toEqual(["h1", "h2"]);
        expect(getByTestId("meeting-history-badge-h3").textContent).toBe("已取消");
        expect(getByTestId("meeting-history-badge-h4").textContent).toBe("已从日历移除");
    });

    it("opens the meeting detail for the clicked row", async () => {
        meetings = pastMeetings();
        installKernel();
        const onOpenMeeting = vi.fn();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps({ onOpenMeeting })
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        await fireEvent.click(getByTestId("meeting-history-item-h3"));
        expect(onOpenMeeting).toHaveBeenCalledWith("h3");
    });

    it("closes from the button and the backdrop, but not from inside the panel", async () => {
        meetings = pastMeetings();
        installKernel();
        const onClose = vi.fn();
        const { getByTestId } = render(MeetingHistoryPanel, { props: panelProps({ onClose }) });
        await waitFor(() => expect(getByTestId("meeting-history-panel")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-panel"));
        expect(onClose).not.toHaveBeenCalled();
        await fireEvent.click(getByTestId("meeting-history-backdrop"));
        expect(onClose).toHaveBeenCalledTimes(1);
        await fireEvent.click(getByTestId("meeting-history-close"));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("ignores backdrop clicks and Escape while a meeting detail is open on top", async () => {
        meetings = pastMeetings();
        installKernel();
        const onClose = vi.fn();
        const { getByTestId } = render(MeetingHistoryPanel, {
            props: panelProps({ onClose, detailOpen: true })
        });
        await waitFor(() => expect(getByTestId("meeting-history-panel")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-backdrop"));
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(onClose).not.toHaveBeenCalled();
    });

    it("closes on Escape when no detail is on top", async () => {
        meetings = pastMeetings();
        installKernel();
        const onClose = vi.fn();
        const { getByTestId } = render(MeetingHistoryPanel, { props: panelProps({ onClose }) });
        await waitFor(() => expect(getByTestId("meeting-history-panel")).toBeTruthy());
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("renders as a mobile full-screen panel when mobile", async () => {
        meetings = pastMeetings();
        installKernel();
        const { getByTestId, container } = render(MeetingHistoryPanel, {
            props: panelProps({ mobile: true })
        });
        await waitFor(() => expect(visibleItems(container)).toHaveLength(4));
        expect(getByTestId("meeting-history-panel").classList.contains("is-mobile")).toBe(true);
        expect(getByTestId("meeting-history-backdrop").classList.contains("is-mobile")).toBe(true);
    });
});
