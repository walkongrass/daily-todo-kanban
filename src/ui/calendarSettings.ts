import { t, tf } from "@/i18n";
import { newAccountId, validateServerUrl } from "@/model/calendar/config";
import { needsDingTalkUserPath, normalizeServerUrl } from "@/model/calendar/caldav";
import type { CalendarChoice } from "@/model/calendar/types";
import type { Settings } from "@/model/settings";

export { validateServerUrl } from "@/model/calendar/config";

export interface CalendarSettingsHandlers {
    connect(input: {
        serverUrl: string;
        username: string;
        password: string;
    }): Promise<
        | { ok: true; calendars: CalendarChoice[] }
        | { ok: false; kind: string; status?: number }
    >;
    onSyncNow(accountId: string): void;
}

export function validateAccountInput(input: {
    name: string;
    serverUrl: string;
    username: string;
}): string | null {
    if (input.name.trim() === "") {
        return "settingsCalendarNameRequired";
    }
    const serverError = validateServerUrl(input.serverUrl);
    if (serverError !== null) {
        return serverError;
    }
    if (input.username.trim() === "") {
        return "settingsCalendarUsernameRequired";
    }
    return null;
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

function row(label: string, control: HTMLElement): HTMLDivElement {
    const wrapper = element("div", "calendar-settings-row");
    const caption = element("span", "calendar-settings-label");
    caption.textContent = label;
    wrapper.append(caption, control);
    return wrapper;
}

/**
 * Builds the calendar settings element. All edits mutate `draft` directly;
 * the plugin's settings confirm handler persists it as usual. Passwords are
 * never echoed into the DOM: the field starts empty and only overwrites the
 * stored value when the user types a new one.
 */
export function buildCalendarSettings(
    draft: Settings,
    handlers: CalendarSettingsHandlers
): HTMLElement {
    const container = element("div", "calendar-settings");
    const accountsHost = element("div", "calendar-settings-accounts");
    // Statuses survive the card re-render that follows a successful test.
    const transientStatus = new Map<string, string>();

    const renderAccounts = (): void => {
        accountsHost.textContent = "";
        for (const account of draft.calendar.accounts) {
            const card = element("div", "calendar-settings-account");
            card.dataset.accountId = account.id;

            const name = element("input", "b3-text-field", "calendar-account-name");
            name.type = "text";
            name.placeholder = t("settingsCalendarAccountName", "账号名称");
            name.value = account.name;
            name.addEventListener("input", () => (account.name = name.value));

            const server = element("input", "b3-text-field", "calendar-account-server");
            server.type = "text";
            server.placeholder = t(
                "settingsCalendarServerPlaceholder",
                "https://calendar.dingtalk.com/dav"
            );
            server.value = account.serverUrl;
            server.addEventListener("input", () => {
                const next = server.value;
                // Calendar hrefs are absolute and host-specific; changing the
                // server must not send credentials to the previous host.
                const changed =
                    normalizeServerUrl(next) !== normalizeServerUrl(account.serverUrl);
                account.serverUrl = next;
                if (changed && account.calendars.length > 0) {
                    account.calendars = [];
                    renderAccounts();
                }
            });

            const username = element("input", "b3-text-field", "calendar-account-username");
            username.type = "text";
            username.placeholder = t("settingsCalendarUsername", "账号");
            username.value = account.username;
            username.addEventListener("input", () => (account.username = username.value));

            const password = element("input", "b3-text-field", "calendar-account-password");
            password.type = "password";
            password.value = "";
            password.placeholder =
                account.password === ""
                    ? t("settingsCalendarPasswordRequired", "请输入密码")
                    : t("settingsCalendarPasswordKeep", "留空保持不变");
            password.addEventListener("input", () => {
                if (password.value !== "") {
                    account.password = password.value;
                }
            });

            const enabled = element("input", "b3-switch", "calendar-account-enabled");
            enabled.type = "checkbox";
            enabled.checked = account.enabled;
            enabled.addEventListener("change", () => (account.enabled = enabled.checked));

            const status = element("span", "calendar-settings-status", "calendar-status");
            status.textContent = transientStatus.get(account.id) ?? "";

            const test = element("button", "b3-button b3-button--outline", "calendar-test-connection");
            test.textContent = t("settingsCalendarTest", "测试连接");
            test.addEventListener("click", () => {
                const error = validateAccountInput({
                    name: account.name,
                    serverUrl: account.serverUrl,
                    username: account.username
                });
                if (error !== null) {
                    status.textContent = t(error);
                    return;
                }
                if (account.password === "") {
                    status.textContent = t("settingsCalendarPasswordRequired", "请输入密码");
                    return;
                }
                test.disabled = true;
                transientStatus.set(account.id, t("settingsCalendarTesting", "连接中…"));
                status.textContent = t("settingsCalendarTesting", "连接中…");
                void handlers
                    .connect({
                        serverUrl: normalizeServerUrl(account.serverUrl),
                        username: account.username,
                        password: account.password
                    })
                    .then((result) => {
                        if (!result.ok) {
                            if (result.kind === "unauthorized") {
                                status.textContent =
                                    result.status !== undefined
                                        ? tf("settingsCalendarUnauthorizedStatus", {
                                              status: result.status
                                          })
                                        : t("settingsCalendarUnauthorized", "凭据无效");
                                return;
                            }
                            if (result.kind === "network") {
                                status.textContent = t(
                                    "settingsCalendarConnectFailedNetwork",
                                    "连接失败（网络超时）"
                                );
                                return;
                            }
                            if (
                                result.kind === "server" &&
                                result.status !== undefined &&
                                result.status >= 400 &&
                                result.status < 500 &&
                                needsDingTalkUserPath(account.serverUrl)
                            ) {
                                status.textContent = tf("settingsCalendarDingTalkPathHint", {
                                    status: result.status
                                });
                                return;
                            }
                            status.textContent =
                                result.status !== undefined
                                    ? tf("settingsCalendarConnectFailedStatus", {
                                          status: result.status
                                      })
                                    : t("settingsCalendarConnectFailed", "连接失败");
                            return;
                        }
                        const selected = new Map(
                            account.calendars.map((calendar) => [calendar.href, calendar.selected])
                        );
                        account.calendars = result.calendars.map((calendar) => ({
                            ...calendar,
                            selected: selected.get(calendar.href) ?? calendar.selected
                        }));
                        transientStatus.set(account.id, t("settingsCalendarConnected", "连接成功"));
                        renderAccounts();
                    })
                    .catch(() => {
                        status.textContent = t("settingsCalendarConnectFailed", "连接失败");
                    })
                    .finally(() => {
                        test.disabled = false;
                    });
            });

            const syncNow = element("button", "b3-button b3-button--outline", "calendar-sync-now");
            syncNow.textContent = t("meetingSyncNow", "立即同步");
            syncNow.addEventListener("click", () => handlers.onSyncNow(account.id));

            const remove = element("button", "b3-button b3-button--outline", "calendar-remove-account");
            remove.textContent = t("settingsCalendarRemove", "移除账号");
            remove.addEventListener("click", () => {
                draft.calendar.accounts = draft.calendar.accounts.filter(
                    (item) => item.id !== account.id
                );
                renderAccounts();
            });

            const actions = element("div", "calendar-settings-actions");
            actions.append(enabled, test, syncNow, remove, status);

            const calendars = element("div", "calendar-settings-calendars");
            if (account.calendars.length === 0) {
                const empty = element("span", "calendar-settings-hint");
                empty.textContent = t("settingsCalendarNoCalendars", "测试连接后勾选要同步的日历");
                calendars.append(empty);
            }
            for (const calendar of account.calendars) {
                const label = element("label", "calendar-settings-choice");
                const checkbox = element("input", "", "calendar-choice");
                checkbox.type = "checkbox";
                checkbox.checked = calendar.selected;
                checkbox.addEventListener("change", () => {
                    calendar.selected = checkbox.checked;
                });
                const text = element("span", "");
                text.textContent = calendar.displayName;
                label.append(checkbox, text);
                calendars.append(label);
            }

            const serverField = row(t("settingsCalendarServer", "服务器地址"), server);
            const serverHint = element("span", "calendar-settings-hint", "calendar-server-hint");
            serverHint.textContent = t(
                "settingsCalendarServerHint",
                "钉钉填 https://calendar.dingtalk.com/dav；其他服务填其 CalDAV 访问地址"
            );
            card.append(
                row(t("settingsCalendarAccountName", "账号名称"), name),
                serverField,
                serverHint,
                row(t("settingsCalendarUsername", "账号"), username),
                row(t("settingsCalendarPassword", "密码"), password),
                actions,
                calendars
            );
            accountsHost.append(card);
        }
    };

    const add = element("button", "b3-button b3-button--outline", "calendar-add-account");
    add.textContent = t("settingsCalendarAddAccount", "添加 CalDAV 账号");
    add.addEventListener("click", () => {
        draft.calendar.accounts.push({
            id: newAccountId(),
            name: "",
            serverUrl: "",
            username: "",
            password: "",
            enabled: true,
            calendars: []
        });
        renderAccounts();
    });

    const warning = element("p", "calendar-settings-warning");
    warning.textContent = t(
        "settingsCalendarCredentialWarning",
        "密码仅保存在本机思源工作空间（插件配置），不会写入文档/导出/日志；建议使用可随时撤销的应用专用密码。"
    );

    const autoSync = element("input", "b3-switch", "calendar-auto-sync");
    autoSync.type = "checkbox";
    autoSync.checked = draft.calendar.autoSyncOnOpen;
    autoSync.addEventListener("change", () => (draft.calendar.autoSyncOnOpen = autoSync.checked));

    const interval = element("select", "b3-select", "calendar-interval");
    for (const value of ["30min", "open", "manual"] as const) {
        const option = element("option", "");
        option.value = value;
        option.textContent = t(`settingsCalendarInterval_${value}`);
        interval.append(option);
    }
    interval.value = draft.calendar.syncInterval;
    interval.addEventListener("change", () => {
        draft.calendar.syncInterval = interval.value as typeof draft.calendar.syncInterval;
    });

    const backfill = element("select", "b3-select", "calendar-backfill");
    for (const value of ["7", "14", "30"] as const) {
        const option = element("option", "");
        option.value = value;
        option.textContent = t(`settingsCalendarBackfill_${value}`);
        backfill.append(option);
    }
    backfill.value = String(draft.calendar.backfillDays);
    backfill.addEventListener("change", () => {
        draft.calendar.backfillDays = Number(backfill.value) as 7 | 14 | 30;
    });

    const includeAllDay = element("input", "b3-switch", "calendar-include-allday");
    includeAllDay.type = "checkbox";
    includeAllDay.checked = draft.calendar.includeAllDay;
    includeAllDay.addEventListener("change", () => {
        draft.calendar.includeAllDay = includeAllDay.checked;
    });

    const autoCreate = element("input", "b3-switch", "calendar-auto-create-note");
    autoCreate.type = "checkbox";
    autoCreate.checked = draft.calendar.autoCreateDailyNote;
    autoCreate.addEventListener("change", () => {
        draft.calendar.autoCreateDailyNote = autoCreate.checked;
    });

    renderAccounts();
    container.append(
        accountsHost,
        add,
        warning,
        row(t("settingsCalendarAutoSync", "打开看板时自动同步"), autoSync),
        row(t("settingsCalendarInterval", "同步频率"), interval),
        row(t("settingsCalendarBackfill", "补记范围"), backfill),
        row(t("settingsIncludeAllDay", "包含全天日程"), includeAllDay),
        row(t("settingsAutoCreateDailyNote", "只有会议的日子自动创建日记"), autoCreate)
    );
    return container;
}
