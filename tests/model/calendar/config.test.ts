import { describe, expect, it } from "vitest";
import {
    accountSummary,
    calendarVisible,
    cloneCalendarConfig,
    DEFAULT_CALENDAR_CONFIG,
    isMeetingConfigured,
    newAccountId,
    normalizeCalendarConfig,
    validateCalendarAccounts
} from "@/model/calendar/config";
import { normalizeSettings } from "@/model/settings";

function account(overrides: Record<string, unknown> = {}) {
    return {
        id: "a1",
        name: "Work",
        serverUrl: "https://cal.example/dav",
        username: "user",
        password: "secret",
        enabled: true,
        calendars: [
            { href: "https://cal.example/dav/c1/", displayName: "Calendar 1", selected: true }
        ],
        ...overrides
    };
}

describe("normalizeCalendarConfig", () => {
    it("returns defaults for missing or malformed input", () => {
        expect(normalizeCalendarConfig(undefined)).toEqual(DEFAULT_CALENDAR_CONFIG);
        expect(normalizeCalendarConfig("nope")).toEqual(DEFAULT_CALENDAR_CONFIG);
    });

    it("drops accounts without a server url and keeps the rest", () => {
        const config = normalizeCalendarConfig({
            accounts: [account(), account({ id: "a2", serverUrl: "" })]
        });
        expect(config.accounts).toHaveLength(1);
        expect(config.accounts[0].id).toBe("a1");
    });

    it("regenerates duplicate account ids", () => {
        const config = normalizeCalendarConfig({
            accounts: [account(), account({ name: "Second" })]
        });
        expect(config.accounts).toHaveLength(2);
        expect(config.accounts[0].id).toBe("a1");
        expect(config.accounts[1].id).not.toBe("a1");
        expect(config.accounts[1].id).not.toBe("");
    });

    it("normalizes options and calendar selections", () => {
        const config = normalizeCalendarConfig({
            accounts: [
                account({
                    calendars: [
                        { href: "https://cal.example/dav/c1/", displayName: "C1", selected: true },
                        { href: "", displayName: "bad", selected: true }
                    ]
                })
            ],
            syncInterval: "weekly",
            backfillDays: 10,
            autoSyncOnOpen: "yes",
            includeAllDay: true,
            autoCreateDailyNote: false
        });
        expect(config.syncInterval).toBe("30min");
        expect(config.backfillDays).toBe(10);
        expect(config.autoSyncOnOpen).toBe(true);
        expect(config.includeAllDay).toBe(true);
        expect(config.autoCreateDailyNote).toBe(false);
        expect(config.accounts[0].calendars).toHaveLength(1);
    });

    it("accepts the old 14/30 backfill choices as the past window", () => {
        expect(normalizeCalendarConfig({ backfillDays: 14 }).backfillDays).toBe(14);
        expect(normalizeCalendarConfig({ backfillDays: 30 }).backfillDays).toBe(30);
        expect(normalizeCalendarConfig({ backfillDays: 30 }).forwardDays).toBe(0);
    });

    it("keeps any integer past window from 0 to 90", () => {
        expect(normalizeCalendarConfig({ backfillDays: 0 }).backfillDays).toBe(0);
        expect(normalizeCalendarConfig({ backfillDays: 10 }).backfillDays).toBe(10);
        expect(normalizeCalendarConfig({ backfillDays: 90 }).backfillDays).toBe(90);
    });

    it("clamps out-of-range and non-integer past values", () => {
        expect(normalizeCalendarConfig({ backfillDays: -3 }).backfillDays).toBe(0);
        expect(normalizeCalendarConfig({ backfillDays: 120 }).backfillDays).toBe(90);
        expect(normalizeCalendarConfig({ backfillDays: 7.9 }).backfillDays).toBe(7);
    });

    it("defaults an invalid past window to 7", () => {
        expect(normalizeCalendarConfig({}).backfillDays).toBe(7);
        expect(normalizeCalendarConfig({ backfillDays: "14" }).backfillDays).toBe(7);
        expect(normalizeCalendarConfig({ backfillDays: Number.NaN }).backfillDays).toBe(7);
    });

    it("defaults the future window to 0 and clamps it", () => {
        expect(normalizeCalendarConfig({}).forwardDays).toBe(0);
        expect(normalizeCalendarConfig({ forwardDays: 5 }).forwardDays).toBe(5);
        expect(normalizeCalendarConfig({ forwardDays: -1 }).forwardDays).toBe(0);
        expect(normalizeCalendarConfig({ forwardDays: 120 }).forwardDays).toBe(90);
        expect(normalizeCalendarConfig({ forwardDays: 2.5 }).forwardDays).toBe(2);
        expect(normalizeCalendarConfig({ forwardDays: "3" }).forwardDays).toBe(0);
    });
});

