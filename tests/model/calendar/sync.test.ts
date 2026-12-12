import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApplyResult } from "@/model/calendar/apply";
import type { RawOccurrence } from "@/model/calendar/ical";
import type { StoredMeeting } from "@/model/calendar/meetings";
import {
    dedupeAcrossAccounts,
    syncCalendar,
    syncWindow,
    type SyncDeps
} from "@/model/calendar/sync";
import type { CalendarAccount, CalendarChoice, MeetingEvent } from "@/model/calendar/types";
import { normalizeCalendarConfig, type CalendarConfig } from "@/model/calendar/config";

function choice(href: string, selected = true): CalendarChoice {
    return { href, displayName: href, selected };
}

function account(id: string, calendars: CalendarChoice[]): CalendarAccount {
    return {
        id,
        name: id,
        serverUrl: "https://cal.example/dav",
        username: "u",
        password: "p",
        enabled: true,
        calendars
    };
}

function occurrence(overrides: Partial<RawOccurrence> = {}): RawOccurrence {
    return {
        uid: "uid-1@example",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        start: new Date(2026, 11, 11, 10, 0),
        end: new Date(2026, 11, 11, 11, 0),
        allDay: false,
        title: "周会",
        location: "Room 1",
        attendees: ["Alice"],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function config(accounts: CalendarAccount[], overrides: Record<string, unknown> = {}): CalendarConfig {
    return normalizeCalendarConfig({ accounts, ...overrides });
}

function stored(meeting: MeetingEvent): StoredMeeting {
    return {
        blockId: `block-${meeting.uid}`,
        docId: "doc-1",
        titleBlockId: null,
        event: meeting,
        hasConclusion: false,
        reschedulePending: false,
        actionItems: []
    };
}

const applyResult: ApplyResult = {
    created: 1,
    updated: 0,
    moved: 0,
    removed: 0,
    skipped: 0,
    pending: []
};

interface Harness {
    deps: SyncDeps;
    listEvents: ReturnType<typeof vi.fn>;
    apply: ReturnType<typeof vi.fn>;
}

function harness(): Harness {
    const listEvents = vi.fn(async () => [occurrence()]);
    const apply = vi.fn(async () => applyResult);
    const deps: SyncDeps = {
        listEvents,
        listStoredMeetings: vi.fn(async () => []),
        checkEventExists: vi.fn(async () => "exists" as const),
        setMeetingStatus: vi.fn(async () => undefined),
        apply
    };
    return { deps, listEvents, apply };
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe("syncWindow", () => {
    it("covers today in full and the past N days, exclusive of tomorrow", () => {
        const window = syncWindow("2026-12-11", 7, 0);
        expect(window.dates).toEqual([
            "2026-12-04",
            "2026-12-05",
            "2026-12-06",
            "2026-12-07",
            "2026-12-08",
            "2026-12-09",
            "2026-12-10",
            "2026-12-11"
        ]);
        expect(window.start.getTime()).toBe(new Date(2026, 11, 4, 0, 0, 0).getTime());
        expect(window.end.getTime()).toBe(new Date(2026, 11, 12, 0, 0, 0).getTime());
        const afternoon = new Date(2026, 11, 11, 14, 0, 0);
        expect(afternoon.getTime()).toBeGreaterThanOrEqual(window.start.getTime());
        expect(afternoon.getTime()).toBeLessThan(window.end.getTime());
    });

    it("extends the window into the future by the forward day count", () => {
        const window = syncWindow("2026-12-11", 7, 2);
        expect(window.dates.slice(-3)).toEqual([
            "2026-12-11",
            "2026-12-12",
            "2026-12-13"
        ]);
        expect(window.end.getTime()).toBe(new Date(2026, 11, 14, 0, 0, 0).getTime());
    });

    it("keeps today only when both windows are zero", () => {
        const window = syncWindow("2026-12-11", 0, 0);
        expect(window.dates).toEqual(["2026-12-11"]);
        expect(window.start.getTime()).toBe(new Date(2026, 11, 11, 0, 0, 0).getTime());
        expect(window.end.getTime()).toBe(new Date(2026, 11, 12, 0, 0, 0).getTime());
    });
});

describe("dedupeAcrossAccounts", () => {
    it("keeps the account listed first for the same uid and recurrence", () => {
        const first = {
            ...event("a1", "uid-1")
        };
        const second = {
            ...event("a2", "uid-1")
        };
        expect(dedupeAcrossAccounts([second, first], ["a1", "a2"])).toEqual([first]);
    });
});

function event(accountId: string, uid: string): MeetingEvent {
    return {
        accountId,
        calendarHref: "https://cal.example/dav/c1/",
        uid,
        recurrenceId: "",
        href: `https://cal.example/dav/c1/${uid}.ics`,
        date: "2026-12-11",
        start: "2026-12-11 10:00",
        end: "2026-12-11 11:00",
        allDay: false,
        title: "周会",
        location: "",
        attendees: [],
        status: "confirmed",
        rrule: ""
    };
}

describe("syncCalendar", () => {
    it("isolates a failing account and still applies the healthy one", async () => {
        const { deps, listEvents, apply } = harness();
        listEvents.mockImplementation(async (account: CalendarAccount, href: string) => {
            if (account.id === "a1") {
                throw Object.assign(new Error("unauthorized"), { kind: "unauthorized", status: 401 });
            }
            return [occurrence({ uid: "uid-b" })];
        });
        const result = await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/")]), account("a2", [choice("https://cal.example/dav/c2/")])]),
            "2026-12-11",
            deps
        );
        expect(result.perAccount).toEqual([
            { accountId: "a1", status: "unauthorized", events: [] },
            { accountId: "a2", status: "ok", events: [expect.objectContaining({ uid: "uid-b", accountId: "a2" })] }
        ]);
        expect(apply).toHaveBeenCalledTimes(1);
    });

    it("does nothing when no account has a selected calendar", async () => {
        const { deps, listEvents, apply } = harness();
        const result = await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/", false)])]),
            "2026-12-11",
            deps
        );
        expect(result.perAccount).toEqual([]);
        expect(listEvents).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
    });

    it("queries the forward window and applies future dates", async () => {
        const { deps, listEvents, apply } = harness();
        await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/")])], {
                forwardDays: 2
            }),
            "2026-12-11",
            deps
        );
        const [, , start, end] = listEvents.mock.calls[0] as [unknown, unknown, Date, Date];
        expect(start.getTime()).toBe(new Date(2026, 11, 4, 0, 0, 0).getTime());
        expect(end.getTime()).toBe(new Date(2026, 11, 14, 0, 0, 0).getTime());
        const options = apply.mock.calls[0][2] as { dates: string[] };
        expect(options.dates).toContain("2026-12-13");
    });

    it("queries every selected calendar and converts occurrences to local events", async () => {
        const { deps, listEvents } = harness();
        listEvents.mockResolvedValue([occurrence()]);
        const result = await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/"), choice("https://cal.example/dav/c2/")])]),
            "2026-12-11",
            deps
        );
        expect(listEvents).toHaveBeenCalledTimes(2);
        expect(result.perAccount[0].events[0]).toMatchObject({
            accountId: "a1",
            calendarHref: "https://cal.example/dav/c1/",
            date: "2026-12-11",
            start: "2026-12-11 10:00",
            end: "2026-12-11 11:00"
        });
    });

    it("dedupes cross-account copies before applying", async () => {
        const { deps, listEvents, apply } = harness();
        listEvents.mockImplementation(async (account: CalendarAccount) => [
            occurrence({ uid: "same", href: `https://cal.example/dav/${account.id}/e.ics` })
        ]);
        await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/")]), account("a2", [choice("https://cal.example/dav/c2/")])]),
            "2026-12-11",
            deps
        );
        const grouped = apply.mock.calls[0][1] as Map<string, MeetingEvent[]>;
        expect(grouped.get("2026-12-11")).toHaveLength(1);
        expect(grouped.get("2026-12-11")?.[0].accountId).toBe("a1");
    });

    it("wires deletion detection to the account's own stored meetings", async () => {
        const { deps, listEvents } = harness();
        listEvents.mockImplementation(async (account: CalendarAccount) => {
            if (account.id === "a2") {
                throw Object.assign(new Error("unauthorized"), { kind: "unauthorized", status: 401 });
            }
            return [occurrence({ uid: "present" })];
        });
        const vanished = event("a1", "vanished");
        const failedAccount = event("a2", "failed");
        vi.mocked(deps.listStoredMeetings).mockResolvedValue([
            stored(vanished),
            stored(failedAccount)
        ]);
        vi.mocked(deps.checkEventExists).mockImplementation(async (account: CalendarAccount, href: string) =>
            href.includes("vanished") ? "missing" : "exists"
        );
        const result = await syncCalendar(
            "nb",
            config([account("a1", [choice("https://cal.example/dav/c1/")]), account("a2", [choice("https://cal.example/dav/c2/")])]),
            "2026-12-11",
            deps
        );
        expect(deps.setMeetingStatus).toHaveBeenCalledWith("block-vanished", "removed");
        expect(deps.setMeetingStatus).toHaveBeenCalledTimes(1);
        expect(result.removed).toBe(1);
    });

    it("coalesces concurrent calls into one sync", async () => {
        const { deps, listEvents, apply } = harness();
        let release: (value: RawOccurrence[]) => void = () => undefined;
        listEvents.mockImplementation(
            () =>
                new Promise<RawOccurrence[]>((resolve) => {
                    release = resolve;
                })
        );
        const cfg = config([account("a1", [choice("https://cal.example/dav/c1/")])]);
        const first = syncCalendar("nb", cfg, "2026-12-11", deps);
        const second = syncCalendar("nb", cfg, "2026-12-11", deps);
        release([occurrence()]);
        const [left, right] = await Promise.all([first, second]);
        expect(listEvents).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(left).toBe(right);
    });
});
