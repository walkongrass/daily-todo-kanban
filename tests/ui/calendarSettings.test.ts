import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, normalizeSettings } from "@/model/settings";
setMessages(
    {
        settingsCalendarConnectFailedStatus: "连接失败（HTTP {status}）",
        settingsCalendarConnectFailed: "连接失败",
        settingsCalendarUnauthorized: "凭据无效",
        settingsCalendarConnected: "连接成功",
        settingsCalendarTesting: "连接中…",
        settingsCalendarUnauthorizedStatus: "凭据无效（HTTP {status}）",
        settingsCalendarPasswordRequired: "请输入密码",
        settingsCalendarServerHint: "钉钉填 https://calendar.dingtalk.com/dav；其他服务填其 CalDAV 地址",
        settingsCalendarDingTalkPathHint:
            "连接失败（HTTP {status}）。钉钉需要用户级地址：https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/（结尾 /primary/ 必须带）"
    },
    "zh-CN"
);

import {
    buildCalendarSettings,
    validateAccountInput,
    validateServerUrl,
    type CalendarSettingsHandlers
} from "@/ui/calendarSettings";

function settings() {
    return normalizeSettings({ ...DEFAULT_SETTINGS });
}

function handlers(overrides: Partial<CalendarSettingsHandlers> = {}): CalendarSettingsHandlers {
    return {
        connect: vi.fn(async () => ({
            ok: true as const,
            calendars: [
                {
                    href: "https://cal.example/dav/c1/",
                    displayName: "工作日历",
                    selected: false
                }
            ]
        })),
        onSyncNow: vi.fn(),
        ...overrides
    };
}

describe("validateServerUrl", () => {
    it("requires https except for local mock hosts", () => {
        expect(validateServerUrl("https://cal.example/dav")).toBeNull();
        expect(validateServerUrl("calendar.example/dav")).toBeNull();
        expect(validateServerUrl("http://cal.example/dav")).toBe("settingsCalendarHttpsRequired");
        expect(validateServerUrl("http://localhost:8765/dav")).toBeNull();
        expect(validateServerUrl("http://127.0.0.1:8765/dav")).toBeNull();
        expect(validateServerUrl("http://[::1]:8765/dav")).toBeNull();
        expect(validateServerUrl("")).toBe("settingsCalendarServerRequired");
    });
});

describe("validateAccountInput", () => {
    it("requires a name and a username", () => {
        expect(
            validateAccountInput({ name: "", serverUrl: "https://cal.example/dav", username: "u" })
        ).toBe("settingsCalendarNameRequired");
        expect(
            validateAccountInput({ name: "Work", serverUrl: "", username: "u" })
        ).toBe("settingsCalendarServerRequired");
        expect(
            validateAccountInput({ name: "Work", serverUrl: "https://cal.example/dav", username: "" })
        ).toBe("settingsCalendarUsernameRequired");
        expect(
            validateAccountInput({
                name: "Work",
                serverUrl: "https://cal.example/dav",
                username: "u"
            })
        ).toBeNull();
    });
});

describe("buildCalendarSettings", () => {
    it("adds and removes accounts in the draft", () => {
        const draft = settings();
        const container = buildCalendarSettings(draft, handlers());
        const add = container.querySelector(
            '[data-testid="calendar-add-account"]'
        ) as HTMLButtonElement;
        add.click();
        expect(draft.calendar.accounts).toHaveLength(1);
        const name = container.querySelector(
            '[data-testid="calendar-account-name"]'
        ) as HTMLInputElement;
        expect(name).toBeTruthy();
        (container.querySelector('[data-testid="calendar-remove-account"]') as HTMLButtonElement).click();
        expect(draft.calendar.accounts).toHaveLength(0);
    });

    it("keeps the password field masked and blank", () => {
        const draft = settings();
        draft.calendar.accounts.push({
            id: "a1",
            name: "Work",
            serverUrl: "https://cal.example/dav",
            username: "u",
            password: "secret",
            enabled: true,
            calendars: []
        });
        const container = buildCalendarSettings(draft, handlers());
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        expect(password.type).toBe("password");
        expect(password.value).toBe("");
    });

    it("tests the connection and lists calendars for selection", async () => {
        const draft = settings();
        const connect = vi.fn(async () => ({
            ok: true as const,
            calendars: [
                { href: "https://cal.example/dav/c1/", displayName: "工作日历", selected: false }
            ]
        }));
        const container = buildCalendarSettings(draft, handlers({ connect }));
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector('[data-testid="calendar-account-name"]') as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector(
            '[data-testid="calendar-account-server"]'
        ) as HTMLInputElement;
        server.value = "https://cal.example/dav";
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector(
            '[data-testid="calendar-account-username"]'
        ) as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        password.value = "secret";
        password.dispatchEvent(new Event("input"));
        (container.querySelector('[data-testid="calendar-test-connection"]') as HTMLButtonElement).click();
        await vi.waitFor(() => expect(connect).toHaveBeenCalled());
        await vi.waitFor(() =>
            expect(container.querySelector('[data-testid="calendar-choice"]')).toBeTruthy()
        );
        expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).toContain(
            "连接成功"
        );
        const choice = container.querySelector(
            '[data-testid="calendar-choice"]'
        ) as HTMLInputElement;
        choice.checked = true;
        choice.dispatchEvent(new Event("change"));
        expect(draft.calendar.accounts[0].calendars[0].selected).toBe(true);
    });

    it("mutates the sync options", () => {
        const draft = settings();
        const container = buildCalendarSettings(draft, handlers());
        const auto = container.querySelector(
            '[data-testid="calendar-auto-sync"]'
        ) as HTMLInputElement;
        auto.checked = false;
        auto.dispatchEvent(new Event("change"));
        expect(draft.calendar.autoSyncOnOpen).toBe(false);
        const allDay = container.querySelector(
            '[data-testid="calendar-include-allday"]'
        ) as HTMLInputElement;
        allDay.checked = true;
        allDay.dispatchEvent(new Event("change"));
        expect(draft.calendar.includeAllDay).toBe(true);
        const backfill = container.querySelector(
            '[data-testid="calendar-backfill"]'
        ) as HTMLSelectElement;
        backfill.value = "14";
        backfill.dispatchEvent(new Event("change"));
        expect(draft.calendar.backfillDays).toBe(14);
    });
});

