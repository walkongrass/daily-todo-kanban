import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CALENDAR_CONFIG, type CalendarConfig } from "@/model/calendar/config";
import { createCalendarScheduler, type SchedulerDeps } from "@/model/calendar/scheduler";

function visibleConfig(overrides: Partial<CalendarConfig> = {}): CalendarConfig {
    return {
        ...DEFAULT_CALENDAR_CONFIG,
        accounts: [
            {
                id: "a1",
                name: "Work",
                serverUrl: "https://cal.example/dav",
                username: "u",
                password: "p",
                enabled: true,
                calendars: [
                    {
                        href: "https://cal.example/dav/c1/",
                        displayName: "C1",
                        selected: true
                    }
                ]
            }
        ],
        ...overrides
    };
}

function harness(config: CalendarConfig) {
    let timerCallback: (() => void) | null = null;
    const sync = vi.fn(async () => undefined);
    const deps: SchedulerDeps = {
        now: () => new Date(2026, 11, 11, 9, 0, 0),
        setInterval: vi.fn((callback: () => void) => {
            timerCallback = callback;
            return 1;
        }),
        clearInterval: vi.fn(),
        sync
    };
    const current = { value: config };
    const scheduler = createCalendarScheduler(() => current.value, deps);
    return {
        scheduler,
        deps,
        sync,
        current,
        fireTimer: () => timerCallback?.()
    };
}

describe("createCalendarScheduler", () => {
    it("does nothing without a visible account", () => {
        const { scheduler, deps, sync } = harness(DEFAULT_CALENDAR_CONFIG);
        scheduler.start();
        scheduler.boardOpened();
        void scheduler.syncNow();
        expect(deps.setInterval).not.toHaveBeenCalled();
        expect(sync).not.toHaveBeenCalled();
    });

    it("syncs on board open and every 30 minutes when configured", () => {
        const { scheduler, deps, sync, fireTimer } = harness(visibleConfig());
        scheduler.start();
        expect(deps.setInterval).toHaveBeenCalledWith(expect.any(Function), 30 * 60 * 1000);
        scheduler.boardOpened();
        expect(sync).toHaveBeenCalledWith("open");
        fireTimer();
        expect(sync).toHaveBeenCalledWith("interval");
    });

    it("skips the open sync when auto-sync is off or the mode is manual", () => {
        const off = harness(visibleConfig({ autoSyncOnOpen: false }));
        off.scheduler.boardOpened();
        expect(off.sync).not.toHaveBeenCalled();

        const manual = harness(visibleConfig({ syncInterval: "manual" }));
        manual.scheduler.start();
        manual.scheduler.boardOpened();
        expect(manual.deps.setInterval).not.toHaveBeenCalled();
        expect(manual.sync).not.toHaveBeenCalled();
    });

    it("does not register an interval for open-only or manual modes", () => {
        const openOnly = harness(visibleConfig({ syncInterval: "open" }));
        openOnly.scheduler.start();
        expect(openOnly.deps.setInterval).not.toHaveBeenCalled();

        const manual = harness(visibleConfig({ syncInterval: "manual" }));
        manual.scheduler.start();
        expect(manual.deps.setInterval).not.toHaveBeenCalled();
    });

    it("reconfigures when start is called again and stop clears the timer", () => {
        const { scheduler, deps, current } = harness(visibleConfig());
        scheduler.start();
        expect(deps.setInterval).toHaveBeenCalledTimes(1);
        current.value = DEFAULT_CALENDAR_CONFIG;
        scheduler.start();
        expect(deps.clearInterval).toHaveBeenCalledWith(1);
        expect(scheduler.isRunning()).toBe(false);
        vi.mocked(deps.setInterval).mockClear();
        scheduler.start();
        expect(deps.setInterval).not.toHaveBeenCalled();
    });

    it("syncs manually even when auto-sync is off, but not when invisible", async () => {
        const { scheduler, sync } = harness(visibleConfig({ autoSyncOnOpen: false }));
        await scheduler.syncNow();
        expect(sync).toHaveBeenCalledWith("manual");

        const hidden = harness(DEFAULT_CALENDAR_CONFIG);
        await hidden.scheduler.syncNow();
        expect(hidden.sync).not.toHaveBeenCalled();
    });
});
