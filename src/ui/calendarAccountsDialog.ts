import { t, tf } from "@/i18n";
import type { CalendarConfig } from "@/model/calendar/config";
import type { CalendarAccount, CalendarChoice } from "@/model/calendar/types";
import type { CalendarSyncStatus } from "@/stores/calendarStore";
import {
    accountHost,
    accountMatchesSaved,
    calendarConfigChanged,
    inferCalendarService,
    type CalendarService
} from "@/ui/calendarPresets";

export interface CalendarConnectInput {
    serverUrl: string;
    username: string;
    password: string;
}

export type CalendarConnectResult =
    | { ok: true; calendars: CalendarChoice[] }
    | { ok: false; kind: string; status?: number };

export interface CalendarAccountsHandlers {
    connect(input: CalendarConnectInput): Promise<CalendarConnectResult>;
    onSyncNow(accountId: string): void;
    /** On-disk calendar config; the draft is compared against it. */
    getSavedCalendar(): CalendarConfig;
    getSyncStatus(): CalendarSyncStatus;
    /** Toast; the real wiring forwards to SiYuan's showMessage. */
    notify(message: string): void;
    /** Sets the native dialog header text. */
    onTitle(title: string): void;
    /** Close request from the panel (完成). */
    onClose(): void;
}

export interface CalendarAccountsPanel {
    element: HTMLElement;
}

interface WizardForm {
    name: string;
    serverUrl: string;
    username: string;
    password: string;
}

interface PanelState {
    step: 0 | 1 | 2 | 3;
    service: CalendarService | null;
    editingId: string | null;
    form: WizardForm;
    menuFor: string | null;
    removeConfirmId: string | null;
}

function el<K extends keyof HTMLElementTagNameMap>(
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
    const node = el("button", className, testId);
    node.type = "button";
    node.textContent = label;
    return node;
}

function badgeText(service: CalendarService): string {
    return service === "dingtalk" ? "钉" : "CAL";
}

/**
 * The account-manager panel: a list of compact account cards plus the
 * add/edit wizard. All edits go to the settings draft; the settings dialog's
 * Save button persists them. The panel itself never touches the kernel UI —
 * toasts, titles and the dialog shell come in through handlers.
 */
