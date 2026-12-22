import { mount, unmount } from "svelte";
import { get } from "svelte/store";
import {
    Dialog,
    Plugin,
    Setting,
    confirm,
    fetchSyncPost,
    getFrontend,
    openMobileFileById,
    openTab,
    showMessage,
    type Custom,
    type IProtyle,
    type IWebSocketData
} from "siyuan";
import "./index.scss";
import {
    configureApi,
    configureAssetUpload,
    getBlockRootId,
    lsNotebooks,
    parseAssetUploadResponse,
    sql
} from "@/api";
import type { Notebook } from "@/api";
import { formatPriorityLabel, setMessages, t, tf } from "@/i18n";
import { PLUGIN_VERSION } from "@/version";
import { isMobileFrontend } from "@/platform";
import { CalDavError, listCalendars } from "@/model/calendar/caldav";
import {
    calendarVisible,
    cloneCalendarConfig,
    newAccountId,
    validateCalendarAccounts
} from "@/model/calendar/config";
import { runCalendarSync, startCalendarRuntime } from "@/model/calendar/runtime";
import { getDocBox, listNotebooksWithDailyNotes } from "@/model/dailyNote";
import type { NotebookInfo } from "@/model/dailyNote";
import { todayStr } from "@/model/dates";
import type { ExportOptions, ExportProgress } from "@/model/export";
import { getMonthNoteInfo, monthOfDate, updateMonthNote } from "@/model/monthNote";
import { createPluginUpdateController, type PluginUpdateController } from "@/model/pluginUpdate";
import {
    configurePrivacyStore,
    lockPrivacySession,
    locked,
    readPrivacyRecord,
    readSystemVerifyBindingState,
    removePrivacySystemVerify,
    savePrivacySystemVerify,
    type PrivacyCredentialRecord,
    type SystemVerifyBindingState
} from "@/model/privacy";
import { reminderMessage } from "@/model/reminderMessages";
import { parseTaskTitle } from "@/model/tasks";
import type { Priority, Task } from "@/model/tasks";
import {
    DEFAULT_SETTINGS,
    loadSettings,
    normalizeSettings,
    saveSettings,
    settingsStore
} from "@/model/settings";
import type { Settings } from "@/model/settings";
import {
    adoptTask,
    adoptUnmanagedInDoc,
    markTaskRemindSent,
    setTaskRemindAck,
    setTaskStatus
} from "@/model/taskActions";
import { fireDueReminders } from "@/model/reminderScheduler";
import { reminderUnseen } from "@/model/reminders";
import {
    getDailyNoteInfo,
    injectStrip,
    removeAllStrips,
    removeStrip,
    resolveDailyNoteInfo
} from "@/strip";
import { applyTask, refreshTasks, removeTask, scheduleRefresh, taskState } from "@/stores/taskStore";
import {
    calendarStore,
    type CalendarSyncStatus,
    type CalendarViewState
} from "@/stores/calendarStore";
import {
    notificationState,
    requestNotificationPermission,
    showSystemNotification
} from "@/ui/notifications";
import KanbanTab from "@/ui/KanbanTab.svelte";
import ExportDialog from "@/ui/ExportDialog.svelte";
import { createExportRunner } from "@/ui/exportRunner";
import {
    confirmBiometricPrompt,
    confirmDisablePrivacy,
    requestChangePrivacyPassword,
    requestSetPrivacyPassword,
    requestUnlock
} from "@/ui/privacyDialogs";
import {
    checkSystemVerifyAvailability,
    systemVerifyUiState,
    verifyWithSystem,
    type SystemVerifyAvailability
} from "@/ui/systemVerify";
import { mobileExportSetting, systemNotificationAvailable } from "@/ui/mobileSettings";
import {
    buildCalendarAccountsPanel,
    type CalendarAccountsHandlers
} from "@/ui/calendarAccountsDialog";
import {
    buildCalendarOptionItems,
    buildCalendarSection,
    type CalendarSectionView
} from "@/ui/calendarSettings";

const TAB_TYPE = "todoKanban";
const ICON_SVG = `<symbol id="iconTodo" viewBox="0 0 32 32">
<path fill="currentColor" d="M6 3h20a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm0 2a1 1 0 0 0-1 1v20a1 1 0 0 0 1 1h20a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H6zm4 4h3v3h-3V9zm5 0h8v3h-8V9zm-5 6h3v3h-3v-3zm5 0h8v3h-8v-3zm-5 6h3v3h-3v-3zm5 0h8v3h-8v-3z"/>
</symbol>`;

const HTML_ESCAPES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
};

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/**
 * Resolves the block id under the editor selection. The cursor usually sits in
 * the inner paragraph of a list item, so the enclosing list item is preferred:
 * only its markdown starts with the `- [ ]` task marker.
 */
function selectionBlockId(): string {
    const selection = window.getSelection();
    const anchor = selection?.anchorNode ?? null;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
    if (!element) {
        return "";
    }
    const listItem = element.closest<HTMLElement>('[data-node-id][data-type="NodeListItem"]');
    if (listItem?.dataset.nodeId) {
        return listItem.dataset.nodeId;
    }
    const block = element.closest<HTMLElement>("[data-node-id]");
    return block?.dataset.nodeId ?? "";
}

function calendarSyncStatus(state: CalendarViewState): CalendarSyncStatus {
    return {
        syncing: state.syncing,
        failedAccountIds: state.failedAccountIds,
        lastSyncAt: state.lastSyncAt,
        accountStatuses: state.accountStatuses
    };
}

export default class DailyTodoPlugin extends Plugin {
    /** Per-session strip collapsed state, keyed by document id. */
    private readonly collapseMap = new Map<string, boolean>();
    /** Svelte component handles for each open kanban tab. */
    private readonly mountedTabs = new WeakMap<Custom, Record<string, any>>();
    /** Minute tick that fires due reminders while the plugin runs. */
    private reminderTimer: ReturnType<typeof setInterval> | null = null;
    private calendarRuntimeStop: (() => void) | null = null;
    /** Full-screen mobile board; one instance at a time (spec §4.2). */
    private updateController: PluginUpdateController | null = null;
    private mobileKanbanDialog: Dialog | null = null;
    private mobileKanbanComponent: Record<string, any> | null = null;
    private unloaded = false;