describe("connection failures", () => {
    it("clears stale calendars when the server url changes", () => {
        const draft = settings();
        draft.calendar.accounts.push({
            id: "a1",
            name: "Work",
            serverUrl: "https://cal.example/dav",
            username: "u",
            password: "secret",
            enabled: true,
            calendars: [
                { href: "https://cal.example/dav/c1/", displayName: "C1", selected: true }
            ]
        });
        const container = buildCalendarSettings(draft, handlers());
        const server = container.querySelector(
            '[data-testid="calendar-account-server"]'
        ) as HTMLInputElement;
        server.value = "https://other.example/dav";
        server.dispatchEvent(new Event("input"));
        expect(draft.calendar.accounts[0].calendars).toEqual([]);
    });

    it("shows the http status and re-enables the test button on failure", async () => {
        const draft = settings();
        const connect = vi.fn(async () => ({
            ok: false as const,
            kind: "server",
            status: 405
        }));
        const container = buildCalendarSettings(draft, handlers({ connect }));
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector('[data-testid="calendar-account-name"]') as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector('[data-testid="calendar-account-server"]') as HTMLInputElement;
        server.value = "https://cal.example/dav";
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector('[data-testid="calendar-account-username"]') as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        password.value = "secret";
        password.dispatchEvent(new Event("input"));
        const button = container.querySelector(
            '[data-testid="calendar-test-connection"]'
        ) as HTMLButtonElement;
        button.click();
        await vi.waitFor(() =>
            expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).toContain(
                "405"
            )
        );
        expect(button.disabled).toBe(false);
    });

    it("surfaces a rejected connection test instead of staying in progress", async () => {
        const draft = settings();
        const connect = vi.fn(async () => {
            throw new Error("boom");
        });
        const container = buildCalendarSettings(draft, handlers({ connect }));
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector('[data-testid="calendar-account-name"]') as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector('[data-testid="calendar-account-server"]') as HTMLInputElement;
        server.value = "https://cal.example/dav";
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector('[data-testid="calendar-account-username"]') as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const button = container.querySelector(
            '[data-testid="calendar-test-connection"]'
        ) as HTMLButtonElement;
        button.click();
        await vi.waitFor(() => expect(button.disabled).toBe(false));
        expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).not.toBe(
            ""
        );
    });
});

