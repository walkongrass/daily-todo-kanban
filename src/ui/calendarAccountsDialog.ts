import { t, tf } from "@/i18n";
import { newAccountId, validateServerUrl, type CalendarConfig } from "@/model/calendar/config";
import { normalizeServerUrl } from "@/model/calendar/caldav";
import type { CalendarAccount, CalendarChoice } from "@/model/calendar/types";
import type { CalendarSyncStatus } from "@/stores/calendarStore";
import {
    accountHost,
    accountMatchesSaved,
    calendarConfigChanged,
    dingTalkUserLevelUrl,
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
    onSyncNow(accountId: string): Promise<void>;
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
    test: "idle" | "testing" | "ok" | "error";
    testError: { kind: string; status?: number } | null;
    testedSnapshot: string | null;
    choices: CalendarChoice[];
    menuFor: string | null;
    removeConfirmId: string | null;
    helpOpen: boolean;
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
        test: "idle",
        testError: null,
        testedSnapshot: null,
        choices: [],
        menuFor: null,
        removeConfirmId: null,
        helpOpen: false
    };
    let testSeq = 0;
    // Any navigation away from the form invalidates results still in flight.
    const cancelPendingTest = (): void => {
        testSeq += 1;
    };
    // Element references are only valid for the render pass that created them;
    // the panel is often detached from the document in tests, so isConnected
    // cannot be used as a probe.
    let renderToken = 0;
    let autoUrlToken = 0;
    let primaryToken = 0;
    let primaryButton: HTMLButtonElement | null = null;
    let autoUrlEl: HTMLElement | null = null;

    const selectedAccount = (): CalendarAccount | undefined =>
        state.editingId === null
            ? undefined
            : draft.accounts.find((account) => account.id === state.editingId);

    /* ---------------- wizard helpers ---------------- */

    const currentSnapshot = (): string => {
        const service = state.service ?? "generic";
        const url =
            service === "dingtalk"
                ? dingTalkUserLevelUrl(state.form.username)
                : state.form.serverUrl;
        const passwordToken = state.form.password !== "" ? state.form.password : "\u0000stored";
        return `${service}\n${normalizeServerUrl(url)}\n${state.form.username.trim()}\n${passwordToken}`;
    };

    const savedSnapshot = (account: CalendarAccount): string => {
        const service = inferCalendarService(account.serverUrl);
        return `${service}\n${normalizeServerUrl(account.serverUrl)}\n${account.username.trim()}\n\u0000stored`;
    };

    const canAdvance = (): boolean => {
        if (state.testedSnapshot === null || state.testedSnapshot !== currentSnapshot()) {
            return false;
        }
        return state.choices.length > 0;
    };

    const refreshPrimary = (): void => {
        if (primaryButton === null || primaryToken !== renderToken) {
            return;
        }
        primaryButton.textContent =
            state.test === "testing"
                ? t("settingsCalendarTesting")
                : canAdvance()
                  ? t("settingsCalendarNext")
                  : t("settingsCalendarTest");
        primaryButton.disabled = state.test === "testing";
    };

    const updateAutoUrl = (): void => {
        if (autoUrlEl === null || autoUrlToken !== renderToken) {
            return;
        }
        autoUrlEl.textContent =
            state.form.username.trim() !== ""
                ? dingTalkUserLevelUrl(state.form.username)
                : t("settingsCalendarDingTalkUrlTemplate");
    };

    const errorText = (error: { kind: string; status?: number }): string => {
        if (error.kind === "unauthorized") {
            return error.status !== undefined
                ? tf("settingsCalendarUnauthorizedDetail", { status: error.status })
                : t("settingsCalendarUnauthorized");
        }
        if (error.kind === "network") {
            return t("settingsCalendarConnectFailedNetwork");
        }
        if (
            state.service === "dingtalk" &&
            error.kind === "server" &&
            error.status !== undefined &&
            error.status >= 400 &&
            error.status < 500
        ) {
            return tf("settingsCalendarDingTalkPathHint", { status: error.status });
        }
        return error.status !== undefined
            ? tf("settingsCalendarConnectFailedStatus", { status: error.status })
            : t("settingsCalendarConnectFailed");
    };

    const testText = (): string => {
        if (state.test === "testing") {
            return t("settingsCalendarTesting");
        }
        if (state.test === "ok") {
            return tf("settingsCalendarConnectedCalendars", { count: state.choices.length });
        }
        if (state.test === "error" && state.testError !== null) {
            return errorText(state.testError);
        }
        return "";
    };

    const syncFormFromDom = (): void => {
        const name = element.querySelector<HTMLInputElement>('[data-testid="calendar-form-name"]');
        if (name !== null) {
            state.form.name = name.value;
        }
        const server = element.querySelector<HTMLInputElement>(
            '[data-testid="calendar-form-server"]'
        );
        if (server !== null) {
            state.form.serverUrl = server.value;
        }
        const user = element.querySelector<HTMLInputElement>('[data-testid="calendar-form-user"]');
        if (user !== null) {
            state.form.username = user.value;
        }
        const pass = element.querySelector<HTMLInputElement>(
            '[data-testid="calendar-form-password"]'
        );
        if (pass !== null) {
            state.form.password = pass.value;
        }
    };

    const focusField = (testId: string): void => {
        element.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)?.focus();
    };

    const runTest = async (): Promise<void> => {
        syncFormFromDom();
        const service = state.service;
        if (service === null) {
            return;
        }
        const editing = state.editingId !== null ? selectedAccount() : undefined;
        const passwordRequired = editing === undefined || editing.password === "";
        const missing =
            service === "generic" && state.form.serverUrl.trim() === ""
                ? { testId: "calendar-form-server", key: "settingsCalendarFocusServer" }
                : state.form.username.trim() === ""
                  ? { testId: "calendar-form-user", key: "settingsCalendarFocusUsername" }
                  : state.form.password === "" && passwordRequired
                    ? { testId: "calendar-form-password", key: "settingsCalendarFocusPassword" }
                    : null;
        if (missing !== null) {
            handlers.notify(t(missing.key));
            focusField(missing.testId);
            return;
        }
        if (service === "generic") {
            const urlError = validateServerUrl(state.form.serverUrl);
            if (urlError !== null) {
                handlers.notify(t(urlError));
                focusField("calendar-form-server");
                return;
            }
        }
        const password =
            state.form.password !== "" ? state.form.password : (editing?.password ?? "");
        const serverUrl =
            service === "dingtalk"
                ? dingTalkUserLevelUrl(state.form.username)
                : state.form.serverUrl.trim();
        const requestSnapshot = currentSnapshot();
        const seq = ++testSeq;
        state.test = "testing";
        state.testError = null;
        render();
        try {
            const result = await handlers.connect({
                serverUrl,
                username: state.form.username.trim(),
                password
            });
            if (seq !== testSeq || state.step !== 2) {
                return;
            }
            if (!result.ok) {
                state.test = "error";
                state.testError = { kind: result.kind, status: result.status };
                render();
                return;
            }
            if (requestSnapshot !== currentSnapshot()) {
                // The form changed while the request ran, so the result
                // describes values that are no longer on screen. Drop it and
                // require a fresh test instead of certifying untested input.
                state.test = "idle";
                state.testError = null;
                render();
                return;
            }
            const previous = new Map<string, boolean>();
            for (const calendar of editing?.calendars ?? state.choices) {
                previous.set(calendar.href, calendar.selected);
            }
            state.choices = result.calendars.map((calendar) => ({
                ...calendar,
                selected: previous.get(calendar.href) ?? calendar.selected
            }));
            state.test = "ok";
            state.testedSnapshot = requestSnapshot;
            state.step = 3;
            render();
        } catch {
            if (seq !== testSeq || state.step !== 2) {
                return;
            }
            state.test = "error";
            state.testError = { kind: "network" };
            render();
        }
    };

    const resetWizard = (): void => {
        cancelPendingTest();
        state.step = 0;
        state.service = null;
        state.editingId = null;
        state.form = { name: "", serverUrl: "", username: "", password: "" };
        state.test = "idle";
        state.testError = null;
        state.testedSnapshot = null;
        state.choices = [];
        state.helpOpen = false;
    };

    const pickProvider = (service: CalendarService): void => {
        cancelPendingTest();
        if (state.service !== service) {
            // Never carry credentials across a service switch.
            state.form = { name: state.form.name, serverUrl: "", username: "", password: "" };
        }
        state.service = service;
        state.step = 2;
        state.test = "idle";
        state.testError = null;
        state.testedSnapshot = null;
        state.choices = [];
        render();
    };

    const backFromForm = (): void => {
        cancelPendingTest();
        if (state.editingId !== null) {
            resetWizard();
            render();
            return;
        }
        state.step = 1;
        state.test = "idle";
        state.testError = null;
        state.testedSnapshot = null;
        state.choices = [];
        render();
    };

    const finishWizard = (): void => {
        const selected = state.choices.filter((calendar) => calendar.selected);
        if (selected.length === 0) {
            handlers.notify(t("settingsCalendarSelectAtLeastOne"));
            return;
        }
        const service = state.service ?? "generic";
        const name =
            state.form.name.trim() ||
            (service === "dingtalk"
                ? t("settingsCalendarDefaultDingTalkName")
                : accountHost(state.form.serverUrl));
        const serverUrl =
            service === "dingtalk"
                ? dingTalkUserLevelUrl(state.form.username)
                : state.form.serverUrl.trim();
        const editing = state.editingId !== null ? selectedAccount() : undefined;
        if (editing !== undefined) {
            editing.name = name;
            editing.username = state.form.username.trim();
            editing.serverUrl = serverUrl;
            if (state.form.password !== "") {
                editing.password = state.form.password;
            }
            editing.calendars = state.choices.map((calendar) => ({ ...calendar }));
            handlers.notify(t("settingsCalendarAccountUpdated"));
        } else {
            draft.accounts.push({
                id: newAccountId(),
                name,
                serverUrl,
                username: state.form.username.trim(),
                password: state.form.password,
                enabled: true,
                calendars: state.choices.map((calendar) => ({ ...calendar }))
            });
            handlers.notify(t("settingsCalendarAccountAdded"));
        }
        resetWizard();
        render();
    };

    /* ---------------- wizard views ---------------- */

    const renderSteps = (active: 1 | 2 | 3): HTMLElement => {
        const wrap = el("div", "calendar-steps", "calendar-steps");
        const labels = [
            t("settingsCalendarStepService"),
            t("settingsCalendarStepForm"),
            t("settingsCalendarStepCalendars")
        ];
        labels.forEach((label, index) => {
            const number = index + 1;
            const step = el(
                "span",
                `calendar-step${number === active ? " is-active" : number < active ? " is-done" : ""}`
            );
            step.textContent = `${number < active ? "✓" : String(number)} ${label}`;
            wrap.append(step);
            if (index < labels.length - 1) {
                wrap.append(el("span", "calendar-step-line"));
            }
        });
        return wrap;
    };

    const renderStepProvider = (): HTMLElement => {
        const wizard = el("div", "calendar-wizard", "calendar-wizard");
        wizard.append(renderSteps(1));
        const heading = el("h4");
        heading.textContent = t("settingsCalendarChooseService");
        const lead = el("p", "calendar-wizard-lead");
        lead.textContent = t("settingsCalendarChooseServiceLead");
        wizard.append(heading, lead);

        const providers = el("div", "calendar-providers");
        const makeCard = (
            service: CalendarService,
            testId: string,
            nameKey: string,
            descKey: string
        ): HTMLButtonElement => {
            const card = el("button", "calendar-provider-card", testId);
            card.type = "button";
            const badge = el("span", "calendar-account-badge");
            badge.textContent = badgeText(service);
            const text = el("span", "calendar-provider-text");
            const title = el("b");
            title.textContent = t(nameKey);
            const desc = el("small");
            desc.textContent = t(descKey);
            text.append(title, desc);
            card.append(badge, text);
            card.addEventListener("click", () => pickProvider(service));
            return card;
        };
        providers.append(
            makeCard(
                "dingtalk",
                "calendar-provider-dingtalk",
                "settingsCalendarServiceDingTalk",
                "settingsCalendarServiceDingTalkDesc"
            ),
            makeCard(
                "generic",
                "calendar-provider-generic",
                "settingsCalendarServiceGeneric",
                "settingsCalendarServiceGenericDesc"
            )
        );
        wizard.append(providers);
        return wizard;
    };

    const buildField = (
        labelText: string,
        testId: string,
        type: string,
        value: string,
        placeholder: string
    ): { wrapper: HTMLElement; input: HTMLInputElement } => {
        const wrapper = el("div", "calendar-field");
        const label = el("label", "calendar-field-label");
        label.textContent = labelText;
        const input = el("input", "b3-text-field", testId);
        input.type = type;
        input.value = value;
        input.placeholder = placeholder;
        input.autocomplete = type === "password" ? "new-password" : "off";
        wrapper.append(label, input);
        return { wrapper, input };
    };

    const renderStepForm = (): HTMLElement => {
        const service = state.service ?? "generic";
        const editing = state.editingId !== null;
        const wizard = el("div", "calendar-wizard", "calendar-wizard");
        wizard.append(renderSteps(2));
        const heading = el("h4");
        heading.textContent = editing
            ? t("settingsCalendarEditTitle")
            : t("settingsCalendarStepForm");
        const lead = el("p", "calendar-wizard-lead");
        lead.textContent =
            service === "dingtalk"
                ? t("settingsCalendarFormLeadDingTalk")
                : t("settingsCalendarFormLeadGeneric");
        wizard.append(heading, lead);

        const nameField = buildField(
            t("settingsCalendarAccountName"),
            "calendar-form-name",
            "text",
            state.form.name,
            t("settingsCalendarAccountNamePlaceholder")
        );
        nameField.input.addEventListener("input", () => {
            state.form.name = nameField.input.value;
        });
        wizard.append(nameField.wrapper);

        const passwordField = buildField(
            t("settingsCalendarPassword"),
            "calendar-form-password",
            "password",
            state.form.password,
            editing ? t("settingsCalendarPasswordKeep") : t("settingsCalendarPasswordRequired")
        );
        passwordField.input.addEventListener("input", () => {
            state.form.password = passwordField.input.value;
            refreshPrimary();
        });

        if (service === "dingtalk") {
            const userField = buildField(
                t("settingsCalendarDingTalkUsername"),
                "calendar-form-user",
                "text",
                state.form.username,
                t("settingsCalendarDingTalkUsernamePlaceholder")
            );
            const userHint = el("div", "calendar-hint");
            userHint.textContent = t("settingsCalendarDingTalkUsernameHint");
            userField.wrapper.append(userHint);
            userField.input.addEventListener("input", () => {
                state.form.username = userField.input.value;
                updateAutoUrl();
                refreshPrimary();
            });
            wizard.append(userField.wrapper, passwordField.wrapper);

            const auto = el("div", "calendar-auto-url");
            const autoLabel = el("span", "calendar-field-label");
            autoLabel.textContent = t("settingsCalendarServerAuto");
            const autoValue = el("div", "calendar-auto-url-value");
            autoUrlEl = el("code", "", "calendar-auto-url");
            autoUrlToken = renderToken;
            autoUrlEl.textContent =
                state.form.username.trim() !== ""
                    ? dingTalkUserLevelUrl(state.form.username)
                    : t("settingsCalendarDingTalkUrlTemplate");
            const autoHint = el("p", "calendar-hint");
            autoHint.textContent = t("settingsCalendarDingTalkAutoUrlHint");
            autoValue.append(autoUrlEl, autoHint);
            auto.append(autoLabel, autoValue);
            wizard.append(auto);

            const helpToggle = button(
                `${state.helpOpen ? "▾" : "▸"} ${t("settingsCalendarDingTalkHelp")}`,
                "b3-button b3-button--text calendar-help-toggle",
                "calendar-help-toggle"
            );
            helpToggle.addEventListener("click", () => {
                state.helpOpen = !state.helpOpen;
                render();
            });
            wizard.append(helpToggle);
            if (state.helpOpen) {
                const help = el("div", "calendar-help-box", "calendar-help");
                const list = el("ol");
                for (const key of [
                    "settingsCalendarDingTalkHelpStep1",
                    "settingsCalendarDingTalkHelpStep2",
                    "settingsCalendarDingTalkHelpStep3"
                ]) {
                    const item = el("li");
                    item.textContent = t(key);
                    list.append(item);
                }
                const note = el("p", "calendar-hint");
                note.textContent = t("settingsCalendarDingTalkHelpNote");
                help.append(list, note);
                wizard.append(help);
            }
        } else {
            const serverField = buildField(
                t("settingsCalendarServer"),
                "calendar-form-server",
                "text",
                state.form.serverUrl,
                t("settingsCalendarGenericServerPlaceholder")
            );
            const serverHint = el("div", "calendar-hint");
            serverHint.textContent = t("settingsCalendarGenericServerHint");
            serverField.wrapper.append(serverHint);
            serverField.input.addEventListener("input", () => {
                state.form.serverUrl = serverField.input.value;
                refreshPrimary();
            });
            wizard.append(serverField.wrapper);

            const userField = buildField(
                t("settingsCalendarUsername"),
                "calendar-form-user",
                "text",
                state.form.username,
                ""
            );
            userField.input.addEventListener("input", () => {
                state.form.username = userField.input.value;
                refreshPrimary();
            });
            wizard.append(userField.wrapper, passwordField.wrapper);
        }

        const statusLine = el(
            "div",
            `calendar-status-line calendar-status-line--${state.test}`,
            "calendar-status-line"
        );
        statusLine.textContent = testText();
        wizard.append(statusLine);

        const actions = el("div", "calendar-wizard-actions");
        const back = button(t("settingsCalendarBack"), "b3-button b3-button--text", "calendar-back");
        back.addEventListener("click", backFromForm);
        primaryButton = button("", "b3-button b3-button--primary", "calendar-test");
        primaryToken = renderToken;
        primaryButton.addEventListener("click", () => {
            if (state.test === "testing") {
                return;
            }
            if (canAdvance()) {
                state.step = 3;
                render();
                return;
            }
            void runTest();
        });
        actions.append(back, primaryButton);
        wizard.append(actions);
        refreshPrimary();
        return wizard;
    };

    const renderStepCalendars = (): HTMLElement => {
        const wizard = el("div", "calendar-wizard", "calendar-wizard");
        wizard.append(renderSteps(3));
        const lead = el("p", "calendar-wizard-lead");
        lead.textContent = t("settingsCalendarSelectCalendarsLead");
        const list = el("div", "calendar-choices");
        for (const calendar of state.choices) {
            const label = el("label", "calendar-calendar-choice");
            const box = el("input", "", "calendar-choice");
            box.type = "checkbox";
            box.checked = calendar.selected;
            box.addEventListener("change", () => {
                calendar.selected = box.checked;
            });
            const name = el("span");
            name.textContent = calendar.displayName;
            const small = el("small");
            small.textContent = t("settingsCalendarEventsOnly");
            label.append(box, name, small);
            list.append(label);
        }
        const actions = el("div", "calendar-wizard-actions");
        const back = button(t("settingsCalendarBack"), "b3-button b3-button--text", "calendar-back");
        back.addEventListener("click", () => {
            state.step = 2;
            render();
        });
        const finish = button(
            t("settingsCalendarDone"),
            "b3-button b3-button--primary",
            "calendar-finish"
        );
        finish.addEventListener("click", finishWizard);
        actions.append(back, finish);
        wizard.append(lead, list, actions);
        return wizard;
    };

    /* ---------------- list view ---------------- */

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
        cancelPendingTest();
        state.step = 1;
        state.service = null;
        state.editingId = null;
        state.form = { name: "", serverUrl: "", username: "", password: "" };
        state.test = "idle";
        state.testError = null;
        state.testedSnapshot = null;
        state.choices = [];
        state.menuFor = null;
        state.removeConfirmId = null;
        state.helpOpen = false;
        render();
    };

    const startEdit = (account: CalendarAccount): void => {
        cancelPendingTest();
        state.step = 2;
        state.service = inferCalendarService(account.serverUrl);
        state.editingId = account.id;
        state.form = {
            name: account.name,
            serverUrl: account.serverUrl,
            username: account.username,
            password: ""
        };
        state.test = "idle";
        state.testError = null;
        state.testedSnapshot = account.calendars.some((calendar) => calendar.selected)
            ? savedSnapshot(account)
            : null;
        state.choices = account.calendars.map((calendar) => ({ ...calendar }));
        state.menuFor = null;
        state.removeConfirmId = null;
        state.helpOpen = false;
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
        const name = el("span", "calendar-account-name", "calendar-account-name");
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
        } else if (
            handlers.getSyncStatus().syncing ||
            !account.enabled ||
            !account.calendars.some((calendar) => calendar.selected)
        ) {
            sync.disabled = true;
        }
        sync.addEventListener("click", () => {
            const pending = handlers.onSyncNow(account.id);
            // runCalendarSync flips the syncing flag synchronously, so the
            // card can show 同步中… right away; re-render again on settle.
            if (state.step === 0) {
                render();
            }
            void pending.finally(() => {
                if (state.step === 0) {
                    render();
                }
            });
        });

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

    /* ---------------- render ---------------- */

    const render = (): void => {
        element.textContent = "";
        renderToken += 1;
        autoUrlEl = null;
        primaryButton = null;
        if (state.step === 0) {
            handlers.onTitle(t("settingsCalendarAccountsTitle"));
            element.append(renderList());
            return;
        }
        const editing = state.editingId !== null;
        if (state.step === 1) {
            handlers.onTitle(t("settingsCalendarAddTitle"));
            element.append(renderStepProvider());
            return;
        }
        if (state.step === 2) {
            handlers.onTitle(
                editing ? t("settingsCalendarEditTitle") : t("settingsCalendarAddTitle")
            );
            element.append(renderStepForm());
            return;
        }
        handlers.onTitle(t("settingsCalendarSelectCalendarsTitle"));
        element.append(renderStepCalendars());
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
