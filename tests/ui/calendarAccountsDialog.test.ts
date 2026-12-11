import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import {
    cloneCalendarConfig,
    DEFAULT_CALENDAR_CONFIG,
    type CalendarConfig
} from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";
import {
    buildCalendarAccountsPanel,
    type CalendarAccountsHandlers
} from "@/ui/calendarAccountsDialog";

setMessages(
    {
        settingsCalendarAccountsTitle: "日历账号",
        settingsCalendarAddTitle: "添加日历账号",
        settingsCalendarEditTitle: "编辑账号",
        settingsCalendarSelectCalendarsTitle: "选择日历",
        settingsCalendarDialogNote:
            "其他标准 CalDAV 服务在添加时选「通用 CalDAV」，填服务商提供的地址即可。",
        settingsCalendarDone: "完成",
        settingsCalendarEmptyTitle: "还没有日历账号",
        settingsCalendarEmptyDesc:
            "添加后，会议会出现在看板的「会议」列，并写进当天日记的「会议」区。",
        settingsCalendarAddAccountButton: "＋ 添加日历账号",
        settingsCalendarAddAnother: "＋ 添加账号",
        settingsCalendarUnsavedHint: "修改将在设置页点「保存」后生效",
        settingsCalendarAccountLastSync: "最近同步 {time}",
        settingsCalendarAccountSyncing: "同步中…",
        settingsCalendarAccountDisabled: "已停用",
        settingsCalendarAccountFailed: "同步失败 · {reason}",
        settingsCalendarFailureUnauthorized: "凭据失效",
        settingsCalendarFailureNetwork: "网络失败",
        settingsCalendarFailureServer: "服务端错误",
        settingsCalendarCalendarsSelected: "已选 {count} 个日历",
        settingsCalendarCalendarsNone: "未选择日历 · 不会同步",
        settingsCalendarSync: "同步",
        settingsCalendarSyncSaveFirst: "保存设置后可用",
        settingsCalendarRemove: "移除账号",
        settingsCalendarRemoveConfirmMessage:
            "移除后该账号停止同步，账号密码将被删除；日记里已有的会议记录会保留。",
        settingsCalendarConfirmRemove: "移除",
        settingsCalendarAccountRemoved: "账号已移除；日记里已有的会议记录会保留。",
        settingsCalendarEdit: "编辑",
        cancel: "取消"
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

function draftOf(
    accounts: CalendarAccount[],
    overrides: Partial<CalendarConfig> = {}
): CalendarConfig {
    return cloneCalendarConfig({ ...DEFAULT_CALENDAR_CONFIG, accounts, ...overrides });
}

interface Mounted {
    panel: ReturnType<typeof buildCalendarAccountsPanel>;
    handlers: CalendarAccountsHandlers;
    draft: CalendarConfig;
}

function mount(
    saved: CalendarConfig,
    overrides: Partial<CalendarAccountsHandlers> = {},
    draft: CalendarConfig = cloneCalendarConfig(saved)
): Mounted {
    const handlers: CalendarAccountsHandlers = {
        connect: vi.fn(async () => ({ ok: true as const, calendars: [] })),
        onSyncNow: vi.fn(),
        getSavedCalendar: () => cloneCalendarConfig(saved),
        getSyncStatus: () => ({
            syncing: false,
            failedAccountIds: [],
            lastSyncAt: "",
            accountStatuses: {}
        }),
        notify: vi.fn(),
        onTitle: vi.fn(),
        onClose: vi.fn(),
        ...overrides
    };
    const panel = buildCalendarAccountsPanel(draft, handlers);
    return { panel, handlers, draft };
}

function q<T extends HTMLElement>(root: HTMLElement, testId: string): T {
    return root.querySelector(`[data-testid="${testId}"]`) as T;
}

describe("calendar accounts dialog — list view", () => {
    it("renders the empty state and starts the wizard from it", () => {
        const { panel, handlers } = mount(draftOf([]));
        expect(panel.element.textContent).toContain("还没有日历账号");
        expect(handlers.onTitle).toHaveBeenLastCalledWith("日历账号");
        q<HTMLButtonElement>(panel.element, "calendar-add-account").click();
        expect(handlers.onTitle).toHaveBeenLastCalledWith("添加日历账号");
    });

    it("renders a DingTalk card with status, badge and meta", () => {
        const saved = draftOf([
            account({
                name: "我的钉钉日历",
                serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
                username: "u_1",
                calendars: [
                    {
                        href: "https://calendar.dingtalk.com/dav/u_1/primary/c1/",
                        displayName: "C1",
                        selected: true
                    }
                ]
            })
        ]);
        const { panel } = mount(saved, {
            getSyncStatus: () => ({
                syncing: false,
                failedAccountIds: [],
                lastSyncAt: "2026-12-11 08:20",
                accountStatuses: { a1: "ok" }
            })
        });
        const card = q<HTMLElement>(panel.element, "calendar-account-card");
        expect(card.textContent).toContain("我的钉钉日历");
        expect(q<HTMLElement>(card, "calendar-account-badge").textContent).toBe("钉");
        expect(q<HTMLElement>(card, "calendar-account-status").textContent).toBe(
            "最近同步 08:20"
        );
        expect(q<HTMLElement>(card, "calendar-account-meta").textContent).toBe(
            "u_1 · calendar.dingtalk.com · 已选 1 个日历"
        );
    });

    it("shows disabled, failed and never-synced states", () => {
        const disabled = mount(
            draftOf([account({ enabled: false })]),
            {
                getSyncStatus: () => ({
                    syncing: false,
                    failedAccountIds: [],
                    lastSyncAt: "2026-12-11 08:20",
                    accountStatuses: { a1: "ok" }
                })
            }
        );
        expect(
            q<HTMLElement>(disabled.panel.element, "calendar-account-status").textContent
        ).toBe("已停用");

        for (const [status, text] of [
            ["unauthorized", "同步失败 · 凭据失效"],
            ["network", "同步失败 · 网络失败"],
            ["server", "同步失败 · 服务端错误"]
        ] as const) {
            const failed = mount(draftOf([account()]), {
                getSyncStatus: () => ({
                    syncing: false,
                    failedAccountIds: ["a1"],
                    lastSyncAt: "",
                    accountStatuses: { a1: status }
                })
            });
            expect(
                q<HTMLElement>(failed.panel.element, "calendar-account-status").textContent
            ).toBe(text);
        }

        const never = mount(draftOf([account()]));
        expect(q<HTMLElement>(never.panel.element, "calendar-account-status").textContent).toBe(
            ""
        );
    });

    it("toggles the account enable switch in the draft", () => {
        const { panel, draft } = mount(draftOf([account()]));
        const toggle = q<HTMLInputElement>(panel.element, "calendar-account-enabled");
        expect(toggle.checked).toBe(true);
        toggle.checked = false;
        toggle.dispatchEvent(new Event("change"));
        expect(draft.accounts[0].enabled).toBe(false);
    });

    it("gates the sync button on the account matching the saved config", () => {
        const saved = draftOf([account()]);
        const clean = mount(saved);
        const sync = q<HTMLButtonElement>(clean.panel.element, "calendar-sync");
        expect(sync.disabled).toBe(false);
        sync.click();
        expect(clean.handlers.onSyncNow).toHaveBeenCalledWith("a1");

        const changedDraft = cloneCalendarConfig(saved);
        changedDraft.accounts[0].name = "Renamed";
        const dirty = mount(saved, {}, changedDraft);
        const dirtySync = q<HTMLButtonElement>(dirty.panel.element, "calendar-sync");
        expect(dirtySync.disabled).toBe(true);
        expect(dirtySync.title).toBe("保存设置后可用");

        const created = mount(draftOf([]), {}, draftOf([account({ id: "new-1" })]));
        expect(q<HTMLButtonElement>(created.panel.element, "calendar-sync").disabled).toBe(true);
    });

    it("removes an account only after inline confirmation", () => {
        const { panel, handlers, draft } = mount(draftOf([account()]));
        q<HTMLButtonElement>(panel.element, "calendar-menu").click();
        q<HTMLButtonElement>(panel.element, "calendar-menu-remove").click();
        expect(panel.element.textContent).toContain(
            "移除后该账号停止同步，账号密码将被删除；日记里已有的会议记录会保留。"
        );
        q<HTMLButtonElement>(panel.element, "calendar-remove-confirm-no").click();
        expect(draft.accounts).toHaveLength(1);

        q<HTMLButtonElement>(panel.element, "calendar-menu").click();
        q<HTMLButtonElement>(panel.element, "calendar-menu-remove").click();
        q<HTMLButtonElement>(panel.element, "calendar-remove-confirm-yes").click();
        expect(draft.accounts).toHaveLength(0);
        expect(handlers.notify).toHaveBeenCalledWith(
            "账号已移除；日记里已有的会议记录会保留。"
        );
    });

    it("shows the unsaved hint only when the draft differs", () => {
        const saved = draftOf([account()]);
        const equal = mount(saved);
        expect(
            equal.panel.element.querySelector('[data-testid="calendar-dirty-hint"]')
        ).toBeNull();

        const draft = cloneCalendarConfig(saved);
        draft.autoSyncOnOpen = !draft.autoSyncOnOpen;
        const dirty = mount(saved, {}, draft);
        expect(q<HTMLElement>(dirty.panel.element, "calendar-dirty-hint").textContent).toBe(
            "修改将在设置页点「保存」后生效"
        );
    });

    it("closes through the done button", () => {
        const { panel, handlers } = mount(draftOf([]));
        q<HTMLButtonElement>(panel.element, "calendar-done").click();
        expect(handlers.onClose).toHaveBeenCalled();
    });

    it("shows the no-calendars secondary line", () => {
        const { panel } = mount(draftOf([account({ calendars: [] })]));
        expect(q<HTMLElement>(panel.element, "calendar-account-meta").textContent).toBe(
            "u · cal.example · 未选择日历 · 不会同步"
        );
    });
});
