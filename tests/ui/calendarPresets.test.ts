import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR_CONFIG } from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";
import {
    accountHost,
    accountMatchesSaved,
    calendarConfigChanged,
    connectionFieldsUnchanged,
    dingTalkUserLevelUrl,
    inferCalendarService
} from "@/ui/calendarPresets";

function account(overrides: Partial<CalendarAccount> = {}): CalendarAccount {
    return {
        id: "a1",
        name: "Work",
        serverUrl: "https://cal.example/dav",
        username: "u",
        password: "secret",
        enabled: true,
        calendars: [],
        ...overrides
    };
}

function config(accounts: CalendarAccount[] = []) {
    return { ...DEFAULT_CALENDAR_CONFIG, accounts };
}

describe("inferCalendarService", () => {
    it("recognizes every stored DingTalk form, including /primary and /primary/", () => {
        for (const url of [
            "calendar.dingtalk.com",
            "https://calendar.dingtalk.com/",
            "https://calendar.dingtalk.com/dav",
            "https://calendar.dingtalk.com/dav/",
            "https://calendar.dingtalk.com/dav/u_1/primary",
            "https://calendar.dingtalk.com/dav/u_1/primary/"
        ]) {
            expect(inferCalendarService(url), url).toBe("dingtalk");
        }
    });

    it("keeps other DingTalk paths and other hosts generic", () => {
        for (const url of [
            "https://calendar.dingtalk.com/dav/u_1/other",
            "https://calendar.dingtalk.com/dav/users/u_1",
            "https://cal.example.com/dav/"
        ]) {
            expect(inferCalendarService(url), url).toBe("generic");
        }
    });
});

describe("dingTalkUserLevelUrl", () => {
    it("encodes the username once and ends with exactly one slash", () => {
        expect(dingTalkUserLevelUrl("u_1")).toBe(
            "https://calendar.dingtalk.com/dav/u_1/primary/"
        );
        expect(dingTalkUserLevelUrl("测试 用户")).toBe(
            "https://calendar.dingtalk.com/dav/%E6%B5%8B%E8%AF%95%20%E7%94%A8%E6%88%B7/primary/"
        );
    });
});

describe("accountHost", () => {
    it("returns the host without scheme or path", () => {
        expect(accountHost("https://nextcloud.example.com/dav/")).toBe(
            "nextcloud.example.com"
        );
        expect(accountHost("cal.example.com")).toBe("cal.example.com");
    });
});

describe("connectionFieldsUnchanged", () => {
    it("treats trailing-slash variants of the same address as unchanged", () => {
        expect(
            connectionFieldsUnchanged(account(), {
                service: "generic",
                serverUrl: "https://cal.example/dav/",
                username: "u",
                password: ""
            })
        ).toBe(true);
    });

    it("is false when the password, username or address changed", () => {
        const form = {
            service: "generic" as const,
            serverUrl: "https://cal.example/dav",
            username: "u",
            password: ""
        };
        expect(connectionFieldsUnchanged(account(), { ...form, password: "new" })).toBe(false);
        expect(connectionFieldsUnchanged(account(), { ...form, username: "u2" })).toBe(false);
        expect(
            connectionFieldsUnchanged(account(), { ...form, serverUrl: "https://other.example/dav" })
        ).toBe(false);
    });

    it("compares DingTalk accounts through the generated user-level URL", () => {
        const dingtalk = account({
            serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
            username: "u_1"
        });
        expect(
            connectionFieldsUnchanged(dingtalk, {
                service: "dingtalk",
                serverUrl: "",
                username: "u_1",
                password: ""
            })
        ).toBe(true);
        expect(
            connectionFieldsUnchanged(dingtalk, {
                service: "dingtalk",
                serverUrl: "",
                username: "u_2",
                password: ""
            })
        ).toBe(false);
        const bare = account({
            serverUrl: "https://calendar.dingtalk.com/dav",
            username: "u_1"
        });
        expect(
            connectionFieldsUnchanged(bare, {
                service: "dingtalk",
                serverUrl: "",
                username: "u_1",
                password: ""
            })
        ).toBe(false);
    });
});

describe("accountMatchesSaved", () => {
    it("matches an identical saved account", () => {
        const saved = config([account()]);
        expect(accountMatchesSaved(account(), saved)).toBe(true);
    });

    it("is false when a calendar selection changes or the account is new", () => {
        const saved = config([
            account({
                calendars: [{ href: "c1", displayName: "C1", selected: true }]
            })
        ]);
        const changed = account({
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        });
        expect(accountMatchesSaved(changed, saved)).toBe(false);
        expect(accountMatchesSaved(account({ id: "new" }), saved)).toBe(false);
    });
});

describe("calendarConfigChanged", () => {
    it("is false for a deep-equal config", () => {
        const saved = config([account()]);
        expect(calendarConfigChanged(config([account()]), saved)).toBe(false);
    });

    it("is true when an account is added or removed", () => {
        const saved = config([account()]);
        expect(calendarConfigChanged(config([account(), account({ id: "a2" })]), saved)).toBe(true);
        expect(calendarConfigChanged(config([]), saved)).toBe(true);
    });

    it("is true when any option changes", () => {
        const saved = config([account()]);
        const cases: Array<Partial<typeof DEFAULT_CALENDAR_CONFIG>> = [
            { autoSyncOnOpen: !DEFAULT_CALENDAR_CONFIG.autoSyncOnOpen },
            { syncInterval: "manual" },
            { backfillDays: 14 },
            { forwardDays: 1 },
            { includeAllDay: !DEFAULT_CALENDAR_CONFIG.includeAllDay },
            { autoCreateDailyNote: !DEFAULT_CALENDAR_CONFIG.autoCreateDailyNote }
        ];
        for (const change of cases) {
            expect(calendarConfigChanged({ ...saved, ...change }, saved)).toBe(true);
        }
    });

    it("does not depend on account order", () => {
        const a = account();
        const b = account({ id: "a2", name: "Personal" });
        expect(calendarConfigChanged(config([b, a]), config([a, b]))).toBe(false);
    });
});
