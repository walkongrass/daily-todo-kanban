import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import {
    cloneCalendarConfig,
    DEFAULT_CALENDAR_CONFIG,
    type CalendarConfig
} from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";
import type { CalendarSyncStatus } from "@/stores/calendarStore";
import {
    buildCalendarAccountsPanel,
    type CalendarAccountsHandlers,
    type CalendarConnectResult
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
        settingsCalendarChooseService: "选择你的日历服务",
        settingsCalendarChooseServiceLead: "选择后只会让你填必要的字段；选错了可以回去重选。",
        settingsCalendarServiceDingTalk: "钉钉日历",
        settingsCalendarServiceDingTalkDesc: "自动使用用户级地址，只需 CalDAV 用户名和密码",
        settingsCalendarServiceGeneric: "通用 CalDAV",
        settingsCalendarServiceGenericDesc: "iCloud、Nextcloud、群晖等标准 CalDAV 服务",
        settingsCalendarStepService: "选择服务",
        settingsCalendarStepForm: "填写账号",
        settingsCalendarStepCalendars: "选择日历",
        settingsCalendarFormLeadDingTalk:
            "钉钉只需要 CalDAV 用户名和密码，服务器地址会自动生成。",
        settingsCalendarFormLeadGeneric: "填写服务商提供的 CalDAV 地址与账号密码。",
        settingsCalendarAccountName: "账号名称",
        settingsCalendarAccountNamePlaceholder: "例如：我的钉钉日历",
        settingsCalendarDingTalkUsername: "CalDAV 用户名",
        settingsCalendarDingTalkUsernamePlaceholder: "u_xxxxxxxx",
        settingsCalendarDingTalkUsernameHint:
            "钉钉「日历设置 → 同步 → 获取 CalDAV 账号」里生成，形如 u_xxx，不是手机号或邮箱。",
        settingsCalendarServer: "服务器地址",
        settingsCalendarServerAuto: "服务器地址（自动）",
        settingsCalendarDingTalkAutoUrlHint: "只需在上方填用户名，无需填写服务器地址。",
        settingsCalendarDingTalkUrlTemplate:
            "https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/",
        settingsCalendarDingTalkHelp: "如何获取钉钉 CalDAV 账号？",
        settingsCalendarDingTalkHelpStep1: "打开钉钉日历，进入「设置 → 同步 → 获取 CalDAV 账号」；",
        settingsCalendarDingTalkHelpStep2:
            "复制生成的 u_ 开头用户名和密码（密码只显示一次，请立即填写）；",
        settingsCalendarDingTalkHelpStep3:
            "建议在钉钉里随时重置这组密码，插件只保存在本机。",
        settingsCalendarDingTalkHelpNote: "服务器地址会按用户名自动生成，不需要手动拼。",
        settingsCalendarGenericServerHint:
            "填服务商提供的 CalDAV 访问地址；必须使用 HTTPS（本机调试除外）。",
        settingsCalendarGenericServerPlaceholder: "https://caldav.example.com/dav/",
        settingsCalendarNext: "下一步",
        settingsCalendarBack: "上一步",
        settingsCalendarConnectedCalendars: "✓ 连接成功，发现 {count} 个日历",
        settingsCalendarUnauthorizedDetail:
            "凭据无效（HTTP {status}）。请检查用户名和密码；钉钉请使用「获取 CalDAV 账号」生成的密码。",
        settingsCalendarDingTalkPathHint:
            "连接失败（HTTP {status}）。钉钉需要用户级地址：https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/（结尾 /primary/ 必须带）。",
        settingsCalendarConnectFailedNetwork: "连接失败（网络超时）",
        settingsCalendarConnectFailedStatus: "连接失败（HTTP {status}）。请检查服务器地址是否完整。",
        settingsCalendarConnectFailed: "连接失败",
        settingsCalendarUnauthorized: "凭据无效",
        settingsCalendarSelectCalendarsLead:
            "✓ 连接成功。勾选要显示在看板和日记里的日历；只列出事件日历。",
        settingsCalendarEventsOnly: "仅同步事件",
        settingsCalendarSelectAtLeastOne: "请至少选择一个日历",
        settingsCalendarAccountAdded: "账号已添加，会议将同步到日记",
        settingsCalendarAccountUpdated: "账号已更新",
        settingsCalendarDefaultDingTalkName: "我的钉钉日历",
        settingsCalendarFocusServer: "请填写服务器地址",
        settingsCalendarFocusUsername: "请填写账号",
        settingsCalendarFocusPassword: "请输入密码",
        settingsCalendarUsername: "账号",
        settingsCalendarPassword: "密码",
        settingsCalendarPasswordKeep: "留空保持不变",
        settingsCalendarPasswordRequired: "请输入密码",
        settingsCalendarTest: "测试连接",
        settingsCalendarTesting: "连接中…",
        settingsCalendarHttpsRequired: "服务器地址必须使用 HTTPS（本机 localhost 调试除外）",
        settingsCalendarServerRequired: "请填写服务器地址",
        settingsCalendarServerInvalid: "服务器地址格式不正确",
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
        onSyncNow: vi.fn(async () => {}),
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
        const saved = draftOf([
            account({ calendars: [{ href: "c1", displayName: "C1", selected: true }] })
        ]);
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

function openWizard(mounted: Mounted, service: "dingtalk" | "generic"): void {
    q<HTMLButtonElement>(mounted.panel.element, "calendar-add-account").click();
    q<HTMLButtonElement>(mounted.panel.element, `calendar-provider-${service}`).click();
}

function fill(mounted: Mounted, testId: string, value: string): void {
    const input = q<HTMLInputElement>(mounted.panel.element, testId);
    input.value = value;
    input.dispatchEvent(new Event("input"));
}

describe("calendar accounts dialog — add wizard", () => {
    it("chooses the DingTalk preset and shows only the CalDAV fields", () => {
        const m = mount(draftOf([]));
        q<HTMLButtonElement>(m.panel.element, "calendar-add-account").click();
        expect(m.panel.element.textContent).toContain("选择你的日历服务");
        q<HTMLButtonElement>(m.panel.element, "calendar-provider-dingtalk").click();
        expect(m.handlers.onTitle).toHaveBeenLastCalledWith("添加日历账号");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user")).toBeTruthy();
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-password")).toBeTruthy();
        expect(
            m.panel.element.querySelector('[data-testid="calendar-form-server"]')
        ).toBeNull();
        expect(q<HTMLElement>(m.panel.element, "calendar-auto-url").textContent).toBe(
            "https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/"
        );
    });

    it("updates the automatic DingTalk URL while typing", () => {
        const m = mount(draftOf([]));
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-user", "测试 用户");
        expect(q<HTMLElement>(m.panel.element, "calendar-auto-url").textContent).toBe(
            "https://calendar.dingtalk.com/dav/%E6%B5%8B%E8%AF%95%20%E7%94%A8%E6%88%B7/primary/"
        );
    });

    it("validates required fields before connecting", () => {
        const m = mount(draftOf([]));
        openWizard(m, "dingtalk");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        expect(m.handlers.notify).toHaveBeenCalledWith("请填写账号");
        expect(m.handlers.connect).not.toHaveBeenCalled();
        fill(m, "calendar-form-user", "u_1");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        expect(m.handlers.notify).toHaveBeenLastCalledWith("请输入密码");
        expect(m.handlers.connect).not.toHaveBeenCalled();
    });

    it("tests DingTalk with the generated URL and finishes the wizard", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "工作日历", selected: false }]
        }));
        const m = mount(draftOf([]), { connect });
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-user", "u_1");
        fill(m, "calendar-form-password", "secret");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        expect(connect).toHaveBeenCalledWith({
            serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
            username: "u_1",
            password: "secret"
        });
        await vi.waitFor(() =>
            expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy()
        );
        expect(m.panel.element.textContent).toContain(
            "✓ 连接成功。勾选要显示在看板和日记里的日历"
        );
        const box = q<HTMLInputElement>(m.panel.element, "calendar-choice");
        box.checked = true;
        box.dispatchEvent(new Event("change"));
        q<HTMLButtonElement>(m.panel.element, "calendar-finish").click();
        expect(m.draft.accounts).toHaveLength(1);
        const created = m.draft.accounts[0];
        expect(created.name).toBe("我的钉钉日历");
        expect(created.serverUrl).toBe("https://calendar.dingtalk.com/dav/u_1/primary/");
        expect(created.username).toBe("u_1");
        expect(created.password).toBe("secret");
        expect(created.enabled).toBe(true);
        expect(created.calendars).toEqual([
            { href: "c1", displayName: "工作日历", selected: true }
        ]);
        expect(m.handlers.notify).toHaveBeenCalledWith("账号已添加，会议将同步到日记");
        expect(q<HTMLElement>(m.panel.element, "calendar-account-card")).toBeTruthy();
    });

    it("requires at least one calendar", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        }));
        const m = mount(draftOf([]), { connect });
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-user", "u_1");
        fill(m, "calendar-form-password", "secret");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() =>
            expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy()
        );
        q<HTMLButtonElement>(m.panel.element, "calendar-finish").click();
        expect(m.handlers.notify).toHaveBeenLastCalledWith("请至少选择一个日历");
        expect(m.draft.accounts).toHaveLength(0);
    });

    it("generic requires a valid HTTPS address, allowing only local HTTP", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        }));
        const m = mount(draftOf([]), { connect });
        openWizard(m, "generic");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        expect(m.handlers.notify).toHaveBeenCalledWith("请填写服务器地址");
        fill(m, "calendar-form-server", "http://cal.example.com/dav");
        fill(m, "calendar-form-user", "u");
        fill(m, "calendar-form-password", "p");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        expect(m.handlers.notify).toHaveBeenLastCalledWith(
            "服务器地址必须使用 HTTPS（本机 localhost 调试除外）"
        );
        expect(connect).not.toHaveBeenCalled();
        fill(m, "calendar-form-server", "http://localhost:8765/dav");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        expect(connect).toHaveBeenCalledWith({
            serverUrl: "http://localhost:8765/dav",
            username: "u",
            password: "p"
        });
    });

    it("shows categorized failures and keeps the typed password", async () => {
        const unauthorized = mount(draftOf([]), {
            connect: vi.fn(async () => ({
                ok: false as const,
                kind: "unauthorized",
                status: 401
            }))
        });
        openWizard(unauthorized, "dingtalk");
        fill(unauthorized, "calendar-form-user", "u_1");
        fill(unauthorized, "calendar-form-password", "secret");
        q<HTMLButtonElement>(unauthorized.panel.element, "calendar-test").click();
        await vi.waitFor(() =>
            expect(
                q<HTMLElement>(unauthorized.panel.element, "calendar-status-line").textContent
            ).toBe(
                "凭据无效（HTTP 401）。请检查用户名和密码；钉钉请使用「获取 CalDAV 账号」生成的密码。"
            )
        );
        expect(
            q<HTMLInputElement>(unauthorized.panel.element, "calendar-form-password").value
        ).toBe("secret");

        const ding400 = mount(draftOf([]), {
            connect: vi.fn(async () => ({ ok: false as const, kind: "server", status: 400 }))
        });
        openWizard(ding400, "dingtalk");
        fill(ding400, "calendar-form-user", "u_1");
        fill(ding400, "calendar-form-password", "secret");
        q<HTMLButtonElement>(ding400.panel.element, "calendar-test").click();
        await vi.waitFor(() =>
            expect(
                q<HTMLElement>(ding400.panel.element, "calendar-status-line").textContent
            ).toBe(
                "连接失败（HTTP 400）。钉钉需要用户级地址：https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/（结尾 /primary/ 必须带）。"
            )
        );

        const network = mount(draftOf([]), {
            connect: vi.fn(async () => ({ ok: false as const, kind: "network" }))
        });
        openWizard(network, "dingtalk");
        fill(network, "calendar-form-user", "u_1");
        fill(network, "calendar-form-password", "secret");
        q<HTMLButtonElement>(network.panel.element, "calendar-test").click();
        await vi.waitFor(() =>
            expect(
                q<HTMLElement>(network.panel.element, "calendar-status-line").textContent
            ).toBe("连接失败（网络超时）")
        );
    });

    it("keeps fields for the same service and clears them when switching", () => {
        const m = mount(draftOf([]));
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-name", "Mine");
        fill(m, "calendar-form-user", "u_1");
        fill(m, "calendar-form-password", "p");
        q<HTMLButtonElement>(m.panel.element, "calendar-back").click();
        expect(m.panel.element.textContent).toContain("选择你的日历服务");
        q<HTMLButtonElement>(m.panel.element, "calendar-provider-dingtalk").click();
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-name").value).toBe("Mine");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user").value).toBe("u_1");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-password").value).toBe("p");
        q<HTMLButtonElement>(m.panel.element, "calendar-back").click();
        q<HTMLButtonElement>(m.panel.element, "calendar-provider-generic").click();
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-name").value).toBe("Mine");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user").value).toBe("");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-password").value).toBe("");
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-server").value).toBe("");
    });

    it("returns from the calendar step with the tested state preserved", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        }));
        const m = mount(draftOf([]), { connect });
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-user", "u_1");
        fill(m, "calendar-form-password", "secret");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() =>
            expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy()
        );
        q<HTMLButtonElement>(m.panel.element, "calendar-back").click();
        expect(q<HTMLElement>(m.panel.element, "calendar-status-line").textContent).toBe(
            "✓ 连接成功，发现 1 个日历"
        );
        const primary = q<HTMLButtonElement>(m.panel.element, "calendar-test");
        expect(primary.textContent).toBe("下一步");
        primary.click();
        expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy();
        expect(connect).toHaveBeenCalledTimes(1);
    });
});

