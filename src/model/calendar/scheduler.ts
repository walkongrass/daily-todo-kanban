import { calendarVisible, type CalendarConfig } from "@/model/calendar/config";

export type SyncReason = "open" | "interval" | "manual";

export interface SchedulerDeps {
    now(): Date;
    setInterval(callback: () => void, ms: number): number;
    clearInterval(id: number): void;
    sync(reason: SyncReason): Promise<void>;
}

export interface CalendarScheduler {
    start(): void;
    stop(): void;
    boardOpened(): void;
    syncNow(): Promise<void>;
    isRunning(): boolean;
}

const THIRTY_MINUTES = 30 * 60 * 1000;

/**
 * Owns the automatic sync triggers: board open, a 30-minute interval, and a
 * manual call. Nothing is scheduled and no sync runs while the calendar is
 * invisible (no enabled account with a selected calendar).
 */
export function createCalendarScheduler(
    config: () => CalendarConfig,
    deps: SchedulerDeps
): CalendarScheduler {
    let timer: number | null = null;

    const stop = (): void => {
        if (timer !== null) {
            deps.clearInterval(timer);
            timer = null;
        }
    };

    const start = (): void => {
        stop();
        const current = config();
        if (!calendarVisible(current)) {
            return;
        }
        if (current.syncInterval === "30min") {
            timer = deps.setInterval(() => {
                void deps.sync("interval");
            }, THIRTY_MINUTES);
        }
    };

    const boardOpened = (): void => {
        const current = config();
        if (!calendarVisible(current) || !current.autoSyncOnOpen) {
            return;
        }
        if (current.syncInterval === "manual") {
            return;
        }
        void deps.sync("open");
    };

    const syncNow = (): Promise<void> => {
        if (!calendarVisible(config())) {
            return Promise.resolve();
        }
        return deps.sync("manual");
    };

    return {
        start,
        stop,
        boardOpened,
        syncNow,
        isRunning: () => timer !== null
    };
}