    private readonly onProtyle = (event: CustomEvent<{ protyle: IProtyle }>): void => {
        void this.handleProtyle(event.detail.protyle);
    };

    private readonly onDestroyProtyle = (event: CustomEvent<{ protyle: IProtyle }>): void => {
        const docId = event.detail.protyle.block?.rootID;
        if (docId) {
            removeStrip(docId);
        }
    };

    private readonly onWsMain = (event: CustomEvent<IWebSocketData>): void => {
        if (event.detail?.cmd === "transactions") {
            scheduleRefresh(get(settingsStore).dailyNoteNotebook);
        }
    };

    private readonly onWindowFocus = (): void => {
        scheduleRefresh(get(settingsStore).dailyNoteNotebook);
    };

    async onload(): Promise<void> {
        configureApi((url, body) => fetchSyncPost(url, body));
        // Private tasks store their credential in privacy.json through this plugin instance.
        configurePrivacyStore(this);
        // Images: the kernel asset endpoint is multipart, which fetchSyncPost
        // cannot carry, so the uploader posts FormData directly.
        configureAssetUpload(async (file: File) => {
            const form = new FormData();
            form.append("assetsDirPath", "/assets/");
            form.append("file[]", file, file.name || "image.png");
            const response = await fetch("/api/asset/upload", {
                method: "POST",
                body: form
            });
            const payload = await response.json().catch(() => null);
            return parseAssetUploadResponse(payload);
        });
        setMessages(this.i18n as Record<string, string>, window.siyuan?.config?.lang);
        this.updateController = createPluginUpdateController({
            currentVersion: PLUGIN_VERSION,
            frontend: getFrontend()
        });

        // R17: a transient kernel/settings error must not abort plugin startup.
        let settings: Settings;
        try {
            settings = await loadSettings(this);
        } catch (error) {
            console.error("[daily-todo] failed to load settings, using defaults", error);
            settings = { ...DEFAULT_SETTINGS };
        }
        settingsStore.set(settings);

        this.addIcons(ICON_SVG);
        this.addTopBar({
            icon: "iconTodo",
            title: t("topBarTitle"),
            callback: () => this.openKanban()
        });
        this.addCommand({ langKey: "openKanban", callback: () => this.openKanban() });
        this.addCommand({
            langKey: "adoptTask",
            editorCallback: (protyle) => {
                void this.adoptCurrentBlock(protyle);
            }
        });
        this.addCommand({
            langKey: "openMonthNote",
            editorCallback: (protyle) => {
                void this.openMonthNote(protyle);
            }
        });
        this.registerTab();
        await this.setupSettingsPanel();
        this.calendarRuntimeStop = startCalendarRuntime();

        this.eventBus.on("loaded-protyle-static", this.onProtyle);
        this.eventBus.on("switch-protyle", this.onProtyle);
        this.eventBus.on("destroy-protyle", this.onDestroyProtyle);
        this.eventBus.on("ws-main", this.onWsMain);
        window.addEventListener("focus", this.onWindowFocus);
        this.startReminderScheduler();
    }

    onunload(): void {
        this.unloaded = true;
        this.mobileKanbanDialog?.destroy();
        this.mobileKanbanDialog = null;
        if (this.reminderTimer !== null) {
            clearInterval(this.reminderTimer);
            this.reminderTimer = null;
        }
        this.calendarRuntimeStop?.();
        this.calendarRuntimeStop = null;
        removeAllStrips();
        this.eventBus.off("loaded-protyle-static", this.onProtyle);
        this.eventBus.off("switch-protyle", this.onProtyle);
        this.eventBus.off("destroy-protyle", this.onDestroyProtyle);
        this.eventBus.off("ws-main", this.onWsMain);
        window.removeEventListener("focus", this.onWindowFocus);
    }

    /** Starts the once-a-minute reminder tick (idempotent). */
    private startReminderScheduler(): void {
        if (this.reminderTimer !== null) {
            return;
        }
        // Give the board a moment to load, then check every minute.
        setTimeout(() => void this.checkDueReminders(), 3000);
        this.reminderTimer = setInterval(() => void this.checkDueReminders(), 60_000);
    }

    private async checkDueReminders(): Promise<void> {
        const settings = get(settingsStore);
        if (!settings.reminderEnabled) {
            return;
        }
        const { tasks } = get(taskState);
        if (tasks.length === 0) {
            return;
        }
        await fireDueReminders({
            tasks,
            now: new Date(),
            markSent: async (taskId) => {
                await markTaskRemindSent(taskId);
                const task = tasks.find((item) => item.id === taskId);
                if (task) {
                    applyTask(
                        { ...task, remindSent: true },
                        settings.dailyNoteNotebook
                    );
                }
            },
            notify: (task) => this.deliverReminder(task, settings),
            onError: (task, error) =>
                console.error("[daily-todo] reminder failed", task.id, error)
        });
    }

    private deliverReminder(task: Task, settings: Settings): void {
        const body = reminderMessage(task);
        const shown =
            settings.systemNotification &&
            showSystemNotification(t("reminderTitle"), body, () => {
                void this.openKanban();
            });
        if (!shown && settings.inAppNotification) {
            showMessage(body, 8000);
        }
    }

    private openKanban(): void {
        void this.updateController?.check();
        if (isMobileFrontend()) {
            this.openKanbanMobile();
            return;
        }
        void openTab({
            app: this.app,
            custom: {
                id: this.name + TAB_TYPE,
                icon: "iconTodo",
                title: t("kanbanTitle")
            }
        }).catch((error) => {
            console.error("[daily-todo] failed to open kanban tab", error);
        });
    }