describe("spec v5 connection UX", () => {
    it("keeps a permanent /dav hint under the server field", () => {
        const container = buildCalendarSettings(settings(), handlers());
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        expect(
            container.querySelector('[data-testid="calendar-server-hint"]')?.textContent
        ).toContain("https://calendar.dingtalk.com/dav");
    });

    it("shows the category and status for unauthorized failures", async () => {
        const draft = settings();
        const connect = vi.fn(async () => ({
            ok: false as const,
            kind: "unauthorized",
            status: 401
        }));
        const container = buildCalendarSettings(draft, handlers({ connect }));
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector('[data-testid="calendar-account-name"]') as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector('[data-testid="calendar-account-server"]') as HTMLInputElement;
        server.value = "https://cal.example/dav";
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector('[data-testid="calendar-account-username"]') as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        password.value = "secret";
        password.dispatchEvent(new Event("input"));
        (container.querySelector('[data-testid="calendar-test-connection"]') as HTMLButtonElement).click();
        await vi.waitFor(() =>
            expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).toContain(
                "401"
            )
        );
        expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).toContain(
            "凭据无效"
        );
    });

    it("requires a password for a new account before testing", async () => {
        const draft = settings();
        const connect = vi.fn(async () => ({ ok: true as const, calendars: [] }));
        const container = buildCalendarSettings(draft, handlers({ connect }));
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector('[data-testid="calendar-account-name"]') as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector('[data-testid="calendar-account-server"]') as HTMLInputElement;
        server.value = "https://cal.example/dav";
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector('[data-testid="calendar-account-username"]') as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        expect(password.placeholder).toBe("请输入密码");
        (container.querySelector('[data-testid="calendar-test-connection"]') as HTMLButtonElement).click();
        await vi.waitFor(() =>
            expect(container.querySelector('[data-testid="calendar-status"]')?.textContent).toContain(
                "请输入密码"
            )
        );
        expect(connect).not.toHaveBeenCalled();
    });
});


describe("DingTalk failure hint", () => {
    function statusText(container: HTMLElement): string {
        return container.querySelector('[data-testid="calendar-status"]')?.textContent ?? "";
    }

    async function runTest(container: HTMLElement, serverUrl: string): Promise<void> {
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const name = container.querySelector(
            '[data-testid="calendar-account-name"]'
        ) as HTMLInputElement;
        name.value = "Work";
        name.dispatchEvent(new Event("input"));
        const server = container.querySelector(
            '[data-testid="calendar-account-server"]'
        ) as HTMLInputElement;
        server.value = serverUrl;
        server.dispatchEvent(new Event("input"));
        const user = container.querySelector(
            '[data-testid="calendar-account-username"]'
        ) as HTMLInputElement;
        user.value = "u";
        user.dispatchEvent(new Event("input"));
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        password.value = "secret";
        password.dispatchEvent(new Event("input"));
        (container.querySelector(
            '[data-testid="calendar-test-connection"]'
        ) as HTMLButtonElement).click();
    }

    it("points a bare DingTalk domain 4xx to the user-level template", async () => {
        const connect = vi.fn(async () => ({
            ok: false as const,
            kind: "server",
            status: 400
        }));
        const container = buildCalendarSettings(settings(), handlers({ connect }));
        await runTest(container, "https://calendar.dingtalk.com");
        await vi.waitFor(() => expect(statusText(container)).toContain("HTTP 400"));
        expect(statusText(container)).toContain("/primary/");
    });

    it("does not repeat the template when the address already has /primary/", async () => {
        const connect = vi.fn(async () => ({
            ok: false as const,
            kind: "server",
            status: 400
        }));
        const container = buildCalendarSettings(settings(), handlers({ connect }));
        await runTest(container, "https://calendar.dingtalk.com/dav/u/primary/");
        await vi.waitFor(() => expect(statusText(container)).toContain("HTTP 400"));
        expect(statusText(container)).not.toContain("用户级地址");
    });

    it("keeps the generic hint for other hosts", async () => {
        const connect = vi.fn(async () => ({
            ok: false as const,
            kind: "server",
            status: 400
        }));
        const container = buildCalendarSettings(settings(), handlers({ connect }));
        await runTest(container, "https://cal.example/dav");
        await vi.waitFor(() => expect(statusText(container)).toContain("HTTP 400"));
        expect(statusText(container)).not.toContain("/primary/");
    });
});

describe("real zh_CN messages", () => {
    it("uses the dedicated required key for the new-account password placeholder", () => {
        const zh = JSON.parse(
            readFileSync(resolve(process.cwd(), "i18n", "zh_CN.json"), "utf8")
        ) as Record<string, string>;
        setMessages(zh, "zh-CN");
        const draft = settings();
        const container = buildCalendarSettings(draft, handlers());
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const password = container.querySelector(
            '[data-testid="calendar-account-password"]'
        ) as HTMLInputElement;
        expect(password.placeholder).toBe("请输入密码");
    });

    it("shows DingTalk's user-level address template in the server placeholder", () => {
        const zh = JSON.parse(
            readFileSync(resolve(process.cwd(), "i18n", "zh_CN.json"), "utf8")
        ) as Record<string, string>;
        setMessages(zh, "zh-CN");
        const container = buildCalendarSettings(settings(), handlers());
        (container.querySelector('[data-testid="calendar-add-account"]') as HTMLButtonElement).click();
        const server = container.querySelector(
            '[data-testid="calendar-account-server"]'
        ) as HTMLInputElement;
        expect(server.placeholder).toContain("/dav/<CalDAV用户名>/primary/");
    });
});
