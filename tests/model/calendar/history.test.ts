import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { setMessages } from "@/i18n";
import { DEFAULT_CALENDAR_CONFIG, type CalendarConfig } from "@/model/calendar/config";
import {
    HISTORY_PAGE_SIZE,
    buildHistoryMeetings,
    filterHistoryMeetings,
    groupHistoryByDate,
    historyDayLabel,
    historyIndexSql,
    historyStatusKey,
    loadHistoryMeetings,
    readHistoryStatuses,
    type HistoryAttrRow,
    type HistoryMeeting
} from "@/model/calendar/history";
import type { MeetingEvent } from "@/model/calendar/types";

type Handler = (url: string, body?: Record<string, unknown>) => any;

let handler: Handler;
const requests: { url: string; body?: Record<string, unknown> }[] = [];

beforeEach(() => {
    requests.length = 0;
    handler = () => ({ code: 0, data: null });
    configureApi(async (url, body) => {
        requests.push({ url, body });
        return handler(url, body);
    });
});

function config(overrides: Partial<CalendarConfig> = {}): CalendarConfig {
    return {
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
                    },
                    {
                        href: "https://cal.example/dav/c2/",
                        displayName: "个人日历",
                        selected: false
                    }
                ]
            },
            {
                id: "a2",
                name: "停用",
                serverUrl: "https://cal.example/dav/",
                username: "u",
                password: "p",
                enabled: false,
                calendars: [
                    {
                        href: "https://cal.example/dav/c3/",
                        displayName: "停用日历",
                        selected: true
                    }
                ]
            }
        ],
        ...overrides
    };
}

function meetingRows(
    blockId: string,
    overrides: Record<string, string> = {}
): HistoryAttrRow[] {
    const attrs: Record<string, string> = {
        "custom-calendar-account": "a1",
        "custom-calendar-calendar": "https://cal.example/dav/c1/",
        "custom-calendar-uid": `uid-${blockId}`,
        "custom-calendar-date": "2026-12-10",
        "custom-calendar-start": "2026-12-10 10:00",
        "custom-calendar-end": "2026-12-10 11:00",
        "custom-calendar-title": "周会",
        "custom-calendar-status": "confirmed",
        "custom-calendar-allday": "0",
        ...overrides
    };
    return Object.entries(attrs).map(([name, value]) => ({
        block_id: blockId,
        name,
        value
    }));
}

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1",
        recurrenceId: "",
        href: "",
        date: "2026-12-10",
        start: "2026-12-10 10:00",
        end: "2026-12-10 11:00",
        allDay: false,
        title: "周会",
        location: "",
        attendees: [],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function entry(blockId: string, overrides: Partial<MeetingEvent> = {}): HistoryMeeting {
    return { blockId, event: event({ uid: `uid-${blockId}`, ...overrides }) };
}

describe("historyIndexSql", () => {
    it("scopes the query to the daily-note notebook, callouts that carry a calendar uid", () => {
        const stmt = historyIndexSql("nb");
        expect(stmt).toContain("b.box = 'nb'");
        expect(stmt).toContain("b.type = 'callout'");
        expect(stmt).toContain("name = 'custom-calendar-uid'");
        expect(stmt).toContain("value <> ''");
        for (const name of [
            "custom-calendar-account",
            "custom-calendar-calendar",
            "custom-calendar-date",
            "custom-calendar-start",
            "custom-calendar-end",
            "custom-calendar-title",
            "custom-calendar-status",
            "custom-calendar-allday"
        ]) {
            expect(stmt).toContain(`'${name}'`);
        }
        expect(stmt).toContain("LIMIT 1000000");
    });

    it("escapes single quotes in the notebook id", () => {
        expect(historyIndexSql("o'brien")).toContain("b.box = 'o''brien'");
    });
});

