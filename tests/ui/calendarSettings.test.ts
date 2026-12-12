import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import {
    cloneCalendarConfig,
    DEFAULT_CALENDAR_CONFIG,
    type CalendarConfig
} from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";
import type { CalendarSyncStatus } from "@/stores/calendarStore";
import { buildCalendarOptionItems, buildCalendarSection } from "@/ui/calendarSettings";

setMessages(
    {
        settingsCalendarManage: "管理账号",
        settingsCalendarAddAccountShort: "添加账号",
        settingsCalendarSummaryNone: "未配置",
        settingsCalendarSummaryAccounts: "已配置 {count} 个账号",
        settingsCalendarSummaryEnabled: "{count} 个启用",
        settingsCalendarSummaryFailed: "{count} 个同步失败",
        settingsCalendarSummaryLastSync: "最近同步 {time}",
        settingsCalendarAutoSync: "打开看板时自动同步",
        settingsCalendarAutoSyncDesc: "打开任务看板时顺带拉取会议",
        settingsCalendarInterval: "同步频率",
        settingsCalendarIntervalDesc: "看板打开期间的自动同步节奏",
        settingsCalendarInterval_30min: "打开看板时 + 每 30 分钟",
        settingsCalendarInterval_open: "仅打开看板时",
        settingsCalendarInterval_manual: "仅手动",
        settingsCalendarPastDays: "过去天数",
        settingsCalendarPastDaysDesc: "同步今天之前 N 天的会议（0 = 只同步今天）",
        settingsCalendarFutureDays: "未来天数",
        settingsCalendarFutureDaysDesc: "提前同步今天之后 N 天的会议（0 = 不写未来日记）",
        settingsIncludeAllDay: "包含全天日程",
        settingsCalendarIncludeAllDayDesc: "默认不显示全天日程",
        settingsAutoCreateDailyNote: "只有会议的日子自动创建日记",
        settingsCalendarAutoCreateNoteDesc: "当天没有任务、但有会议时也建一篇日记"
    },
    "zh-CN"
);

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

function config(accounts: CalendarAccount[], overrides: Partial<CalendarConfig> = {}): CalendarConfig {
    return cloneCalendarConfig({ ...DEFAULT_CALENDAR_CONFIG, accounts, ...overrides });
}

function syncStatus(overrides: Partial<CalendarSyncStatus> = {}): CalendarSyncStatus {
    return {
        syncing: false,
        failedAccountIds: [],
        lastSyncAt: "",
        accountStatuses: {},
        ...overrides
    };
}

function mount(draft: CalendarConfig, overrides: { getSyncStatus?: () => CalendarSyncStatus } = {}) {
    const handlers = {
        openManager: vi.fn(),
        getSyncStatus: overrides.getSyncStatus ?? (() => syncStatus())
    };
    const view = buildCalendarSection(draft, handlers);
    return { view, handlers };
}

function q<T extends HTMLElement>(root: HTMLElement, testId: string): T {
    return root.querySelector(`[data-testid="${testId}"]`) as T;
}

describe("calendar settings section", () => {
    it("summarizes the empty configuration", () => {
        const { view } = mount(config([]));
        expect(q<HTMLElement>(view.element, "calendar-summary").textContent).toBe("未配置");
        expect(q<HTMLButtonElement>(view.element, "calendar-manage").textContent).toBe(
            "添加账号"
        );
    });

    it("counts enabled accounts and failures with a danger segment", () => {
        const draft = config([
            account({ id: "a1", enabled: true }),
            account({ id: "a2", enabled: false })
        ]);
        const failed = mount(draft, {
            getSyncStatus: () =>
                syncStatus({ failedAccountIds: ["a1"], lastSyncAt: "2026-12-11 08:20" })
        });
        expect(q<HTMLElement>(failed.view.element, "calendar-summary").textContent).toBe(
            "已配置 2 个账号 · 1 个启用 · 1 个同步失败"
        );
        expect(
            q<HTMLElement>(failed.view.element, "calendar-summary-failed")
        ).toBeTruthy();

        const ok = mount(draft, {
            getSyncStatus: () => syncStatus({ lastSyncAt: "2026-12-11 08:20" })
        });
        expect(q<HTMLElement>(ok.view.element, "calendar-summary").textContent).toBe(
            "已配置 2 个账号 · 1 个启用 · 最近同步 08:20"
        );

        const never = mount(draft);
        expect(q<HTMLElement>(never.view.element, "calendar-summary").textContent).toBe(
            "已配置 2 个账号 · 1 个启用"
        );
        expect(
            never.view.element.querySelector('[data-testid="calendar-summary-failed"]')
        ).toBeNull();
    });

    it("opens the manager from the manage button", () => {
        const { view, handlers } = mount(config([account()]));
        const manage = q<HTMLButtonElement>(view.element, "calendar-manage");
        expect(manage.textContent).toBe("管理账号");
        manage.click();
        expect(handlers.openManager).toHaveBeenCalledTimes(1);
    });

    it("refresh picks up draft changes", () => {
        const draft = config([]);
        const { view } = mount(draft);
        draft.accounts.push(account());
        view.refresh();
        expect(q<HTMLElement>(view.element, "calendar-summary").textContent).toBe(
            "已配置 1 个账号"
        );
        expect(q<HTMLButtonElement>(view.element, "calendar-manage").textContent).toBe(
            "管理账号"
        );
    });
});