    /**
     * The mobile app has no tabs and its `openTab` is a no-op, so the board is
     * mounted in a full-screen Dialog instead. The Dialog omits `title` (its
     * default header stays hidden) and the kanban header owns the close action.
     */
    private openKanbanMobile(): void {
        if (this.mobileKanbanDialog !== null) {
            const surface = this.mobileKanbanDialog.element.firstElementChild;
            if (surface instanceof HTMLElement && typeof window !== "undefined" && window.siyuan) {
                surface.style.zIndex = String(++window.siyuan.zIndex);
            }
            return;
        }
        const dialog = new Dialog({
            content: "",
            width: "100vw",
            height: "100dvh",
            hideCloseIcon: true,
            destroyCallback: () => {
                this.mobileKanbanDialog = null;
                if (this.mobileKanbanComponent !== null) {
                    void unmount(this.mobileKanbanComponent);
                    this.mobileKanbanComponent = null;
                }
            }
        });
        dialog.element
            .querySelector(".b3-dialog__container")
            ?.classList.add("mobile-kanban-dialog");
        const body = dialog.element.querySelector<HTMLElement>(".b3-dialog__body");
        if (body === null) {
            dialog.destroy();
            return;
        }
        this.mobileKanbanDialog = dialog;
        this.mobileKanbanComponent = mount(KanbanTab, {
            target: body,
            props: {
                app: this.app,
                onOpenSettings: () => this.openSetting(),
                mobile: true,
                onClose: () => dialog.destroy(),
                update: this.updateController ?? undefined
            }
        });
    }

    private registerTab(): void {
        const plugin = this;
        this.addTab({
            type: TAB_TYPE,
            init(custom: Custom) {
                // Detail drawers are absolutely positioned against this element,
                // so they can never cover SiYuan's tab bar / window controls.
                (custom.element as HTMLElement).style.position = "relative";
                const component = mount(KanbanTab, {
                    target: custom.element,
                    props: {
                        app: plugin.app,
                        onOpenSettings: () => plugin.openSetting(),
                        update: plugin.updateController ?? undefined
                    }
                });
                plugin.mountedTabs.set(custom, component);
            },
            destroy(this: Custom) {
                const component = plugin.mountedTabs.get(this);
                if (component) {
                    void unmount(component);
                    plugin.mountedTabs.delete(this);
                }
            }
        });
    }

    /**
     * Injects the cross-day strip for a loaded daily note. The strip is
     * removed first so a re-injected document never shows a duplicate, and it
     * is only injected for wysiwyg editors inside the configured notebook.
     */
    async handleProtyle(protyle: IProtyle): Promise<void> {
        try {
            await this.handleProtyleInner(protyle);
        } catch (error) {
            console.error("[daily-todo] failed to handle protyle", error);
            const docId = protyle.block?.rootID;
            if (docId) {
                removeStrip(docId);
            }
        }
    }

    private async handleProtyleInner(protyle: IProtyle): Promise<void> {
        const settings = get(settingsStore);
        const mode = protyle.options?.mode ?? "wysiwyg";

        if (mode !== "wysiwyg") {
            // Cleanup only: the IAL (when loaded) or the root block id is
            // enough to find a strip left by the previous mode.
            const staleDocId = protyle.block?.rootID ?? getDailyNoteInfo(protyle)?.docId;
            if (staleDocId) {
                removeStrip(staleDocId);
            }
            return;
        }

        // Monthly notes only aggregate daily notes; refresh their managed
        // section and never inject a cross-day strip.
        if (settings.dailyNoteNotebook !== "") {
            try {
                const monthInfo = await getMonthNoteInfo(protyle, settings.dailyNoteNotebook);
                if (monthInfo !== null) {
                    await updateMonthNote(
                        settings.dailyNoteNotebook,
                        monthInfo.month,
                        monthInfo.docId
                    );
                    return;
                }
            } catch (error) {
                // A failed monthly-note check must not prevent normal
                // daily-note handling (adoption and strip) from running.
                console.error("[daily-todo] failed to handle monthly note", error);
            }
        }

        const info = await resolveDailyNoteInfo(protyle);
        if (info === null) {
            if (protyle.block?.rootID) {
                removeStrip(protyle.block.rootID);
            }
            return;
        }

        const docId = info.docId;
        if (settings.dailyNoteNotebook === "") {
            removeStrip(docId);
            return;
        }

        let box = protyle.options?.notebookId ?? protyle.notebookId ?? "";
        if (box === "") {
            try {
                box = (await getDocBox(docId)) ?? "";
            } catch (error) {
                console.error("[daily-todo] failed to resolve document notebook", error);
                removeStrip(docId);
                return;
            }
        }
        if (box !== settings.dailyNoteNotebook) {
            removeStrip(docId);
            return;
        }

        // Keep the month's aggregate in sync without delaying the strip:
        // opening a daily note must stay responsive even when the monthly
        // note is large. Failures are logged only.
        void updateMonthNote(settings.dailyNoteNotebook, monthOfDate(info.date)).catch(
            (error) => {
                console.error("[daily-todo] failed to update monthly note", error);
            }
        );

        if (settings.autoAdoptDailyNoteTasks) {
            try {
                const adopted = await adoptUnmanagedInDoc(
                    docId,
                    info.date,
                    settings.defaultPriority
                );
                if (adopted > 0) {
                    void refreshTasks(settings.dailyNoteNotebook);
                }
            } catch (error) {
                console.error("[daily-todo] failed to auto-adopt daily note tasks", error);
            }
        }

        if (!settings.showCrossDayStrip) {
            removeStrip(docId);
            return;
        }

        // The document may have been destroyed while a kernel call was in flight.
        if (!protyle.wysiwyg?.element?.isConnected) {
            removeStrip(docId);
            return;
        }

        removeStrip(docId);
        injectStrip({
            protyle,
            info,
            includeDone: settings.includeDoneInStrip,
            collapsed: this.collapseMap.get(docId) ?? false,
            onToggleCollapse: () => {
                this.collapseMap.set(docId, !(this.collapseMap.get(docId) ?? false));
            },
            onToggleDone: (taskId, done) => {
                void this.toggleStripTask(taskId, done);
            },
            onOpenTask: (taskId) => {
                void this.handleStripOpenTask(taskId);
            }
        });
        // StripHost subscribes to the store; the refresh makes new data arrive.
        scheduleRefresh(settings.dailyNoteNotebook);
    }