export function buildCalendarAccountsPanel(
    draft: CalendarConfig,
    handlers: CalendarAccountsHandlers
): CalendarAccountsPanel {
    const element = el("div", "calendar-accounts-panel", "calendar-accounts-panel");
    const state: PanelState = {
        step: 0,
        service: null,
        editingId: null,
        form: { name: "", serverUrl: "", username: "", password: "" },
        menuFor: null,
        removeConfirmId: null
    };

    const statusOf = (account: CalendarAccount): { text: string; modifier: string } => {
        if (!account.enabled) {
            return { text: t("settingsCalendarAccountDisabled"), modifier: "disabled" };
        }
        const sync = handlers.getSyncStatus();
        if (sync.syncing) {
            return { text: t("settingsCalendarAccountSyncing"), modifier: "syncing" };
        }
        const result = sync.accountStatuses[account.id];
        if (result === "unauthorized" || result === "network" || result === "server") {
            const reason =
                result === "unauthorized"
                    ? t("settingsCalendarFailureUnauthorized")
                    : result === "network"
                      ? t("settingsCalendarFailureNetwork")
                      : t("settingsCalendarFailureServer");
            return { text: tf("settingsCalendarAccountFailed", { reason }), modifier: "error" };
        }
        if (sync.lastSyncAt !== "") {
            return {
                text: tf("settingsCalendarAccountLastSync", { time: sync.lastSyncAt.slice(11) }),
                modifier: "ok"
            };
        }
        return { text: "", modifier: "" };
    };

    const metaText = (account: CalendarAccount): string => {
        const parts = [account.username, accountHost(account.serverUrl)].filter(
            (part) => part !== ""
        );
        const selected = account.calendars.filter((calendar) => calendar.selected).length;
        parts.push(
            selected > 0
                ? tf("settingsCalendarCalendarsSelected", { count: selected })
                : t("settingsCalendarCalendarsNone")
        );
        return parts.join(" · ");
    };

    const startAdd = (): void => {
        state.step = 1;
        state.service = null;
        state.editingId = null;
        state.form = { name: "", serverUrl: "", username: "", password: "" };
        state.menuFor = null;
        state.removeConfirmId = null;
        render();
    };

    const startEdit = (account: CalendarAccount): void => {
        state.step = 2;
        state.service = inferCalendarService(account.serverUrl);
        state.editingId = account.id;
        state.form = {
            name: account.name,
            serverUrl: account.serverUrl,
            username: account.username,
            password: ""
        };
        state.menuFor = null;
        state.removeConfirmId = null;
        render();
    };

    const renderEmpty = (): HTMLElement => {
        const empty = el("div", "calendar-accounts-empty", "calendar-accounts-empty");
        const icon = el("div", "calendar-accounts-empty-icon");
        icon.textContent = "📅";
        const title = el("h4");
        title.textContent = t("settingsCalendarEmptyTitle");
        const desc = el("p");
        desc.textContent = t("settingsCalendarEmptyDesc");
        const add = button(
            t("settingsCalendarAddAccountButton"),
            "b3-button b3-button--primary",
            "calendar-add-account"
        );
        add.addEventListener("click", startAdd);
        empty.append(icon, title, desc, add);
        return empty;
    };

    const renderCard = (account: CalendarAccount): HTMLElement => {
        const card = el("div", "calendar-account-card", "calendar-account-card");
        card.dataset.accountId = account.id;
        const service = inferCalendarService(account.serverUrl);

        const badge = el("span", "calendar-account-badge", "calendar-account-badge");
        badge.textContent = badgeText(service);

        const main = el("div", "calendar-account-main");
        const title = el("div", "calendar-account-title");
        const name = el("span", "calendar-account-name");
        name.textContent = account.name;
        const status = statusOf(account);
        const statusEl = el(
            "span",
            `calendar-account-status calendar-account-status--${status.modifier}`,
            "calendar-account-status"
        );
        statusEl.textContent = status.text;
        title.append(name, statusEl);

        const meta = el("div", "calendar-account-meta", "calendar-account-meta");
        meta.textContent = metaText(account);
        main.append(title, meta);

        const actions = el("div", "calendar-account-actions");
        const enable = el("input", "b3-switch", "calendar-account-enabled");
        enable.type = "checkbox";
        enable.checked = account.enabled;
        enable.addEventListener("change", () => {
            account.enabled = enable.checked;
            render();
        });

        const sync = button(
            t("settingsCalendarSync"),
            "b3-button b3-button--outline b3-button--small",
            "calendar-sync"
        );
        if (!accountMatchesSaved(account, handlers.getSavedCalendar())) {
            sync.disabled = true;
            sync.title = t("settingsCalendarSyncSaveFirst");
        }
        sync.addEventListener("click", () => handlers.onSyncNow(account.id));

        const edit = button(
            t("settingsCalendarEdit"),
            "b3-button b3-button--outline b3-button--small",
            "calendar-edit"
        );
        edit.addEventListener("click", () => startEdit(account));

        const menuWrap = el("div", "calendar-account-menu-wrap");
        const menuButton = button(
            "⋯",
            "b3-button b3-button--text b3-button--small",
            "calendar-menu"
        );
        menuButton.addEventListener("click", () => {
            state.menuFor = state.menuFor === account.id ? null : account.id;
            state.removeConfirmId = null;
            render();
        });
        menuWrap.append(menuButton);
        if (state.menuFor === account.id) {
            const menu = el("div", "calendar-account-menu");
            const remove = button(
                t("settingsCalendarRemove"),
                "b3-button b3-button--text b3-button--small",
                "calendar-menu-remove"
            );
            remove.addEventListener("click", () => {
                state.menuFor = null;
                state.removeConfirmId = account.id;
                render();
            });
            menu.append(remove);
            menuWrap.append(menu);
        }
        actions.append(enable, sync, edit, menuWrap);

        card.append(badge, main, actions);

        if (state.removeConfirmId === account.id) {
            const confirmBox = el("div", "calendar-remove-confirm", "calendar-remove-confirm");
            const text = el("p", "calendar-remove-confirm-text");
            text.textContent = t("settingsCalendarRemoveConfirmMessage");
            const cancel = button(
                t("cancel"),
                "b3-button b3-button--text b3-button--small",
                "calendar-remove-confirm-no"
            );
            cancel.addEventListener("click", () => {
                state.removeConfirmId = null;
                render();
            });
            const confirm = button(
                t("settingsCalendarConfirmRemove"),
                "b3-button b3-button--error b3-button--small",
                "calendar-remove-confirm-yes"
            );
            confirm.addEventListener("click", () => {
                draft.accounts = draft.accounts.filter((item) => item.id !== account.id);
                state.removeConfirmId = null;
                handlers.notify(t("settingsCalendarAccountRemoved"));
                render();
            });
            confirmBox.append(text, cancel, confirm);
            card.append(confirmBox);
        }
        return card;
    };

    const renderFooter = (): HTMLElement => {
        const footer = el("div", "calendar-accounts-footer");
        const note = el("p", "calendar-accounts-note");
        note.textContent = t("settingsCalendarDialogNote");
        const right = el("div", "calendar-accounts-footer-actions");
        if (calendarConfigChanged(draft, handlers.getSavedCalendar())) {
            const hint = el("p", "calendar-dirty-hint", "calendar-dirty-hint");
            hint.textContent = t("settingsCalendarUnsavedHint");
            right.append(hint);
        }
        const done = button(t("settingsCalendarDone"), "b3-button b3-button--text", "calendar-done");
        done.addEventListener("click", () => handlers.onClose());
        right.append(done);
        footer.append(note, right);
        return footer;
    };

    const renderList = (): HTMLElement => {
        const wrapper = el("div", "calendar-accounts-list");
        if (draft.accounts.length === 0) {
            wrapper.append(renderEmpty());
        } else {
            for (const account of draft.accounts) {
                wrapper.append(renderCard(account));
            }
            const add = button(
                t("settingsCalendarAddAnother"),
                "b3-button b3-button--text",
                "calendar-add-account"
            );
            add.addEventListener("click", startAdd);
            wrapper.append(add);
        }
        wrapper.append(renderFooter());
        return wrapper;
    };

    const renderWizard = (): HTMLElement => {
        const wizard = el("div", "calendar-wizard", "calendar-wizard");
        return wizard;
    };

    const render = (): void => {
        element.textContent = "";
        if (state.step === 0) {
            handlers.onTitle(t("settingsCalendarAccountsTitle"));
            element.append(renderList());
        } else if (state.step === 2 && state.editingId !== null) {
            handlers.onTitle(t("settingsCalendarEditTitle"));
            element.append(renderWizard());
        } else if (state.step === 3) {
            handlers.onTitle(t("settingsCalendarSelectCalendarsTitle"));
            element.append(renderWizard());
        } else {
            handlers.onTitle(t("settingsCalendarAddTitle"));
            element.append(renderWizard());
        }
    };

    // A click anywhere outside an open ⋯ menu closes it.
    element.addEventListener("click", (event) => {
        if (state.menuFor === null) {
            return;
        }
        const target = event.target as HTMLElement | null;
        if (
            target?.closest(".calendar-account-menu") ||
            target?.closest('[data-testid="calendar-menu"]')
        ) {
            return;
        }
        state.menuFor = null;
        render();
    });

    render();
    return { element };
}