describe("calendar settings option rows", () => {
    it("provides the six spec rows in order", () => {
        const items = buildCalendarOptionItems(config([]));
        expect(items.map((item) => item.title)).toEqual([
            "打开看板时自动同步",
            "同步频率",
            "过去天数",
            "未来天数",
            "包含全天日程",
            "只有会议的日子自动创建日记"
        ]);
        expect(items[0].description).toBe("打开任务看板时顺带拉取会议");
        expect(items[1].description).toBe("看板打开期间的自动同步节奏");
        expect(items[2].description).toBe("同步今天之前 N 天的会议（0 = 只同步今天）");
        expect(items[3].description).toBe("提前同步今天之后 N 天的会议（0 = 不写未来日记）");
        expect(items[4].description).toBe("默认不显示全天日程");
        expect(items[5].description).toBe("当天没有任务、但有会议时也建一篇日记");
    });

    it("mutates the draft through its controls", () => {
        const draft = config([]);
        const items = buildCalendarOptionItems(draft);
        const controls = items.map((item) => item.createActionElement());

        const auto = controls[0] as HTMLInputElement;
        expect(auto.checked).toBe(true);
        auto.checked = false;
        auto.dispatchEvent(new Event("change"));
        expect(draft.autoSyncOnOpen).toBe(false);

        const interval = controls[1] as HTMLSelectElement;
        expect(interval.value).toBe("30min");
        interval.value = "manual";
        interval.dispatchEvent(new Event("change"));
        expect(draft.syncInterval).toBe("manual");

        const backfill = controls[2] as HTMLInputElement;
        expect(backfill.type).toBe("number");
        expect(backfill.value).toBe("7");
        backfill.value = "14";
        backfill.dispatchEvent(new Event("change"));
        expect(draft.backfillDays).toBe(14);

        const forward = controls[3] as HTMLInputElement;
        expect(forward.type).toBe("number");
        expect(forward.value).toBe("0");
        forward.value = "3";
        forward.dispatchEvent(new Event("change"));
        expect(draft.forwardDays).toBe(3);

        const allDay = controls[4] as HTMLInputElement;
        expect(allDay.checked).toBe(false);
        allDay.checked = true;
        allDay.dispatchEvent(new Event("change"));
        expect(draft.includeAllDay).toBe(true);

        const autoCreate = controls[5] as HTMLInputElement;
        expect(autoCreate.checked).toBe(true);
        autoCreate.checked = false;
        autoCreate.dispatchEvent(new Event("change"));
        expect(draft.autoCreateDailyNote).toBe(false);
    });

    it("clamps day inputs to 0–90 and reverts invalid input", () => {
        const draft = config([]);
        const controls = buildCalendarOptionItems(draft).map((item) =>
            item.createActionElement()
        );
        const past = controls[2] as HTMLInputElement;
        past.value = "120";
        past.dispatchEvent(new Event("change"));
        expect(draft.backfillDays).toBe(90);
        expect(past.value).toBe("90");

        past.value = "-5";
        past.dispatchEvent(new Event("change"));
        expect(draft.backfillDays).toBe(0);
        expect(past.value).toBe("0");

        past.value = "";
        past.dispatchEvent(new Event("change"));
        expect(draft.backfillDays).toBe(0);
        expect(past.value).toBe("0");

        const forward = controls[3] as HTMLInputElement;
        forward.value = "120";
        forward.dispatchEvent(new Event("change"));
        expect(draft.forwardDays).toBe(90);
        expect(forward.value).toBe("90");

        forward.value = "";
        forward.dispatchEvent(new Event("change"));
        expect(draft.forwardDays).toBe(90);
        expect(forward.value).toBe("90");
    });
});