    /**
     * Opening a task from the cross-day strip (spec 1.6.0 §7.1): the strip opens the source
     * note directly, so for a locked private task the unlock dialog is shown first and
     * `openTaskBlock` is not called unless the session unlocks; afterwards the normal path
     * (acknowledge the reminder + open the source note at the task block) runs.
     */
    private async handleStripOpenTask(taskId: string): Promise<void> {
        const task = get(taskState).tasks.find((item) => item.id === taskId);
        if (task && locked(task)) {
            const unlocked = await requestUnlock();
            if (!unlocked) {
                return;
            }
        }
        void this.acknowledgeReminder(taskId);
        void this.openTaskBlock(taskId);
    }

    private async toggleStripTask(taskId: string, done: boolean): Promise<void> {
        const task = get(taskState).tasks.find((item) => item.id === taskId);
        if (!task) {
            return;
        }
        const notebook = get(settingsStore).dailyNoteNotebook;
        try {
            const updated = await setTaskStatus(task, done ? "done" : "todo", notebook);
            if (updated.id !== task.id) {
                // An early complete moves the task to today's note and may
                // rebuild it under a new block id.
                removeTask(task.id, notebook);
            }
            applyTask(updated, notebook);
            // R22: SQL cannot see the write yet; reconcile after the index
            // catches up instead of immediately re-reading stale data.
            scheduleRefresh(notebook, 3500);
        } catch (error) {
            showMessage(`${t("statusChangeFailed")}: ${String(error)}`, 5000, "error");
        }
    }

    /**
     * Opening a task from the cross-day strip counts as reading its due
     * reminder, mirroring the board's detail-open acknowledgment.
     */
    private async acknowledgeReminder(taskId: string): Promise<void> {
        const task = get(taskState).tasks.find((item) => item.id === taskId);
        const settings = get(settingsStore);
        if (
            !task ||
            !task.remind ||
            !settings.reminderEnabled ||
            !reminderUnseen(task, new Date(), settings.reminderIconSince)
        ) {
            return;
        }
        try {
            await setTaskRemindAck(task.id, task.remind);
            applyTask({ ...task, remindAck: task.remind }, settings.dailyNoteNotebook);
        } catch (error) {
            console.error("[daily-todo] failed to acknowledge reminder", task.id, error);
        }
    }

    private async openTaskBlock(taskId: string): Promise<void> {
        if (isMobileFrontend()) {
            await this.openMobileBlock(taskId);
            return;
        }
        try {
            await openTab({
                app: this.app,
                doc: { id: taskId, action: ["cb-get-focus"] }
            });
        } catch (error) {
            showMessage(`${t("openSourceFailed")}: ${String(error)}`, 5000, "error");
        }
    }

    /** Opens a block's document through the mobile-app API, resolving the root id first. */
    private async openMobileBlock(blockId: string): Promise<void> {
        let rootId = blockId;
        try {
            const resolved = await getBlockRootId(blockId);
            if (resolved !== "") {
                rootId = resolved;
            }
        } catch {
            // Fall back to the block id: the app opens its document.
        }
        try {
            openMobileFileById(this.app, rootId, ["cb-get-focus"]);
        } catch (error) {
            showMessage(`${t("openSourceFailed")}: ${String(error)}`, 5000, "error");
        }
    }

    /**
     * Opens the monthly note for the current daily note's month. When the
     * command runs from a non-daily document, an already-open monthly note
     * keeps its month; otherwise the current month is used. The note is
     * created and reconciled before it is opened.
     */
    private async openMonthNote(protyle: IProtyle): Promise<void> {
        const settings = get(settingsStore);
        if (settings.dailyNoteNotebook === "") {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }

        try {
            let month = monthOfDate(todayStr());
            const info = await resolveDailyNoteInfo(protyle);
            if (info !== null) {
                month = monthOfDate(info.date);
            } else {
                const monthInfo = await getMonthNoteInfo(
                    protyle,
                    settings.dailyNoteNotebook
                );
                if (monthInfo !== null) {
                    month = monthInfo.month;
                }
            }

            const monthDocId = await updateMonthNote(settings.dailyNoteNotebook, month);
            if (isMobileFrontend()) {
                openMobileFileById(this.app, monthDocId, ["cb-get-focus"]);
                return;
            }
            await openTab({
                app: this.app,
                doc: { id: monthDocId, action: ["cb-get-focus"] }
            });
        } catch (error) {
            console.error("[daily-todo] failed to open monthly note", error);
            showMessage(`${t("monthNoteFailed")}: ${String(error)}`, 5000, "error");
        }
    }