describe("buildHistoryMeetings", () => {
    it("keeps only past meetings and sorts by date desc, start asc, end asc", () => {
        const rows = [
            ...meetingRows("today", {
                "custom-calendar-date": "2026-12-15",
                "custom-calendar-start": "2026-12-15 09:00",
                "custom-calendar-end": "2026-12-15 10:00"
            }),
            ...meetingRows("future", {
                "custom-calendar-date": "2026-12-18",
                "custom-calendar-start": "2026-12-18 09:00",
                "custom-calendar-end": "2026-12-18 10:00"
            }),
            ...meetingRows("old", {
                "custom-calendar-date": "2026-12-01",
                "custom-calendar-start": "2026-12-01 09:00",
                "custom-calendar-end": "2026-12-01 10:00",
                "custom-calendar-title": "月度总结"
            }),
            ...meetingRows("d10-late", {
                "custom-calendar-date": "2026-12-10",
                "custom-calendar-start": "2026-12-10 14:00",
                "custom-calendar-end": "2026-12-10 15:00"
            }),
            ...meetingRows("d10-early-long", {
                "custom-calendar-date": "2026-12-10",
                "custom-calendar-start": "2026-12-10 09:30",
                "custom-calendar-end": "2026-12-10 11:00"
            }),
            ...meetingRows("d10-early-short", {
                "custom-calendar-date": "2026-12-10",
                "custom-calendar-start": "2026-12-10 09:30",
                "custom-calendar-end": "2026-12-10 10:00"
            }),
            ...meetingRows("d14", {
                "custom-calendar-date": "2026-12-14",
                "custom-calendar-start": "2026-12-14 16:00",
                "custom-calendar-end": "2026-12-14 17:00",
                "custom-calendar-title": "对齐会"
            })
        ];
        const result = buildHistoryMeetings(rows, config(), "2026-12-15");
        expect(result.map((item) => item.blockId)).toEqual([
            "d14",
            "d10-early-short",
            "d10-early-long",
            "d10-late",
            "old"
        ]);
        expect(result[0].event.title).toBe("对齐会");
        expect(result[0].event.start).toBe("2026-12-14 16:00");
        expect(result[0].event.status).toBe("confirmed");
    });

    it("applies the enabled-account and selected-calendar visibility filter", () => {
        const rows = [
            ...meetingRows("ok"),
            ...meetingRows("unselected", {
                "custom-calendar-calendar": "https://cal.example/dav/c2/"
            }),
            ...meetingRows("disabled-account", {
                "custom-calendar-account": "a2",
                "custom-calendar-calendar": "https://cal.example/dav/c3/"
            }),
            ...meetingRows("deleted-account", { "custom-calendar-account": "a9" })
        ];
        const result = buildHistoryMeetings(rows, config(), "2026-12-15");
        expect(result.map((item) => item.blockId)).toEqual(["ok"]);
    });

    it("skips blocks without uid or account and dates that are not valid", () => {
        const rows = [
            ...meetingRows("no-uid", { "custom-calendar-uid": "" }),
            ...meetingRows("no-account", { "custom-calendar-account": "" }),
            ...meetingRows("bad-date", {
                "custom-calendar-date": "not-a-date",
                "custom-calendar-start": ""
            }),
            ...meetingRows("ok")
        ];
        const result = buildHistoryMeetings(rows, config(), "2026-12-15");
        expect(result.map((item) => item.blockId)).toEqual(["ok"]);
    });

    it("falls back to the start date when the date attribute is missing", () => {
        const rows = meetingRows("fallback", {
            "custom-calendar-date": "",
            "custom-calendar-start": "2026-12-09 10:00",
            "custom-calendar-end": "2026-12-09 11:00"
        });
        const result = buildHistoryMeetings(rows, config(), "2026-12-15");
        expect(result.map((item) => item.blockId)).toEqual(["fallback"]);
        expect(result[0].event.date).toBe("2026-12-09");
    });

    it("tolerates unrelated attribute rows and missing values", () => {
        const rows = [
            ...meetingRows("ok"),
            { block_id: "ok", name: "custom-calendar-location", value: "Room 1" },
            { block_id: "", name: "custom-calendar-uid", value: "x" },
            { block_id: "ok", name: "custom-other", value: "1" }
        ];
        expect(buildHistoryMeetings(rows, config(), "2026-12-15").map((m) => m.blockId)).toEqual([
            "ok"
        ]);
    });
});

describe("loadHistoryMeetings", () => {
    it("issues one SQL query and returns the parsed past meetings", async () => {
        const stmts: string[] = [];
        handler = (url, body) => {
            if (url === "/api/query/sql") {
                stmts.push(body?.stmt as string);
                return { code: 0, data: meetingRows("b1") };
            }
            return { code: 0, data: null };
        };
        const result = await loadHistoryMeetings("nb", config(), "2026-12-15");
        expect(stmts).toEqual([historyIndexSql("nb")]);
        expect(requests).toHaveLength(1);
        expect(result.map((item) => item.blockId)).toEqual(["b1"]);
    });

    it("propagates a failed query so the panel can offer a retry", async () => {
        handler = (url) =>
            url === "/api/query/sql" ? { code: -1, msg: "boom" } : { code: 0, data: null };
        await expect(loadHistoryMeetings("nb", config(), "2026-12-15")).rejects.toThrow("boom");
    });
});