function openEdit(mounted: Mounted): void {
    q<HTMLButtonElement>(mounted.panel.element, "calendar-edit").click();
}

function editAccount(overrides: Partial<CalendarAccount> = {}): CalendarAccount {
    return account({
        serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
        username: "u_1",
        calendars: [{ href: "c1", displayName: "C1", selected: true }],
        ...overrides
    });
}

describe("calendar accounts dialog — edit flow", () => {
    it("opens the editor for a saved DingTalk /primary/ account", () => {
        const m = mount(draftOf([editAccount()]));
        openEdit(m);
        expect(m.handlers.onTitle).toHaveBeenLastCalledWith("编辑账号");
        expect(
            m.panel.element.querySelector('[data-testid="calendar-form-server"]')
        ).toBeNull();
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user").value).toBe("u_1");
        const pass = q<HTMLInputElement>(m.panel.element, "calendar-form-password");
        expect(pass.value).toBe("");
        expect(pass.placeholder).toBe("留空保持不变");
    });

    it("skips the test only when fields are unchanged and calendars exist", () => {
        const m = mount(draftOf([editAccount()]));
        openEdit(m);
        const primary = q<HTMLButtonElement>(m.panel.element, "calendar-test");
        expect(primary.textContent).toBe("下一步");
        primary.click();
        const box = q<HTMLInputElement>(m.panel.element, "calendar-choice");
        expect(box.checked).toBe(true);
        expect(m.handlers.connect).not.toHaveBeenCalled();
    });

    it("forces a test for an old account without selected calendars", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        }));
        const m = mount(draftOf([editAccount({ calendars: [] })]), { connect });
        openEdit(m);
        const primary = q<HTMLButtonElement>(m.panel.element, "calendar-test");
        expect(primary.textContent).toBe("测试连接");
        primary.click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        expect(connect).toHaveBeenCalledWith({
            serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
            username: "u_1",
            password: "secret"
        });
        await vi.waitFor(() =>
            expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy()
        );
    });

    it("forces a test after a connection field changes and saves the new username", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        }));
        const m = mount(draftOf([editAccount()]), { connect });
        openEdit(m);
        fill(m, "calendar-form-user", "u_2");
        const primary = q<HTMLButtonElement>(m.panel.element, "calendar-test");
        expect(primary.textContent).toBe("测试连接");
        primary.click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        expect(connect).toHaveBeenCalledWith({
            serverUrl: "https://calendar.dingtalk.com/dav/u_2/primary/",
            username: "u_2",
            password: "secret"
        });
        await vi.waitFor(() =>
            expect(q<HTMLInputElement>(m.panel.element, "calendar-choice")).toBeTruthy()
        );
        const box = q<HTMLInputElement>(m.panel.element, "calendar-choice");
        expect(box.checked).toBe(true);
        q<HTMLButtonElement>(m.panel.element, "calendar-finish").click();
        const edited = m.draft.accounts[0];
        expect(edited.username).toBe("u_2");
        expect(edited.serverUrl).toBe("https://calendar.dingtalk.com/dav/u_2/primary/");
        expect(edited.password).toBe("secret");
        expect(m.handlers.notify).toHaveBeenCalledWith("账号已更新");
    });

    it("saves a typed password and the merged calendar selection", async () => {
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [
                { href: "c1", displayName: "C1", selected: false },
                { href: "c2", displayName: "C2", selected: false }
            ]
        }));
        const m = mount(draftOf([editAccount()]), { connect });
        openEdit(m);
        fill(m, "calendar-form-password", "newpass");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        expect(connect).toHaveBeenCalledWith({
            serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
            username: "u_1",
            password: "newpass"
        });
        await vi.waitFor(() =>
            expect(m.panel.element.querySelectorAll('[data-testid="calendar-choice"]')).toHaveLength(2)
        );
        const boxes = m.panel.element.querySelectorAll<HTMLInputElement>(
            '[data-testid="calendar-choice"]'
        );
        expect(boxes[0].checked).toBe(true);
        boxes[1].checked = true;
        boxes[1].dispatchEvent(new Event("change"));
        q<HTMLButtonElement>(m.panel.element, "calendar-finish").click();
        const edited = m.draft.accounts[0];
        expect(edited.password).toBe("newpass");
        expect(edited.calendars).toEqual([
            { href: "c1", displayName: "C1", selected: true },
            { href: "c2", displayName: "C2", selected: true }
        ]);
    });

    it("accepts /primary without the trailing slash when editing", () => {
        const m = mount(
            draftOf([editAccount({ serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary" })])
        );
        openEdit(m);
        expect(
            m.panel.element.querySelector('[data-testid="calendar-form-server"]')
        ).toBeNull();
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-test").textContent).toBe(
            "下一步"
        );
    });

    it("prefills a generic account and requires a test after the address changes", () => {
        const m = mount(
            draftOf([
                account({
                    serverUrl: "https://nextcloud.example.com/dav",
                    username: "me",
                    calendars: [{ href: "c1", displayName: "C1", selected: true }]
                })
            ])
        );
        openEdit(m);
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-server").value).toBe(
            "https://nextcloud.example.com/dav"
        );
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user").value).toBe("me");
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-test").textContent).toBe(
            "下一步"
        );
        fill(m, "calendar-form-server", "https://nextcloud.example.com/other");
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-test").textContent).toBe(
            "测试连接"
        );
    });

    it("keeps the account id and enabled state on save", () => {
        const m = mount(draftOf([editAccount({ id: "stable-id", enabled: false })]));
        openEdit(m);
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        q<HTMLButtonElement>(m.panel.element, "calendar-finish").click();
        expect(m.draft.accounts[0].id).toBe("stable-id");
        expect(m.draft.accounts[0].enabled).toBe(false);
    });

    it("returns to the list without touching the draft when backing out", () => {
        const m = mount(draftOf([editAccount()]));
        openEdit(m);
        fill(m, "calendar-form-name", "Changed");
        q<HTMLButtonElement>(m.panel.element, "calendar-back").click();
        expect(q<HTMLElement>(m.panel.element, "calendar-account-name").textContent).toBe(
            "Work"
        );
        expect(m.draft.accounts[0].name).toBe("Work");
    });
});