describe("calendarVisible", () => {
    it("is false without any account", () => {
        expect(calendarVisible(DEFAULT_CALENDAR_CONFIG)).toBe(false);
    });

    it("is false when every account is disabled", () => {
        expect(
            calendarVisible(normalizeCalendarConfig({ accounts: [account({ enabled: false })] }))
        ).toBe(false);
    });

    it("is false when no calendar is selected", () => {
        const config = normalizeCalendarConfig({
            accounts: [
                account({
                    calendars: [
                        { href: "https://cal.example/dav/c1/", displayName: "C1", selected: false }
                    ]
                })
            ]
        });
        expect(calendarVisible(config)).toBe(false);
    });

    it("is true with an enabled account and a selected calendar", () => {
        expect(calendarVisible(normalizeCalendarConfig({ accounts: [account()] }))).toBe(true);
    });
});

describe("accountSummary", () => {
    it("never exposes the password", () => {
        const summary = accountSummary(normalizeCalendarConfig({ accounts: [account()] }).accounts[0]);
        expect(summary).toEqual({
            id: "a1",
            name: "Work",
            serverUrl: "https://cal.example/dav",
            username: "user"
        });
        expect("password" in summary).toBe(false);
    });
});

describe("newAccountId", () => {
    it("creates distinct non-empty ids", () => {
        const first = newAccountId();
        const second = newAccountId();
        expect(first).not.toBe("");
        expect(first).not.toBe(second);
    });
});

describe("normalizeSettings calendar wiring", () => {
    it("normalizes a calendar block", () => {
        const settings = normalizeSettings({
            calendar: {
                accounts: [account()],
                backfillDays: 14,
                syncInterval: "manual"
            }
        });
        expect(settings.calendar.accounts).toHaveLength(1);
        expect(settings.calendar.backfillDays).toBe(14);
        expect(settings.calendar.syncInterval).toBe("manual");
    });

    it("falls back to defaults for a corrupt calendar block", () => {
        const settings = normalizeSettings({ calendar: 42 });
        expect(settings.calendar).toEqual(DEFAULT_CALENDAR_CONFIG);
    });
});

describe("calendar validation and cloning", () => {
    it("validates every account server url before saving", () => {
        expect(
            validateCalendarAccounts(
                normalizeCalendarConfig({ accounts: [account({ serverUrl: "https://cal.example/dav" })] })
            )
        ).toBeNull();
        expect(
            validateCalendarAccounts(
                normalizeCalendarConfig({ accounts: [account({ serverUrl: "http://cal.example/dav" })] })
            )
        ).toBe("settingsCalendarHttpsRequired");
    });

    it("deep-clones accounts, calendars and passwords", () => {
        const source = normalizeCalendarConfig({ accounts: [account()] });
        const clone = cloneCalendarConfig(source);
        clone.accounts[0].name = "changed";
        clone.accounts[0].calendars[0].selected = false;
        expect(source.accounts[0].name).toBe("Work");
        expect(source.accounts[0].calendars[0].selected).toBe(true);
        expect(clone.accounts[0].password).toBe(source.accounts[0].password);
    });

    it("tells whether a meeting belongs to an enabled account and selected calendar", () => {
        const config = normalizeCalendarConfig({ accounts: [account()] });
        const event = {
            accountId: "a1",
            calendarHref: "https://cal.example/dav/c1/"
        };
        expect(isMeetingConfigured(event, config)).toBe(true);
        expect(
            isMeetingConfigured(event, normalizeCalendarConfig({ accounts: [account({ enabled: false })] }))
        ).toBe(false);
        expect(
            isMeetingConfigured(
                { accountId: "a1", calendarHref: "https://cal.example/dav/other/" },
                config
            )
        ).toBe(false);
    });
});

describe("password requirement", () => {
    it("rejects an enabled account with an empty password", () => {
        expect(
            validateCalendarAccounts(
                normalizeCalendarConfig({ accounts: [account({ password: "" })] })
            )
        ).toBe("settingsCalendarPasswordRequired");
    });

    it("does not let a disabled account with an empty password block saving", () => {
        expect(
            validateCalendarAccounts(
                normalizeCalendarConfig({
                    accounts: [account({ password: "", enabled: false })]
                })
            )
        ).toBeNull();
    });
});