describe("filterHistoryMeetings", () => {
    const entries = [
        entry("b1", { title: "Weekly Sync" }),
        entry("b2", { title: "需求评审会" }),
        entry("b3", { title: "sync 对齐" })
    ];

    it("filters by title keyword case-insensitively across the whole index", () => {
        expect(filterHistoryMeetings(entries, "  SYNC ").map((item) => item.blockId)).toEqual([
            "b1",
            "b3"
        ]);
        expect(filterHistoryMeetings(entries, "评审").map((item) => item.blockId)).toEqual([
            "b2"
        ]);
    });

    it("returns every entry for an empty or whitespace-only query", () => {
        expect(filterHistoryMeetings(entries, "")).toEqual(entries);
        expect(filterHistoryMeetings(entries, "   ")).toEqual(entries);
    });

    it("returns no entry when nothing matches", () => {
        expect(filterHistoryMeetings(entries, "不存在")).toEqual([]);
    });
});

describe("groupHistoryByDate", () => {
    it("groups consecutive entries by date preserving their order", () => {
        const sorted = [
            entry("h5", { date: "2026-12-14", title: "下午会" }),
            entry("h4", { date: "2026-12-14", title: "上午会" }),
            entry("h3", { date: "2026-12-10", title: "评审" }),
            entry("h2", { date: "2025-12-31", title: "跨年会" })
        ];
        const groups = groupHistoryByDate(sorted);
        expect(groups.map((group) => [group.date, group.items.map((item) => item.blockId)])).toEqual([
            ["2026-12-14", ["h5", "h4"]],
            ["2026-12-10", ["h3"]],
            ["2025-12-31", ["h2"]]
        ]);
    });

    it("returns no groups for an empty list", () => {
        expect(groupHistoryByDate([])).toEqual([]);
    });
});

describe("historyDayLabel", () => {
    it("adds the weekday and includes the year only for other years", () => {
        setMessages({}, "zh-CN");
        expect(historyDayLabel("2026-12-14", "2026-12-15")).toBe("12月14日 周一");
        expect(historyDayLabel("2025-12-31", "2026-12-15")).toBe("2025年12月31日 周三");
    });

    it("localizes the weekday and year for English", () => {
        setMessages({}, "en-US");
        expect(historyDayLabel("2026-12-14", "2026-12-15")).toBe("December 14 Mon");
        expect(historyDayLabel("2025-12-31", "2026-12-15")).toBe("December 31, 2025 Wed");
    });
});

describe("historyStatusKey", () => {
    it("maps the calendar status and conclusion presence to the badge copy key", () => {
        expect(historyStatusKey(entry("b1"), true)).toBe("meetingRecorded");
        expect(historyStatusKey(entry("b1"), false)).toBe("meetingPending");
        expect(historyStatusKey(entry("b1", { status: "cancelled" }), true)).toBe(
            "meetingCancelled"
        );
        expect(historyStatusKey(entry("b1", { status: "removed" }), false)).toBe(
            "meetingRemoved"
        );
    });
});

describe("readHistoryStatuses", () => {
    function fakeCalloutKernel(): void {
        const children: Record<string, { id: string; type: string; markdown: string }[]> = {
            recorded: [
                { id: "recorded-title", type: "p", markdown: "10:00 周会" },
                { id: "recorded-p", type: "p", markdown: "结论内容" }
            ],
            pending: [
                { id: "pending-title", type: "p", markdown: "11:00 评审" },
                { id: "pending-action", type: "i", markdown: "- 行动项" }
            ]
        };
        const attrs: Record<string, Record<string, string>> = {
            "recorded-title": { "custom-calendar-title-block": "1" },
            "pending-title": { "custom-calendar-title-block": "1" },
            "pending-action": { "custom-calendar-action": "1" }
        };
        handler = (url, body) => {
            if (url === "/api/block/getChildBlocks") {
                return { code: 0, data: children[body?.id as string] ?? [] };
            }
            if (url === "/api/attr/getBlockAttrs") {
                return { code: 0, data: attrs[body?.id as string] ?? {} };
            }
            return { code: 0, data: null };
        };
    }

    it("reads the conclusion state per block through the shared callout rule", async () => {
        fakeCalloutKernel();
        const result = await readHistoryStatuses(["recorded", "pending"]);
        expect(result).toEqual({ recorded: true, pending: false });
    });

    it("rejects when a status read fails so the page can be retried", async () => {
        handler = (url) =>
            url === "/api/block/getChildBlocks"
                ? { code: -1, msg: "kernel down" }
                : { code: 0, data: null };
        await expect(readHistoryStatuses(["recorded"])).rejects.toThrow("kernel down");
    });
});

describe("HISTORY_PAGE_SIZE", () => {
    it("pages history 20 meetings at a time", () => {
        expect(HISTORY_PAGE_SIZE).toBe(20);
    });
});