function syncStatus(overrides: Partial<CalendarSyncStatus> = {}): CalendarSyncStatus {
    return {
        syncing: false,
        failedAccountIds: [],
        lastSyncAt: "",
        accountStatuses: {},
        ...overrides
    };
}

describe("calendar accounts dialog — final review fixes", () => {
    it("discards a test result when the form changed while it ran", async () => {
        let resolveConnect: ((value: CalendarConnectResult) => void) | null = null;
        const connect = vi.fn(
            () =>
                new Promise<CalendarConnectResult>((resolve) => {
                    resolveConnect = resolve;
                })
        );
        const m = mount(draftOf([]), { connect });
        openWizard(m, "dingtalk");
        fill(m, "calendar-form-user", "u_1");
        fill(m, "calendar-form-password", "secret");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
        fill(m, "calendar-form-user", "u_2");
        resolveConnect!({
            ok: true,
            calendars: [{ href: "c1", displayName: "C1", selected: false }]
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-test").textContent).toBe(
            "测试连接"
        );
        expect(
            m.panel.element.querySelector('[data-testid="calendar-choice"]')
        ).toBeNull();
    });

    it("ignores a pending test when the user starts editing another account", async () => {
        let resolveConnect: ((value: CalendarConnectResult) => void) | null = null;
        const connect = vi.fn(
            () =>
                new Promise<CalendarConnectResult>((resolve) => {
                    resolveConnect = resolve;
                })
        );
        const saved = draftOf([
            account({
                id: "a1",
                serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/",
                username: "u_1",
                calendars: [{ href: "c1", displayName: "C1", selected: true }]
            }),
            account({
                id: "a2",
                serverUrl: "https://calendar.dingtalk.com/dav/u_2/primary/",
                username: "u_2",
                calendars: [{ href: "c2", displayName: "C2", selected: true }]
            })
        ]);
        const m = mount(saved, { connect });
        const firstCards = m.panel.element.querySelectorAll<HTMLElement>(
            '[data-testid="calendar-account-card"]'
        );
        q<HTMLButtonElement>(firstCards[0], "calendar-edit").click();
        fill(m, "calendar-form-user", "u_1x");
        q<HTMLButtonElement>(m.panel.element, "calendar-test").click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
        q<HTMLButtonElement>(m.panel.element, "calendar-back").click();
        const secondCards = m.panel.element.querySelectorAll<HTMLElement>(
            '[data-testid="calendar-account-card"]'
        );
        q<HTMLButtonElement>(secondCards[1], "calendar-edit").click();
        resolveConnect!({
            ok: true,
            calendars: [
                {
                    href: "https://calendar.dingtalk.com/dav/u_1x/primary/c9/",
                    displayName: "A-Cal",
                    selected: true
                }
            ]
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(q<HTMLInputElement>(m.panel.element, "calendar-form-user").value).toBe("u_2");
        expect(
            m.panel.element.querySelector('[data-testid="calendar-choice"]')
        ).toBeNull();
        expect(m.panel.element.textContent).not.toContain("A-Cal");
    });

    it("forces a test when saved calendars exist but none are selected", () => {
        const m = mount(
            draftOf([
                editAccount({
                    calendars: [{ href: "c1", displayName: "C1", selected: false }]
                })
            ])
        );
        openEdit(m);
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-test").textContent).toBe(
            "测试连接"
        );
    });

    it("disables sync without selected calendars and while a sync runs", async () => {
        const saved = draftOf([
            account({ calendars: [{ href: "c1", displayName: "C1", selected: true }] })
        ]);
        let syncing = false;
        let releaseSync: (() => void) | null = null;
        const onSyncNow = vi.fn(async () => {
            syncing = true;
            await new Promise<void>((resolve) => {
                releaseSync = resolve;
            });
            syncing = false;
        });
        const m = mount(saved, {
            onSyncNow,
            getSyncStatus: () => syncStatus({ syncing })
        });
        const sync = q<HTMLButtonElement>(m.panel.element, "calendar-sync");
        expect(sync.disabled).toBe(false);
        sync.click();
        expect(q<HTMLElement>(m.panel.element, "calendar-account-status").textContent).toBe(
            "同步中…"
        );
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-sync").disabled).toBe(true);
        releaseSync!();
        await vi.waitFor(() =>
            expect(
                q<HTMLElement>(m.panel.element, "calendar-account-status").textContent
            ).not.toBe("同步中…")
        );
        expect(q<HTMLButtonElement>(m.panel.element, "calendar-sync").disabled).toBe(false);

        const noSelection = mount(
            draftOf([
                account({
                    calendars: [{ href: "c1", displayName: "C1", selected: false }]
                })
            ])
        );
        expect(
            q<HTMLButtonElement>(noSelection.panel.element, "calendar-sync").disabled
        ).toBe(true);
    });
});
