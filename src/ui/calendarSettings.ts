import { t, tf } from "@/i18n";
import { MAX_SYNC_DAYS, type CalendarConfig, type SyncInterval } from "@/model/calendar/config";
import type { CalendarSyncStatus } from "@/stores/calendarStore";

export interface CalendarSectionHandlers {
    openManager(): void;
    getSyncStatus(): CalendarSyncStatus;
}

export interface CalendarSectionView {
    element: HTMLElement;
    /** Recomputes the summary/badge from the current draft. */
    refresh(): void;
}

export interface CalendarOptionItem {
    title: string;
    description: string;
    createActionElement(): HTMLElement;
}

function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    testId?: string
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className !== "") {
        node.className = className;
    }
    if (testId !== undefined) {
        node.dataset.testid = testId;
    }
    return node;
}

function button(label: string, className: string, testId: string): HTMLButtonElement {
    const node = element("button", className, testId);
    node.type = "button";
    node.textContent = label;
    return node;
}

/**
 * The settings-page section: a summary line plus the button that opens the
 * account-manager dialog. It never renders account forms itself.
 */
export function buildCalendarSection(
    draft: CalendarConfig,
    handlers: CalendarSectionHandlers
): CalendarSectionView {
    const root = element("div", "calendar-settings-section");
    const summary = element("span", "calendar-settings-summary", "calendar-summary");
    const manage = button("", "b3-button b3-button--outline", "calendar-manage");
    manage.addEventListener("click", () => handlers.openManager());
    root.append(summary, manage);

    const render = (): void => {
        const accounts = draft.accounts;
        manage.textContent =
            accounts.length === 0
                ? t("settingsCalendarAddAccountShort")
                : t("settingsCalendarManage");
        if (accounts.length === 0) {
            summary.textContent = t("settingsCalendarSummaryNone");
            return;
        }
        const status = handlers.getSyncStatus();
        const enabled = accounts.filter((account) => account.enabled).length;
        const failed = accounts.filter(
            (account) => account.enabled && status.failedAccountIds.includes(account.id)
        ).length;
        const parts = [tf("settingsCalendarSummaryAccounts", { count: accounts.length })];
        if (enabled < accounts.length) {
            parts.push(tf("settingsCalendarSummaryEnabled", { count: enabled }));
        }
        if (failed > 0) {
            summary.textContent = parts.join(" · ");
            const failedSpan = element("span", "calendar-summary-failed", "calendar-summary-failed");
            failedSpan.textContent = tf("settingsCalendarSummaryFailed", { count: failed });
            summary.append(document.createTextNode(" · "), failedSpan);
            return;
        }
        if (status.lastSyncAt !== "") {
            parts.push(
                tf("settingsCalendarSummaryLastSync", { time: status.lastSyncAt.slice(11) })
            );
        }
        summary.textContent = parts.join(" · ");
    };

    render();
    return { element: root, refresh: render };
}

function buildSwitch(
    draft: CalendarConfig,
    key: "autoSyncOnOpen" | "includeAllDay" | "autoCreateDailyNote",
    testId: string
): HTMLInputElement {
    const input = element("input", "b3-switch fn__flex-center", testId);
    input.type = "checkbox";
    input.checked = draft[key];
    input.addEventListener("change", () => {
        draft[key] = input.checked;
    });
    return input;
}

function buildIntervalSelect(draft: CalendarConfig): HTMLSelectElement {
    const select = element("select", "b3-select fn__size200", "calendar-interval");
    for (const value of ["30min", "open", "manual"] as const) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = t(`settingsCalendarInterval_${value}`);
        select.append(option);
    }
    select.value = draft.syncInterval;
    select.addEventListener("change", () => {
        draft.syncInterval = select.value as SyncInterval;
    });
    return select;
}

/** Integer day input; out-of-range values clamp, empty/invalid reverts. */
function buildDaysInput(
    draft: CalendarConfig,
    key: "backfillDays" | "forwardDays",
    testId: string
): HTMLInputElement {
    const input = element("input", "b3-input fn__size200", testId);
    input.type = "number";
    input.min = "0";
    input.max = String(MAX_SYNC_DAYS);
    input.step = "1";
    input.value = String(draft[key]);
    input.addEventListener("change", () => {
        const raw = input.value.trim();
        const parsed = Number(raw);
        if (raw === "" || !Number.isFinite(parsed)) {
            input.value = String(draft[key]);
            return;
        }
        const next = Math.min(MAX_SYNC_DAYS, Math.max(0, Math.trunc(parsed)));
        draft[key] = next;
        input.value = String(next);
    });
    return input;
}

/** The six sync option rows, in spec order. */
export function buildCalendarOptionItems(draft: CalendarConfig): CalendarOptionItem[] {
    return [
        {
            title: t("settingsCalendarAutoSync"),
            description: t("settingsCalendarAutoSyncDesc"),
            createActionElement: () => buildSwitch(draft, "autoSyncOnOpen", "calendar-auto-sync")
        },
        {
            title: t("settingsCalendarInterval"),
            description: t("settingsCalendarIntervalDesc"),
            createActionElement: () => buildIntervalSelect(draft)
        },
        {
            title: t("settingsCalendarPastDays"),
            description: t("settingsCalendarPastDaysDesc"),
            createActionElement: () =>
                buildDaysInput(draft, "backfillDays", "calendar-backfill")
        },
        {
            title: t("settingsCalendarFutureDays"),
            description: t("settingsCalendarFutureDaysDesc"),
            createActionElement: () =>
                buildDaysInput(draft, "forwardDays", "calendar-forward")
        },
        {
            title: t("settingsIncludeAllDay"),
            description: t("settingsCalendarIncludeAllDayDesc"),
            createActionElement: () =>
                buildSwitch(draft, "includeAllDay", "calendar-include-allday")
        },
        {
            title: t("settingsAutoCreateDailyNote"),
            description: t("settingsCalendarAutoCreateNoteDesc"),
            createActionElement: () =>
                buildSwitch(draft, "autoCreateDailyNote", "calendar-auto-create-note")
        }
    ];
}