    /** Converts the task list item under the cursor into a managed task. */
    async adoptCurrentBlock(protyle: IProtyle): Promise<void> {
        const settings = get(settingsStore);
        if (settings.dailyNoteNotebook === "") {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }

        const info = await resolveDailyNoteInfo(protyle);
        if (info === null) {
            showMessage(t("adoptNotDailyNote"), 4000, "error");
            return;
        }

        const blockId = selectionBlockId();
        if (blockId === "") {
            showMessage(t("adoptNotTaskItem"), 4000, "error");
            return;
        }

        try {
            const escapedId = blockId.replace(/'/g, "''");
            const rows = await sql<{ markdown: string }>(
                `SELECT markdown FROM blocks WHERE id = '${escapedId}' LIMIT 1;`
            );
            const parsed = parseTaskTitle(rows[0]?.markdown ?? "");
            if (parsed === null) {
                showMessage(t("adoptNotTaskItem"), 4000, "error");
                return;
            }

            let box = protyle.options?.notebookId ?? protyle.notebookId ?? "";
            if (box === "") {
                box = (await getDocBox(info.docId)) ?? "";
            }
            if (box !== settings.dailyNoteNotebook) {
                showMessage(t("adoptNotInNotebook"), 4000, "error");
                return;
            }

            const adopted = await adoptTask({
                blockId,
                docDate: info.date,
                marker: parsed.marker,
                priority: settings.defaultPriority
            });
            if (!adopted) {
                // A concurrent adoption or a lagged SQL read can surface an
                // already-managed block; adoption is a no-op and must not
                // claim success.
                showMessage(t("alreadyTask"), 4000, "info");
                return;
            }
            // The SQL index cannot see the new attributes yet, so reconcile
            // after the lag instead of re-reading stale data immediately.
            scheduleRefresh(settings.dailyNoteNotebook, 3500);
            showMessage(t("adoptSuccess"), 3000, "info");
        } catch (error) {
            console.error("[daily-todo] failed to adopt task", error);
            showMessage(`${t("adoptFailed")}: ${String(error)}`, 5000, "error");
        }
    }

    /**
     * Builds the plugin settings panel. Notebook options come from the kernel;
     * a kernel error degrades to an empty list instead of blocking startup.
     * Rebuilt after saving so the path hint and option labels stay fresh.
     */
    private async setupSettingsPanel(): Promise<void> {
        let notebooks: Notebook[] = [];
        let withPath: NotebookInfo[] = [];
        try {
            notebooks = await lsNotebooks();
        } catch (error) {
            console.error("[daily-todo] failed to list notebooks", error);
        }
        try {
            withPath = await listNotebooksWithDailyNotes();
        } catch (error) {
            console.error("[daily-todo] failed to list daily note notebooks", error);
        }

        const pathById = new Map(withPath.map((info) => [info.id, info.dailyNoteSavePath]));
        const choices = notebooks.map((notebook) => ({
            value: notebook.id,
            label: pathById.has(notebook.id)
                ? notebook.name
                : `${notebook.name} (${t("settingsDailyNotePath")}: -)`
        }));
        const configured = get(settingsStore).dailyNoteNotebook;
        if (configured !== "" && !choices.some((choice) => choice.value === configured)) {
            choices.unshift({ value: configured, label: configured });
        }

        const pathDetail = (notebookId: string): string => {
            const path = pathById.get(notebookId);
            return path
                ? `${t("settingsDailyNotePath")}: ${path}`
                : t("settingsDailyNotePathMissing");
        };

        const pathHintId = `todo-settings-path-${Math.random().toString(36).slice(2)}`;
        const notebookDescription = `${t("settingsNotebookDesc")} · <span id="${pathHintId}">${escapeHtml(
            pathDetail(configured)
        )}</span>`;

        // Re-created on every panel open, so controls always show saved values.
        // The calendar config is deep-cloned: the settings form mutates its
        // draft, and a cancelled dialog must not touch the live store.
        const initial = get(settingsStore);
        let draft: Settings = {
            ...initial,
            calendar: cloneCalendarConfig(initial.calendar)
        };

        const buildNotebookSelect = (): HTMLSelectElement => {
            const current = get(settingsStore);
            draft.dailyNoteNotebook = current.dailyNoteNotebook;
            const select = document.createElement("select");
            select.className = "b3-select fn__size200";
            for (const choice of choices) {
                const option = document.createElement("option");
                option.value = choice.value;
                option.textContent = choice.label;
                select.append(option);
            }
            if (
                current.dailyNoteNotebook !== "" &&
                !choices.some((choice) => choice.value === current.dailyNoteNotebook)
            ) {
                const option = document.createElement("option");
                option.value = current.dailyNoteNotebook;
                option.textContent = current.dailyNoteNotebook;
                select.append(option);
            }
            select.value = current.dailyNoteNotebook;
            select.addEventListener("change", () => {
                draft.dailyNoteNotebook = select.value;
                const hint = document.getElementById(pathHintId);
                if (hint) {
                    hint.textContent = pathDetail(select.value);
                }
            });
            return select;
        };

        const buildSwitch = (
            key:
                | "showCrossDayStrip"
                | "includeDoneInStrip"
                | "autoAdoptDailyNoteTasks"
                | "reminderEnabled"
                | "systemNotification"
                | "inAppNotification",
            value: boolean
        ): HTMLInputElement => {
            draft[key] = value;
            const input = document.createElement("input");
            input.type = "checkbox";
            input.className = "b3-switch fn__flex-center";
            input.checked = value;
            input.addEventListener("change", () => {
                draft[key] = input.checked;
            });
            return input;
        };

        const buildPrioritySelect = (): HTMLSelectElement => {
            const current = get(settingsStore);
            draft.defaultPriority = current.defaultPriority;
            const select = document.createElement("select");
            select.className = "b3-select fn__size200";
            for (const priority of ["0", "1", "2"] as const) {
                const option = document.createElement("option");
                option.value = priority;
                option.textContent = formatPriorityLabel(
                    priority,
                    current.priorityLabels[priority]
                );
                select.append(option);
            }
            select.value = current.defaultPriority;
            select.addEventListener("change", () => {
                draft.defaultPriority = select.value as Priority;
            });
            return select;
        };

        const buildPriorityLabels = (): HTMLElement => {
            const current = get(settingsStore);
            draft.priorityLabels = { ...current.priorityLabels };
            const container = document.createElement("div");
            container.style.cssText =
                "display:flex;flex-direction:column;gap:6px;width:240px;max-width:100%;";
            for (const priority of ["0", "1", "2"] as const) {
                const row = document.createElement("label");
                row.style.cssText =
                    "display:grid;grid-template-columns:max-content minmax(0,1fr);" +
                    "align-items:center;gap:8px;";
                const badge = document.createElement("span");
                badge.textContent = `P${priority}`;
                badge.style.cssText =
                    "color:var(--b3-theme-on-surface-light);white-space:nowrap;";
                const input = document.createElement("input");
                input.type = "text";
                input.className = "b3-text-field";
                input.style.cssText = "width:100%;min-width:0;box-sizing:border-box;";
                input.maxLength = 20;
                input.placeholder = t(`priority${priority}`);
                input.value = current.priorityLabels[priority] ?? "";
                input.addEventListener("input", () => {
                    draft.priorityLabels[priority] = input.value;
                });
                row.append(badge, input);
                container.append(row);
            }
            return container;
        };

        const buildNotificationActions = (): HTMLElement => {
            const container = document.createElement("div");
            container.style.cssText =
                "display:flex;flex-direction:column;gap:8px;align-items:flex-start;";
            if (!systemNotificationAvailable(isMobileFrontend())) {
                const note = document.createElement("span");
                note.style.cssText = "color:var(--b3-theme-on-surface-light);";
                note.textContent = t(
                    "settingsNotificationMobileNote",
                    "手机端仅在应用打开时提醒；系统通知不可用。"
                );
                container.appendChild(note);
                return container;
            }
            const status = document.createElement("span");
            status.style.cssText = "color:var(--b3-theme-on-surface-light);";
            const refreshStatus = (): void => {
                const state = notificationState();
                const key = `notificationState${state[0].toUpperCase()}${state.slice(1)}`;
                status.textContent = tf("settingsNotificationState", { state: t(key) });
            };
            refreshStatus();

            const request = document.createElement("button");
            request.type = "button";
            request.className = "b3-button b3-button--outline";
            request.textContent = t("settingsRequestPermission");
            request.addEventListener("click", () => {
                void (async () => {
                    const state = await requestNotificationPermission();
                    refreshStatus();
                    if (state === "denied") {
                        showMessage(t("notificationStateDenied"), 5000, "error");
                    }
                })();
            });

            const test = document.createElement("button");
            test.type = "button";
            test.className = "b3-button b3-button--outline";
            test.textContent = t("settingsTestNotification");
            test.addEventListener("click", () => {
                const shown = showSystemNotification(
                    t("reminderTitle"),
                    t("testNotificationBody")
                );
                if (!shown) {
                    showMessage(t("testNotificationBody"), 5000);
                }
            });

            container.append(status, request, test);
            return container;
        };

        // Private tasks (spec 1.6.0 §4.1, implementation constraint C1): the master switch, the
        // password change and the system-verification buttons are custom action rows that persist
        // immediately (saveSettings + settingsStore.set + draft sync) — never through the draft's
        // whole-object write-back, which would otherwise revert the switch on 「确认」.
        // 1.7.0 §23.7.3: the system-verification row is always shown while the switch is on.
        let systemVerifyAvailability: SystemVerifyAvailability = "unsupported";
        let systemVerifyBinding: SystemVerifyBindingState = "none";
        let renderPrivacyActions: (() => void) | null = null;

        const reloadPrivacyState = async (): Promise<void> => {
            try {
                systemVerifyBinding = await readSystemVerifyBindingState();
            } catch (error) {
                console.error("[daily-todo] failed to read system verification binding", error);
                systemVerifyBinding = "none";
            }
            renderPrivacyActions?.();
        };

        const setPrivacyEnabled = async (next: boolean): Promise<void> => {
            const updated: Settings = { ...get(settingsStore), privacyEnabled: next };
            await saveSettings(this, updated);
            settingsStore.set(updated);
            draft.privacyEnabled = next;
        };

        /**
         * Spec §23.7.4: run the OS verification first and store the encrypted local binding marker
         * only when it passed. Cancelled / unavailable / error → nothing is written and the
         * password keeps working; a stale marker is overwritten on success.
         */
        const enableSystemVerify = async (): Promise<void> => {
            let result;
            try {
                result = await verifyWithSystem(t("privacyEnableBiometric"));
            } catch (error) {
                showMessage(String(error), 5000, "error");
                return;
            }
            if (result.status !== "ok") {
                if (result.status === "unavailable") {
                    // The verifier disappeared between the availability check and the prompt
                    // (e.g. Windows Hello was removed): refresh the row so it shows 不可用.
                    systemVerifyAvailability = await checkSystemVerifyAvailability();
                    await reloadPrivacyState();
                }
                return;
            }
            try {
                if (await savePrivacySystemVerify()) {
                    showMessage(t("privacyBiometricEnabled"), 3000);
                } else {
                    // safeStorage unavailable / encryption failed: keep the password-only flow.
                    showMessage(t("settingsSaveFailed"), 5000, "error");
                }
            } catch (error) {
                showMessage(`${t("settingsSaveFailed")}: ${String(error)}`, 5000, "error");
            }
            await reloadPrivacyState();
        };

        const buildPrivacyActions = (): HTMLElement => {
            const container = document.createElement("div");
            container.style.cssText =
                "display:flex;flex-direction:column;gap:8px;align-items:flex-start;";

            const handleToggle = async (input: HTMLInputElement): Promise<void> => {
                if (input.checked) {
                    let record: PrivacyCredentialRecord | null = null;
                    try {
                        record = await readPrivacyRecord();
                    } catch (error) {
                        console.error("[daily-todo] failed to read privacy credential", error);
                        showMessage(String(error), 5000, "error");
                        render();
                        return;
                    }
                    const firstTime = record === null;
                    if (firstTime) {
                        const created = await requestSetPrivacyPassword();
                        if (!created) {
                            render(); // cancelled → the switch stays off, nothing was written
                            return;
                        }
                    }
                    try {
                        await setPrivacyEnabled(true);
                    } catch (error) {
                        console.error("[daily-todo] failed to enable privacy", error);
                        showMessage(`${t("settingsSaveFailed")}: ${String(error)}`, 5000, "error");
                        render();
                        return;
                    }
                    showMessage(t("privacyEnabledToast"), 3000);
                    await reloadPrivacyState();
                    if (firstTime && systemVerifyAvailability === "available") {
                        const enable = await confirmBiometricPrompt();
                        if (enable) {
                            await enableSystemVerify();
                        }
                    }
                    return;
                }
                const privateCount = get(taskState).tasks.filter(
                    (task) => task.private === true
                ).length;
                if (privateCount > 0) {
                    const confirmed = await confirmDisablePrivacy();
                    if (!confirmed) {
                        render();
                        return;
                    }
                }
                try {
                    await setPrivacyEnabled(false);
                } catch (error) {
                    console.error("[daily-todo] failed to disable privacy", error);
                    showMessage(`${t("settingsSaveFailed")}: ${String(error)}`, 5000, "error");
                    render();
                    return;
                }
                lockPrivacySession();
                showMessage(t("privacyDisabledToast"), 3000);
                await reloadPrivacyState();
            };

            const render = (): void => {
                container.replaceChildren();
                const enabled = get(settingsStore).privacyEnabled;
                const toggle = document.createElement("input");
                toggle.type = "checkbox";
                toggle.className = "b3-switch fn__flex-center";
                toggle.checked = enabled;
                toggle.addEventListener("change", () => {
                    void handleToggle(toggle);
                });
                container.appendChild(toggle);
                if (!enabled) {
                    return;
                }
                const change = document.createElement("button");
                change.type = "button";
                change.className = "b3-button b3-button--outline";
                change.textContent = t("privacyChangePassword");
                change.addEventListener("click", () => {
                    void (async () => {
                        if (await requestChangePrivacyPassword()) {
                            showMessage(t("privacyPasswordChanged"), 3000);
                        }
                    })();
                });
                container.appendChild(change);
                // System-verification row, always shown while the switch is on (spec §23.4.3 / §23.7.3).
                const ui = systemVerifyUiState(systemVerifyAvailability, systemVerifyBinding);
                const bio = document.createElement("button");
                bio.type = "button";
                bio.className = "b3-button b3-button--outline";
                bio.dataset.testid = "privacy-sysverify-button";
                bio.textContent =
                    ui.settings === "enable" ||
                    ui.settings === "enable-stale" ||
                    systemVerifyBinding === "none"
                        ? t("privacyEnableBiometric")
                        : t("privacyDisableBiometric");
                bio.disabled = ui.settings === "disabled";
                bio.addEventListener("click", () => {
                    void (async () => {
                        if (ui.settings === "disable") {
                            try {
                                await removePrivacySystemVerify();
                                showMessage(t("privacyBiometricOff"), 3000);
                            } catch (error) {
                                showMessage(String(error), 5000, "error");
                            }
                            await reloadPrivacyState();
                            return;
                        }
                        if (ui.settings === "enable" || ui.settings === "enable-stale") {
                            await enableSystemVerify();
                        }
                    })();
                });
                const hintText =
                    ui.settings === "disabled"
                        ? t("privacySysVerifyUnavailable")
                        : ui.settings === "enable-stale"
                          ? t("privacySysVerifyStaleEnable")
                          : "";
                if (hintText === "") {
                    container.appendChild(bio);
                    return;
                }
                const row = document.createElement("span");
                row.style.cssText = "display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;";
                row.appendChild(bio);
                const hint = document.createElement("span");
                hint.className = "privacy-sysverify-hint";
                hint.dataset.testid =
                    ui.settings === "disabled" ? "privacy-sysverify-hint" : "privacy-sysverify-stale-hint";
                hint.textContent = hintText;
                hint.style.cssText = "font-size:12px;opacity:0.75;";
                row.appendChild(hint);
                container.appendChild(row);
            };

            renderPrivacyActions = render;
            render();
            return container;
        };

        void checkSystemVerifyAvailability()
            .then((availability) => {
                systemVerifyAvailability = availability;
                renderPrivacyActions?.();
            })
            .catch(() => {
                systemVerifyAvailability = "unsupported";
                renderPrivacyActions?.();
            });
        void reloadPrivacyState();

        const setting = new Setting({
            confirmCallback: async () => {
                const next: Settings = normalizeSettings(draft);
                // The privacy switch is persisted immediately by its action row; the draft copy
                // may be stale (e.g. after a password reset), so the store value always wins.
                next.privacyEnabled = get(settingsStore).privacyEnabled;
                // Credentials must never leave the machine in cleartext.
                const calendarError = validateCalendarAccounts(next.calendar);
                if (calendarError !== null) {
                    showMessage(t(calendarError), 6000, "error");
                    return;
                }
                try {
                    await saveSettings(this, next);
                } catch (error) {
                    console.error("[daily-todo] failed to save settings", error);
                    showMessage(`${t("settingsSaveFailed")}: ${String(error)}`, 5000, "error");
                }
                settingsStore.set(next);
                void refreshTasks(next.dailyNoteNotebook);
                if (calendarVisible(next.calendar)) {
                    void runCalendarSync("manual");
                }
            },
            // Rebuild the panel (and the calendar draft it closes over) after
            // the dialog closes; a cancelled session must never leak into the
            // next open (spec §6, §11-9).
            destroyCallback: () => {
                if (!this.unloaded) {
                    void this.setupSettingsPanel();
                }
            }
        });

        setting.addItem({
            title: t("settingsNotebook"),
            description: notebookDescription,
            createActionElement: buildNotebookSelect
        });
        setting.addItem({
            title: t("settingsShowStrip"),
            createActionElement: () =>
                buildSwitch("showCrossDayStrip", get(settingsStore).showCrossDayStrip)
        });
        setting.addItem({
            title: t("settingsIncludeDone"),
            createActionElement: () =>
                buildSwitch("includeDoneInStrip", get(settingsStore).includeDoneInStrip)
        });
        setting.addItem({
            title: t("settingsAutoAdopt"),
            createActionElement: () =>
                buildSwitch("autoAdoptDailyNoteTasks", get(settingsStore).autoAdoptDailyNoteTasks)
        });
        setting.addItem({
            title: t("settingsDefaultPriority"),
            createActionElement: buildPrioritySelect
        });
        setting.addItem({
            title: t("settingsPriorityLabels"),
            description: t("settingsPriorityLabelsDesc"),
            createActionElement: buildPriorityLabels
        });
        setting.addItem({
            title: t("settingsReminderGroup"),
            description: t("settingsReminderEnabledDesc"),
            createActionElement: () =>
                buildSwitch("reminderEnabled", get(settingsStore).reminderEnabled)
        });
        setting.addItem({
            title: t("settingsSystemNotification"),
            description: t("settingsSystemNotificationDesc"),
            createActionElement: () =>
                buildSwitch("systemNotification", get(settingsStore).systemNotification)
        });
        setting.addItem({
            title: t("settingsInAppNotification"),
            description: t("settingsInAppNotificationDesc"),
            createActionElement: () =>
                buildSwitch("inAppNotification", get(settingsStore).inAppNotification)
        });
        setting.addItem({
            title: t("settingsNotificationPermission"),
            createActionElement: buildNotificationActions
        });
        setting.addItem({
            title: t("settingsPrivacy"),
            description: t("settingsPrivacyDesc"),
            createActionElement: buildPrivacyActions
        });
        let calendarSection: CalendarSectionView | null = null;
        setting.addItem({
            title: t("settingsCalendarGroup"),
            description: t("settingsCalendarDesc"),
            createActionElement: () => {
                calendarSection = buildCalendarSection(draft.calendar, {
                    openManager: () =>
                        this.openCalendarAccountsDialog(draft, () => calendarSection?.refresh()),
                    getSyncStatus: () => calendarSyncStatus(get(calendarStore))
                });
                return calendarSection.element;
            }
        });
        for (const item of buildCalendarOptionItems(draft.calendar)) {
            setting.addItem(item);
        }
        const exportItem = mobileExportSetting(isMobileFrontend(), t("export"));
        if (exportItem !== null) {
            setting.addItem({
                title: exportItem.title,
                description: exportItem.description,
                createActionElement: () => {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "b3-button b3-button--outline";
                    button.textContent = exportItem.actionLabel;
                    button.addEventListener("click", () => void this.openMobileExportDialog());
                    return button;
                }
            });
        }
        setting.addItem({
            title: "",
            description: t("settingsCalendarCredentialWarning")
        });

        this.setting = setting;
    }

    private openCalendarAccountsDialog(draft: Settings, refresh: () => void): void {
        const mobile = isMobileFrontend();
        const dialog = new Dialog({
            title: t("settingsCalendarAccountsTitle"),
            content: "",
            width: mobile ? "100vw" : "760px",
            height: mobile ? "100dvh" : "76vh",
            destroyCallback: () => refresh()
        });
        const container = dialog.element.querySelector(".b3-dialog__container");
        container?.classList.add("calendar-accounts-dialog");
        if (mobile) {
            container?.classList.add("is-mobile");
        }
        const header = dialog.element.querySelector(".b3-dialog__header");
        const body = dialog.element.querySelector(".b3-dialog__body");
        if (body === null) {
            dialog.destroy();
            return;
        }
        const handlers: CalendarAccountsHandlers = {
            connect: async (input) => {
                const temp = {
                    id: newAccountId(),
                    name: "test",
                    serverUrl: input.serverUrl,
                    username: input.username,
                    password: input.password,
                    enabled: true,
                    calendars: []
                };
                try {
                    const calendars = await listCalendars(temp);
                    return { ok: true as const, calendars };
                } catch (error) {
                    if (error instanceof CalDavError) {
                        return {
                            ok: false as const,
                            kind: error.kind,
                            status: error.status > 0 ? error.status : undefined
                        };
                    }
                    return { ok: false as const, kind: "network" };
                }
            },
            onSyncNow: async () => {
                await runCalendarSync("manual");
            },
            getSavedCalendar: () => get(settingsStore).calendar,
            getSyncStatus: () => calendarSyncStatus(get(calendarStore)),
            notify: (message) => showMessage(message, 4000),
            onTitle: (title) => {
                if (header !== null) {
                    header.textContent = title;
                }
            },
            onClose: () => dialog.destroy()
        };
        body.appendChild(buildCalendarAccountsPanel(draft.calendar, handlers).element);
    }

    /**
     * Mobile-only export entry: the settings button mounts the same export
     * dialog full-screen, backed by the shared runner. Tasks are refreshed
     * first so the range preview is current even when the board was never
     * opened on this device.
     */
    private async openMobileExportDialog(): Promise<void> {
        if (!isMobileFrontend()) {
            return;
        }
        const settings = get(settingsStore);
        if (settings.dailyNoteNotebook === "") {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }
        try {
            await refreshTasks(settings.dailyNoteNotebook);
        } catch (error) {
            console.error("[daily-todo] failed to refresh tasks for export", error);
        }

        const host = document.createElement("div");
        document.body.appendChild(host);
        let component: Record<string, any> | null = null;
        const close = (): void => {
            if (component !== null) {
                void unmount(component);
                component = null;
            }
            host.remove();
        };
        const runner = createExportRunner({
            getTasks: () => get(taskState).tasks,
            getToday: () => todayStr(),
            getPriorityLabels: () => get(settingsStore).priorityLabels,
            isMobile: () => true,
            close,
            confirmLarge: (title, text) =>
                new Promise((resolve) => {
                    confirm(title, text, () => resolve(true), () => resolve(false));
                })
        });
        component = mount(ExportDialog, {
            target: host,
            props: {
                open: true,
                tasks: get(taskState).tasks,
                today: todayStr(),
                mobile: true,
                onSubmit: (
                    options: ExportOptions,
                    hooks: {
                        signal: AbortSignal;
                        onProgress(progress: ExportProgress): void;
                    }
                ) => runner.submit(options, hooks),
                onPlan: (options: ExportOptions, signal: AbortSignal) =>
                    runner.plan(options, signal),
                onCancel: close
            }
        });
    }
}
