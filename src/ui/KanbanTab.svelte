<script lang="ts">
    import { onMount } from "svelte";
    import { get } from "svelte/store";
    import { confirm, openMobileFileById, openTab, showMessage } from "siyuan";
    import type { App } from "siyuan";
    import { getBlockRootId, setTaskMarker } from "@/api";
    import { t, tf } from "@/i18n";
    import { updatePendingAfterConclusion } from "@/model/calendar/apply";
    import { localDateTime } from "@/model/calendar/ical";
    import {
        addActionItem,
        convertActionItem,
        getMeetingSummary,
        readConclusionArea,
        readMeetingDetail,
        saveConclusion,
        type StoredMeeting
    } from "@/model/calendar/meetings";
    import { calendarScheduler, runCalendarSync } from "@/model/calendar/runtime";
    import { addDays, compareDates, isDateStr, todayStr } from "@/model/dates";
    import type { ExportOptions, ExportProgress } from "@/model/export";
    import type { ExportPlanSummary } from "@/model/exportPlan";
    import {
        addAutoLog,
        addLog,
        appendLogImages,
        deleteLogEntry,
        deleteLogImage,
        loadLogs,
        restoreLogEntry
    } from "@/model/logs";
    import type { LogEntry, LogSnapshot } from "@/model/logs";
    import {
        lockPrivacySession,
        locked,
        privacySession,
        resetPrivacySession
    } from "@/model/privacy";
    import { settingsStore } from "@/model/settings";
    import {
        createTask,
        deleteTask,
        detachTask,
        resolveCreatePrivate,
        saveTaskDescription,
        setTaskDates,
        setTaskPriority,
        setTaskPrivate,
        setTaskProgress,
        setTaskRemind,
        setTaskRemindAck,
        setTaskStatus,
        updateTaskTitle
    } from "@/model/taskActions";
    import type { CreateTaskInput } from "@/model/taskActions";
    import { reminderUnseen } from "@/model/reminders";
    import type { Priority, Task, TaskFilter, TaskStatus } from "@/model/tasks";
    import {
        initialUpdateState,
        truncateUpdateReason,
        type PluginUpdateController,
        type PluginUpdateState
    } from "@/model/pluginUpdate";
    import { nowStore } from "@/stores/nowStore";
    import {
        applyTask,
        refreshTasks,
        removeTask,
        scheduleRefresh,
        taskState
    } from "@/stores/taskStore";
    import {
        applyCalendarVisibility,
        calendarStore,
        EMPTY_CALENDAR_VIEW,
        loadWindowMeetings,
        type CalendarViewState
    } from "@/stores/calendarStore";
    import CreateTaskDialog from "@/ui/CreateTaskDialog.svelte";
    import { createExportRunner } from "@/ui/exportRunner";
    import MobileKanban from "@/ui/mobile/MobileKanban.svelte";
    import MobileMoveSheet from "@/ui/MobileMoveSheet.svelte";
    import ExportDialog from "@/ui/ExportDialog.svelte";
    import MeetingDetail from "@/ui/MeetingDetail.svelte";
    import MeetingHistoryPanel from "@/ui/MeetingHistoryPanel.svelte";
    import KanbanBoard from "@/ui/KanbanBoard.svelte";
    import TaskDetail from "@/ui/TaskDetail.svelte";
    import { requestUnlock, requestUnlockFromToolbar } from "@/ui/privacyDialogs";
    import { requestNotificationPermission } from "@/ui/notifications";

    const STATUS_LABEL_KEYS: Record<TaskStatus, string> = {
        todo: "columnTodo",
        doing: "columnDoing",
        done: "columnDone",
        cancelled: "columnCancelled"
    };

    let {
        app,
        onOpenSettings,
        mobile = false,
        onClose = () => undefined,
        update
    }: {
        app: App;
        onOpenSettings: () => void;
        /** Mobile frontend: render the full-screen mobile board instead of the desktop tab. */
        mobile?: boolean;
        onClose?(): void;
        /** Plugin update controller; omitted in tests, so the notice stays hidden. */
        update?: PluginUpdateController;
    } = $props();

    let settings = $state(get(settingsStore));
    let board = $state(get(taskState));
    let filter = $state<TaskFilter>({
        scope: "all",
        priority: "all",
        search: "",
        today: todayStr()
    });
    let dialogOpen = $state(false);
    let submitting = $state(false);
    let exportOpen = $state(false);
    let exporting = $state(false);
    let updateState = $state<PluginUpdateState>(initialUpdateState(""));

    $effect(() => {
        if (!update) {
            return;
        }
        return update.subscribe((value) => {
            updateState = value;
        });
    });

    /**
     * One click updates directly (no confirmation). The controller owns the
     * disabled/updating state and retry; this only reports the outcome toast.
     */
    /** Shows the success toast once for a marker left by a successful update. */
    function announceUpdateSuccess(): boolean {
        const version = update?.consumeSuccessNotice() ?? null;
        if (version === null) {
            return false;
        }
        showMessage(tf("updateSuccess", { version }), 5000);
        return true;
    }

    async function handlePluginUpdate(): Promise<void> {
        if (!update) {
            return;
        }
        const version = update.getState().latestVersion;
        const ok = await update.update();
        if (ok) {
            // The kernel reloads the plugin right after success; the reloaded
            // instance shows the success toast from the marker. If this old
            // instance is still alive after 1.5s and the marker was not
            // consumed yet, show it here once and clear the marker.
            const successTimer = setTimeout(() => announceUpdateSuccess(), 1500);
            void successTimer;
            return;
        }
        const state = update.getState();
        if (state.phase !== "failed") {
            return;
        }
        const reason = truncateUpdateReason(state.error);
        showMessage(
            reason === ""
                ? tf("updateFailedNoReason", { version })
                : tf("updateFailed", { version, reason }),
            6000,
            "error"
        );
    }

    let selectedTaskId = $state<string | null>(null);
    let logs = $state<LogEntry[]>([]);
    let logsLoading = $state(false);
    // Mirrors privacySession.unlocked (in-memory session, spec 1.6.0 §7.3).
    let privacyUnlocked = $state(get(privacySession).unlocked);
    // True while the toolbar 「🔒 解锁」 one-tap (OS prompt / dialog) is in flight (spec 1.7.0 §23.6.3).
    let unlockNowBusy = $state(false);

    let calendarState = $state<CalendarViewState>({
        ...EMPTY_CALENDAR_VIEW,
        meetings: [],
        pending: []
    });
    let meetingDetail = $state<StoredMeeting | null>(null);
    let moveSheetTaskId = $state<string | null>(null);
    let meetingConclusion = $state("");
    let meetingSource = $state("");
    let meetingDirty = $state(false);
    let historyOpen = $state(false);
    // Conclusion state saved from the detail, so the open history list
    // updates its badge immediately without re-reading the callout.
    let historyConclusionUpdates = $state<Record<string, boolean>>({});
    let taskDirty = $state(false);
    let taskMeetingLink = $state<{ title: string; date: string } | null>(null);

    // Load the source meeting for the task drawer's backlink.
    $effect(() => {
        const task = selectedTask;
        const meetingId = task?.meetingId ?? "";
        taskMeetingLink = null;
        if (task === null || meetingId === "") {
            return;
        }
        void getMeetingSummary(meetingId).then((summary) => {
            if (selectedTaskId === task.id) {
                taskMeetingLink = summary;
            }
        });
    });

    const calendarAccountNames = $derived(
        Object.fromEntries(settings.calendar.accounts.map((account) => [account.id, account.name]))
    );
    const calendarCalendarNames = $derived(
        Object.fromEntries(
            settings.calendar.accounts.flatMap((account) =>
                account.calendars.map((calendar) => [calendar.href, calendar.displayName])
            )
        )
    );

    const selectedTask = $derived(
        selectedTaskId === null
            ? null
            : board.tasks.find((task) => task.id === selectedTaskId) ?? null
    );

    // 1.7.0 §23.6.1: with the master switch on and at least one private task (done / cancelled /
    // recent-done included), the toolbar slot next to the settings gear switches between
    // 「🔒 解锁」 (locked) and 「🔓 已解锁 · 上锁」 (unlocked). No private tasks → neither shows.
    const hasPrivateTasks = $derived(
        settings.privacyEnabled && board.tasks.some((task) => task.private === true)
    );
    const showLockNow = $derived(hasPrivateTasks && privacyUnlocked);
    const showUnlockNow = $derived(hasPrivateTasks && !privacyUnlocked);

    const moveSheetTask = $derived(
        moveSheetTaskId === null
            ? null
            : board.tasks.find((task) => task.id === moveSheetTaskId) ?? null
    );

    onMount(() => {
        void update?.check();
        // After a kernel-driven plugin reload the previous instance may write
        // the success marker just after this instance mounts; check once now
        // and once more shortly after.
        if (!announceUpdateSuccess()) {
            const successNoticeTimer = setTimeout(() => announceUpdateSuccess(), 2000);
            void successNoticeTimer;
        }
        const unsubscribePrivacy = privacySession.subscribe((value) => {
            privacyUnlocked = value.unlocked;
        });
        const unsubscribeSettings = settingsStore.subscribe((value) => {
            const previousNotebook = settings.dailyNoteNotebook;
            settings = value;
            applyCalendarVisibility(value.calendar);
            if (value.dailyNoteNotebook !== previousNotebook) {
                // A task selected from another notebook must not stay open.
                closeDetail();
                closeHistory();
                // Empty notebook falls through to refreshTasks(""), which clears
                // the board; KanbanBoard shows the setup banner.
                void refreshTasks(value.dailyNoteNotebook);
            }
        });
        const unsubscribeTasks = taskState.subscribe((value) => {
            board = value;
        });
        const unsubscribeCalendar = calendarStore.subscribe((value) => {
            calendarState = value;
        });

        calendarScheduler.boardOpened();
        if (settings.dailyNoteNotebook) {
            void refreshTasks(settings.dailyNoteNotebook);
        } else {
            // The store outlives individual tabs; clear tasks left by a
            // previously configured notebook.
            void refreshTasks("");
        }

        return () => {
            unsubscribePrivacy();
            unsubscribeSettings();
            unsubscribeTasks();
            unsubscribeCalendar();
            clearLogsRetry();
            // Spec 1.6.0 §7.3 / AC-20: closing or refreshing the board panel (component unmount)
            // drops the in-memory unlock session — everything locks again.
            resetPrivacySession();
        };
    });

    /** Asks before dropping unsaved edits; `message` names what is at risk. */
    function confirmDiscardChanges(message: string): Promise<boolean> {
        return new Promise((resolve) => {
            confirm(
                t("meetingDiscardTitle", "放弃未保存的修改？"),
                message,
                () => resolve(true),
                () => resolve(false)
            );
        });
    }

    async function openMeeting(blockId: string): Promise<void> {
        // One drawer at a time: opening a meeting discards the task drawer
        // (unsaved edits follow the close semantics), including when the
        // request starts from the drawer's own meeting backlink.
        if (meetingDetail !== null && meetingDirty) {
            const discard = await confirmDiscardChanges(
                t("meetingDiscardMessage", "结论有未保存的修改，关闭后将丢失。")
            );
            if (!discard) {
                return;
            }
            meetingDirty = false;
        } else if (selectedTaskId !== null && taskDirty) {
            const discard = await confirmDiscardChanges(
                t("taskDiscardMessage", "描述或进展草稿尚未保存，关闭后将丢失。")
            );
            if (!discard) {
                return;
            }
            taskDirty = false;
        }
        closeDetail();
        const detail = await readMeetingDetail(blockId);
        if (detail === null) {
            return;
        }
        meetingConclusion = await readConclusionArea(blockId);
        const account = settings.calendar.accounts.find(
            (item) => item.id === detail.event.accountId
        );
        const calendar = account?.calendars.find(
            (item) => item.href === detail.event.calendarHref
        );
        meetingSource = [account?.name ?? "", calendar?.displayName ?? ""]
            .filter((part) => part !== "")
            .join(" · ");
        meetingDetail = detail;
    }

    function closeMeeting(): void {
        meetingDetail = null;
        meetingConclusion = "";
        meetingSource = "";
        meetingDirty = false;
    }

    function openHistory(): void {
        historyConclusionUpdates = {};
        historyOpen = true;
    }

    function closeHistory(): void {
        historyOpen = false;
        historyConclusionUpdates = {};
    }

    /** Blank-board click closes the meeting drawer unless edits are unsaved. */
    function handleBoardCloseMeeting(): void {
        if (meetingDetail !== null && meetingDirty) {
            void confirmDiscardChanges(
                t("meetingDiscardMessage", "结论有未保存的修改，关闭后将丢失。")
            ).then((discard) => {
                if (discard) {
                    closeMeeting();
                }
            });
            return;
        }
        closeMeeting();
    }

    /** Blank-board click closes the task drawer unless edits are unsaved. */
    function handleBoardCloseDetail(): void {
        if (selectedTaskId !== null && taskDirty) {
            void confirmDiscardChanges(
                t("taskDiscardMessage", "描述或进展草稿尚未保存，关闭后将丢失。")
            ).then((discard) => {
                if (discard) {
                    closeDetail();
                }
            });
            return;
        }
        closeDetail();
    }

    async function refreshCalendarMeetings(): Promise<void> {
        if (!settings.dailyNoteNotebook) {
            return;
        }
        const meetings = await loadWindowMeetings(
            settings.dailyNoteNotebook,
            todayStr(),
            settings.calendar
        );
        calendarStore.update((state) => ({ ...state, meetings }));
    }

    async function reloadMeeting(blockId: string): Promise<void> {
        const detail = await readMeetingDetail(blockId);
        meetingDetail = detail;
        if (detail !== null) {
            meetingConclusion = await readConclusionArea(blockId);
        }
        await refreshCalendarMeetings();
    }

    /** Saves the conclusion and resolves to the normalized read-back. */
    async function handleSaveConclusion(blockId: string, markdown: string): Promise<string> {
        await saveConclusion(blockId, markdown);
        await reloadMeeting(blockId);
        // The history list must reflect the save immediately instead of
        // waiting for the next full sync. The detail was just re-read, so its
        // hasConclusion tells us whether the entry still belongs there.
        const detail = meetingDetail;
        if (detail !== null && detail.blockId === blockId) {
            // Same clock as the board's meeting statuses (nowStore), so the
            // pending window stays consistent with the rendered day.
            const today = localDateTime(get(nowStore)).date;
            const since = addDays(today, -settings.calendar.backfillDays);
            calendarStore.update((state) => {
                const pending = updatePendingAfterConclusion(
                    state.pending,
                    detail,
                    today,
                    since
                );
                return { ...state, pending, pendingCount: pending.length };
            });
            historyConclusionUpdates = {
                ...historyConclusionUpdates,
                [detail.blockId]: detail.hasConclusion
            };
            return meetingConclusion;
        }
        return markdown;
    }

    async function handleAddAction(blockId: string, text: string): Promise<void> {
        await addActionItem(blockId, text);
        await reloadMeeting(blockId);
    }

    async function handleConvertAction(blockId: string, itemId: string): Promise<void> {
        const detail = meetingDetail ?? (await readMeetingDetail(blockId));
        const item = detail?.actionItems.find((action) => action.id === itemId);
        if (!detail || !item) {
            return;
        }
        await convertActionItem(
            blockId,
            itemId,
            item.text,
            detail.event.date,
            settings.defaultPriority
        );
        await reloadMeeting(blockId);
        if (settings.dailyNoteNotebook) {
            await refreshTasks(settings.dailyNoteNotebook);
            // The SQL index lags the new task's attributes; refresh again.
            scheduleRefresh(settings.dailyNoteNotebook, 3500);
        }
    }

    async function handleToggleActionTask(itemId: string, done: boolean): Promise<void> {
        await setTaskMarker(itemId, done ? "x" : " ");
        if (settings.dailyNoteNotebook) {
            await refreshTasks(settings.dailyNoteNotebook);
            scheduleRefresh(settings.dailyNoteNotebook, 3500);
        }
        if (meetingDetail !== null) {
            await reloadMeeting(meetingDetail.blockId);
        }
    }

    function handleOpenMeetingSource(): void {
        if (meetingDetail === null) {
            return;
        }
        if (mobile) {
            try {
                openMobileFileById(app, meetingDetail.docId, ["cb-get-focus"]);
            } catch (err) {
                showMessage(`${t("openSourceFailed")}: ${String(err)}`, 5000, "error");
            }
            return;
        }
        void openTab({
            app,
            doc: { id: meetingDetail.docId, action: ["cb-get-focus"] }
        }).catch((err) => {
            showMessage(`${t("openSourceFailed")}: ${String(err)}`, 5000, "error");
        });
    }

    function handleCalendarSyncNow(): void {
        void runCalendarSync("manual");
    }

    function handleFilterChange(patch: Partial<TaskFilter>): void {
        filter = { ...filter, ...patch };
    }

    function handleRefresh(): void {
        if (settings.dailyNoteNotebook) {
            void refreshTasks(settings.dailyNoteNotebook);
        }
        // The desktop refresh button also re-checks for a plugin update
        // (bypasses the 30-minute TTL, debounced for 30 seconds).
        void update?.checkForRefresh();
    }

    function handleCreate(): void {
        if (!settings.dailyNoteNotebook) {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }
        dialogOpen = true;
    }

    function handleExportOpen(): void {
        if (!settings.dailyNoteNotebook) {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }
        exportRunner.reset();
        exportOpen = true;
    }

    function closeExportDialog(): void {
        exportOpen = false;
        exportRunner.reset();
    }

    const exportRunner = createExportRunner({
        getTasks: () => board.tasks,
        getToday: () => filter.today,
        getPriorityLabels: () => settings.priorityLabels,
        isMobile: () => mobile,
        close: closeExportDialog,
        confirmLarge: (title, text) => confirmDialog(title, text)
    });

    function handleExportPlan(
        options: ExportOptions,
        signal: AbortSignal
    ): Promise<ExportPlanSummary> {
        return exportRunner.plan(options, signal);
    }

    function confirmDialog(title: string, text: string): Promise<boolean> {
        return new Promise((resolve) => {
            confirm(title, text, () => resolve(true), () => resolve(false));
        });
    }

    /**
     * Exports the selected tasks through the shared runner (md or zip, desktop
     * or mobile save path). The dialog stays open on failure or cancel so the
     * user can retry without reselecting options.
     */
    async function handleExportSubmit(
        options: ExportOptions,
        {
            signal,
            onProgress
        }: {
            signal: AbortSignal;
            onProgress(progress: ExportProgress): void;
        }
    ): Promise<boolean> {
        if (exporting) {
            return false;
        }
        exporting = true;
        try {
            return await exportRunner.submit(options, { signal, onProgress });
        } finally {
            exporting = false;
        }
    }

    async function handleCreateSubmit(input: CreateTaskInput): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        if (!notebook || submitting) {
            return;
        }
        submitting = true;
        try {
            // v1.7.3 (#68): the privacy master switch is enforced at the create entry — a
            // private mark is only written while the switch is on, never by the model itself.
            const created = await createTask(
                notebook,
                resolveCreatePrivate(input, settings.privacyEnabled)
            );
            applyTask(created, notebook);
            // SQL lags writes by 1.5-3s; reconcile after the index catches up.
            scheduleRefresh(notebook, 3500);
            dialogOpen = false;
        } catch (err) {
            // Nothing was applied optimistically, so the board stays consistent.
            showMessage(`${t("createFailed", "新建任务失败")}: ${String(err)}`, 5000, "error");
        } finally {
            submitting = false;
        }
    }

    function autoStatusLogText(from: TaskStatus, to: TaskStatus): string {
        return tf("autoLogStatus", {
            from: t(STATUS_LABEL_KEYS[from]),
            to: t(STATUS_LABEL_KEYS[to])
        });
    }

    function autoProgressLogText(from: number, to: number): string {
        return tf("autoLogProgress", { from, to });
    }

    /**
     * Appends an automatic progress entry after a mutation succeeded.
     *
     * A failed log write is reported but never rolls back the mutation: the
     * status/progress change already landed in the document. When the open
     * drawer shows the affected task its list is updated optimistically; the
     * lagging SQL index is reconciled later by `loadTaskLogs`.
     */
    async function appendAutoLog(task: Task, text: string): Promise<Task> {
        const notebook = settings.dailyNoteNotebook;
        if (!notebook) {
            return task;
        }
        try {
            const entry = await addAutoLog(task.id, text);
            const next = { ...task, logCount: task.logCount + 1 };
            applyTask(next, notebook);
            if (selectedTaskId === task.id) {
                logs = [...logs, entry];
            }
            return next;
        } catch (err) {
            showMessage(`${t("addLogFailed")}: ${String(err)}`, 5000, "error");
            return task;
        }
    }

    /**
     * Applies a status change and its automatic entry, returning the task
     * after the log count update (or null when the kernel write failed). The
     * return value lets the progress slider continue from the post-log task
     * instead of overwriting the incremented count.
     */
    async function applyStatusChange(
        task: Task,
        status: TaskStatus,
        notebook: string
    ): Promise<Task | null> {
        try {
            const updated = await setTaskStatus(task, status, notebook);
            if (updated.id !== task.id) {
                // An early start/complete moves the task and may rebuild it
                // under a new block id; drop the old optimistic entry.
                removeTask(task.id, notebook);
                if (selectedTaskId === task.id) {
                    repointDetail(updated.id);
                }
            }
            applyTask(updated, notebook);
            const withLog = await appendAutoLog(
                updated,
                autoStatusLogText(task.status, status)
            );
            scheduleRefresh(notebook, 3500);
            return withLog;
        } catch (err) {
            showMessage(`${t("statusChangeFailed", "更新任务状态失败")}: ${String(err)}`, 5000, "error");
            // Re-read from the kernel: the optimistic state was never applied,
            // so this only reconciles with any external change.
            void refreshTasks(notebook);
            return null;
        }
    }

    async function handleStatusChange(taskId: string, status: TaskStatus): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        const task = board.tasks.find((item) => item.id === taskId);
        if (!task || !notebook || task.status === status) {
            return;
        }
        await applyStatusChange(task, status, notebook);
    }

    /**
     * Undo for the archive-drag notice: restore the original dates first (a
     * future-dated completion moved the block to today), then the status.
     */
    async function handleUndoStatusChange(
        taskId: string,
        previousStatus: TaskStatus,
        previousStart: string,
        previousEnd: string,
        previousProgress: number
    ): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        const task = board.tasks.find((item) => item.id === taskId);
        if (!task || !notebook) {
            return;
        }
        try {
            let current = task;
            if (task.start !== previousStart || task.end !== previousEnd) {
                current = await setTaskDates(task, previousStart, previousEnd, notebook);
                if (current.id !== task.id) {
                    removeTask(task.id, notebook);
                    if (selectedTaskId === task.id) {
                        repointDetail(current.id);
                    }
                }
                applyTask(current, notebook);
            }
            const updated = await applyStatusChange(current, previousStatus, notebook);
            if (updated !== null) {
                // A completed task projects 100%; undo restores the original
                // progress so a 40% task does not return as a 100% "doing" task.
                const withProgress = await setTaskProgress(updated, previousProgress);
                applyTask(withProgress, notebook);
            }
        } catch (err) {
            showMessage(
                `${t("statusChangeFailed", "更新任务状态失败")}: ${String(err)}`,
                5000,
                "error"
            );
            void refreshTasks(notebook);
        }
    }

    function handleCancel(): void {
        dialogOpen = false;
    }

    function closeDetail(): void {
        selectedTaskId = null;
        taskDirty = false;
        logs = [];
        logsLoading = false;
        clearLogsRetry();
    }

    /** Delay matching the kernel's SQL index lag for freshly written blocks. */
    const LOGS_RETRY_DELAY_MS = 3500;
    let logsRetryTimer: ReturnType<typeof setTimeout> | null = null;

    function clearLogsRetry(): void {
        if (logsRetryTimer !== null) {
            clearTimeout(logsRetryTimer);
            logsRetryTimer = null;
        }
    }

    /**
     * Re-reads the open task's logs once after the SQL index lag window.
     *
     * Appending image blocks is followed by an immediate reload, but the kernel
     * indexes a new block ~1.5-3 s after the write; when that reload ran too
     * early the drawer keeps stale thumbnails and an old image count. One
     * delayed retry (not polling) reconciles it, and it is skipped once another
     * task — or no task — is open.
     */
    function scheduleLogsRetry(taskId: string): void {
        clearLogsRetry();
        logsRetryTimer = setTimeout(() => {
            logsRetryTimer = null;
            if (selectedTaskId !== taskId) {
                return;
            }
            void loadTaskLogs(taskId);
        }, LOGS_RETRY_DELAY_MS);
    }

    /**
     * Merges a SQL snapshot with local entries the lagging index has not
     * returned yet (optimistic adds and automatic entries). Local entries
     * keep their order after the snapshot.
     */
    function mergeLogs(entries: LogEntry[], current: LogEntry[]): LogEntry[] {
        const loadedIds = new Set(entries.map((entry) => entry.id));
        const pending = current.filter((entry) => !loadedIds.has(entry.id));
        return pending.length > 0 ? [...entries, ...pending] : entries;
    }

    async function loadTaskLogs(taskId: string): Promise<void> {
        try {
            const entries = await loadLogs(taskId);
            if (selectedTaskId === taskId) {
                logs = mergeLogs(entries, logs);
            }
        } catch (err) {
            if (selectedTaskId === taskId) {
                logs = [];
                showMessage(`${t("loadLogsFailed")}: ${String(err)}`, 5000, "error");
            }
        } finally {
            if (selectedTaskId === taskId) {
                logsLoading = false;
            }
        }
    }

    /**
     * Points the open drawer at a task that was rebuilt under a new block id.
     * The old log request may still be in flight; resetting `logsLoading`
     * before loading the new id keeps its stale guard from leaving the
     * remounted drawer stuck on the loading state.
     */
    function repointDetail(taskId: string): void {
        selectedTaskId = taskId;
        logs = [];
        logsLoading = true;
        void loadTaskLogs(taskId);
    }

    function handleOpenDetail(taskId: string): void {
        const task = board.tasks.find((item) => item.id === taskId);
        if (!task) {
            return;
        }
        // Spec 1.6.0 §7.1: a locked private task never opens its detail directly (and its logs
        // are not requested) — ask for the unlock first, then continue with the normal path
        // (unsaved-draft confirmations included).
        if (locked(task)) {
            void requestUnlock().then((ok) => {
                if (ok) {
                    handleOpenDetail(taskId);
                }
            });
            return;
        }
        if (meetingDetail !== null && meetingDirty) {
            void confirmDiscardChanges(
                t("meetingDiscardMessage", "结论有未保存的修改，关闭后将丢失。")
            ).then((discard) => {
                if (discard) {
                    meetingDirty = false;
                    openTaskDrawer(task);
                }
            });
            return;
        }
        if (selectedTaskId !== null && taskDirty) {
            void confirmDiscardChanges(
                t("taskDiscardMessage", "描述或进展草稿尚未保存，关闭后将丢失。")
            ).then((discard) => {
                if (discard) {
                    taskDirty = false;
                    openTaskDrawer(task);
                }
            });
            return;
        }
        openTaskDrawer(task);
    }

    /** 「🔓 已解锁 · 上锁」: locks everything again; a private task drawer closes (spec §7.3). */
    function handleLockNow(): void {
        lockPrivacySession();
        showMessage(t("privacyLockedToast"), 3000);
        if (selectedTask !== null && selectedTask.private === true) {
            closeDetail();
        }
    }

    /**
     * 「🔒 解锁」 one-tap (spec 1.7.0 §23.6.3): prompts the OS verifier when a binding is active
     * and available (unlocking on success without a dialog), otherwise opens the unlock dialog.
     * The button stays disabled until the attempt settles (single-flight, no stacked prompts).
     */
    function handleUnlockFromToolbar(): void {
        if (unlockNowBusy) {
            return;
        }
        unlockNowBusy = true;
        void requestUnlockFromToolbar().finally(() => {
            unlockNowBusy = false;
        });
    }

    /**
     * 「🔒 设为隐私任务」 (spec 1.7.0 §23.5.1 / AC-36): applies directly with no confirm dialog —
     * write custom-todo-private=1 → apply + toast; the security-boundary note lives in the
     * settings description / reset help / README instead of a per-action prompt.
     */
    function handleSetPrivate(): void {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || task.private === true || !notebook) {
            return;
        }
        void (async () => {
            try {
                const updated = await setTaskPrivate(task, true);
                applyTask(updated, notebook);
                scheduleRefresh(notebook, 3500);
                showMessage(t("privacyMarked"), 3000);
                // Locked session: the mark takes effect immediately — close the drawer so
                // the card turns into its locked skeleton.
                if (!get(privacySession).unlocked) {
                    closeDetail();
                }
            } catch (err) {
                showMessage(String(err), 5000, "error");
            }
        })();
    }

    /** 「取消隐私任务」 (spec §5): only offered while the private task is open (unlocked). */
    function handleUnsetPrivate(): void {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || task.private !== true || !notebook) {
            return;
        }
        confirm(t("privacyUnmarkTitle"), t("privacyUnmarkConfirm"), () => {
            void (async () => {
                try {
                    const updated = await setTaskPrivate(task, false);
                    applyTask(updated, notebook);
                    scheduleRefresh(notebook, 3500);
                    showMessage(t("privacyUnmarked"), 3000);
                } catch (err) {
                    showMessage(String(err), 5000, "error");
                }
            })();
        });
    }

    function openTaskDrawer(task: Task): void {
        // One drawer at a time: opening a task closes the meeting drawer.
        closeMeeting();
        taskDirty = false;
        selectedTaskId = task.id;
        logs = [];
        logsLoading = true;
        void loadTaskLogs(task.id);
        acknowledgeReminder(task);
    }

    /**
     * Opening the detail counts as reading the due reminder: remember the
     * current stamp so the card's bell disappears (the reminder itself and its
     * fired state are kept). Future reminders are untouched, so they still
     * bell when they come due.
     */
    function acknowledgeReminder(task: Task): void {
        const current = get(settingsStore);
        if (!current.reminderEnabled) {
            return;
        }
        if (!reminderUnseen(task, get(nowStore), current.reminderIconSince)) {
            return;
        }
        const stamp = task.remind;
        if (!stamp) {
            return;
        }
        void setTaskRemindAck(task.id, stamp)
            .then(() => applyTask({ ...task, remindAck: stamp }, current.dailyNoteNotebook))
            .catch((err) =>
                console.error("[daily-todo] failed to acknowledge reminder", task.id, err)
            );
    }

    async function handleSaveTitle(title: string): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        try {
            const updated = await updateTaskTitle(task, title);
            applyTask(updated, notebook);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("saveTitleFailed")}: ${String(err)}`, 5000, "error");
        }
    }

    /**
     * Persists the description and reports whether it was stored. The drawer
     * only advances its saved value on success, keeping a failed draft so the
     * next blur or button click retries it.
     */
    async function handleSaveDescription(text: string): Promise<string | false> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return false;
        }
        try {
            // Kernel failures are reported here; the task is not updated
            // optimistically, so the drawer keeps the failed draft.
            const updated = await saveTaskDescription(task, text);
            applyTask(updated, notebook);
            scheduleRefresh(notebook, 3500);
            return updated.description;
        } catch (err) {
            showMessage(
                `${t("updateDescriptionFailed", "更新任务描述失败")}: ${String(err)}`,
                5000,
                "error"
            );
            return false;
        }
    }

    /**
     * Persists a progress change and keeps the status in sync: 100% completes
     * the task, anything else means it is being worked on. The status change
     * runs first so a done task can be dragged back below 100% (the kernel
     * projects 100 for a done task's progress).
     */
    async function handleChangeProgress(progress: number): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        const nextStatus: TaskStatus = progress >= 100 ? "done" : "doing";
        try {
            let current = task;
            if (current.status !== nextStatus) {
                const updated = await applyStatusChange(
                    current,
                    nextStatus,
                    notebook
                );
                if (updated === null) {
                    return;
                }
                current = updated;
            }
            const updated = await setTaskProgress(current, progress);
            applyTask(updated, notebook);
            if (updated.progress !== current.progress) {
                await appendAutoLog(
                    updated,
                    autoProgressLogText(current.progress, updated.progress)
                );
            }
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(
                `${t("updateProgressFailed", "更新任务进度失败")}: ${String(err)}`,
                5000,
                "error"
            );
        }
    }

    function handleDetailStatusChange(status: TaskStatus): void {
        const task = selectedTask;
        if (task) {
            void handleStatusChange(task.id, status);
        }
    }

    async function handleChangeDates(start: string, end: string): Promise<void> {
        const task = selectedTask;
        if (!task) {
            return;
        }
        await changeTaskDates(task, start, end);
    }

    /** Date editing shared by the detail drawer and the mobile move sheet. */
    async function changeTaskDates(task: Task, start: string, end: string): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        if (!notebook) {
            return;
        }
        if (!isDateStr(start)) {
            showMessage(t("errorStartRequired", "请选择有效的开始日期"), 4000, "error");
            return;
        }
        if (end !== "" && (!isDateStr(end) || compareDates(end, start) < 0)) {
            showMessage(t("errorEndBeforeStart", "结束日期不能早于开始日期"), 4000, "error");
            return;
        }
        try {
            const updated = await setTaskDates(task, start, end, notebook);
            if (updated.id !== task.id) {
                // A moved-and-rebuilt task gets a new block id; drop the old
                // optimistic entry instead of showing the task twice.
                removeTask(task.id, notebook);
                if (selectedTaskId === task.id) {
                    repointDetail(updated.id);
                }
            }
            applyTask(updated, notebook);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("updateDatesFailed")}: ${String(err)}`, 5000, "error");
        }
    }

    function handleLongPressTask(taskId: string): void {
        moveSheetTaskId = taskId;
    }

    function handleSheetSelectStatus(taskId: string, status: TaskStatus): void {
        moveSheetTaskId = null;
        void handleStatusChange(taskId, status);
    }

    async function handleSheetChangeDates(
        taskId: string,
        start: string,
        end: string
    ): Promise<void> {
        const task = board.tasks.find((item) => item.id === taskId) ?? null;
        moveSheetTaskId = null;
        if (task === null) {
            return;
        }
        await changeTaskDates(task, start, end);
    }

    function handleToggleDone(taskId: string, done: boolean): void {
        void handleStatusChange(taskId, done ? "done" : "todo");
    }

    /** Persists the one-shot reminder stamp (`""` clears it). */
    async function handleChangeRemind(remind: string): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        try {
            await setTaskRemind(task.id, remind);
            applyTask(
                {
                    ...task,
                    remind: remind === "" ? undefined : remind,
                    remindSent: remind === "" ? undefined : false
                },
                notebook
            );
            scheduleRefresh(notebook, 3500);
            // First reminder: ask for system-notification permission now.
            if (remind !== "" && get(settingsStore).systemNotification) {
                void requestNotificationPermission().then((state) => {
                    if (state === "denied") {
                        showMessage(t("notificationDeniedHint"), 6000, "error");
                    }
                });
            }
        } catch (err) {
            showMessage(
                `${t("updateRemindFailed", "更新提醒失败")}: ${String(err)}`,
                5000,
                "error"
            );
        }
    }

    async function handleChangePriority(priority: Priority): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        try {
            const updated = await setTaskPriority(task, priority);
            applyTask(updated, notebook);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("updatePriorityFailed")}: ${String(err)}`, 5000, "error");
        }
    }

    async function handleAddLog(markdown: string): Promise<boolean> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return false;
        }
        let entry: LogEntry;
        try {
            entry = await addLog(task.id, markdown);
            applyTask({ ...task, logCount: task.logCount + 1 }, notebook);
            if (selectedTaskId === task.id) {
                logs = [...logs, entry];
            }
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("addLogFailed")}: ${String(err)}`, 5000, "error");
            return false;
        }
        try {
            // SQL lags the write; keep the optimistic entry when the re-read
            // does not include it yet.
            const fresh = await loadLogs(task.id);
            if (selectedTaskId === task.id) {
                logs = mergeLogs(fresh, logs);
            }
        } catch (err) {
            // The write succeeded; keep the optimistic entry and let the next
            // open reload the persisted timeline.
            console.error("[daily-todo] failed to reload progress logs", err);
        }
        return true;
    }

    /** Appends images to an existing log entry and refreshes the drawer. */
    async function handleAddLogImages(log: LogEntry, assets: string[]): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        const previousID = log.images?.at(-1)?.id ?? log.id;
        try {
            await appendLogImages(task.id, log.id, assets, previousID);
            // The re-read below may run before the SQL index sees the new
            // image blocks; one delayed retry picks them up when it has.
            scheduleLogsRetry(task.id);
            const fresh = await loadLogs(task.id);
            if (selectedTaskId === task.id) {
                logs = mergeLogs(fresh, logs);
            }
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("imageUploadError")}: ${String(err)}`, 5000, "error");
        }
    }

    /** Deletes a log entry (and its images) and drops it from the drawer. */
    async function handleDeleteLog(log: LogEntry): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        try {
            await deleteLogEntry(log);
            if (selectedTaskId === task.id) {
                logs = logs.filter((entry) => entry.id !== log.id);
            }
            applyTask({ ...task, logCount: Math.max(0, task.logCount - 1) }, notebook);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("logDeleteFailed", "删除进展失败")}: ${String(err)}`, 5000, "error");
        }
    }

    /** Removes one image block from a log entry. */
    async function handleDeleteLogImage(log: LogEntry, imageId: string): Promise<void> {
        const task = selectedTask;
        if (!task) {
            return;
        }
        try {
            await deleteLogImage(imageId);
            if (selectedTaskId === task.id) {
                logs = logs.map((entry) =>
                    entry.id === log.id
                        ? {
                              ...entry,
                              images: (entry.images ?? []).filter(
                                  (image) => image.id !== imageId
                              )
                          }
                        : entry
                );
            }
        } catch (err) {
            showMessage(`${t("imageUploadError")}: ${String(err)}`, 5000, "error");
        }
    }

    /** Recreates a deleted log entry (undo) and re-adds it to the drawer. */
    async function handleRestoreLog(snapshot: LogSnapshot): Promise<void> {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        try {
            const entry = await restoreLogEntry(task.id, snapshot);
            if (selectedTaskId === task.id) {
                logs = [...logs, entry];
            }
            applyTask({ ...task, logCount: task.logCount + 1 }, notebook);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("addLogFailed")}: ${String(err)}`, 5000, "error");
        }
    }

    /**
     * Opens the task's source daily note and focuses the task block. Shared by
     * the detail drawer and the board's card double-click.
     */
    function openSource(taskId: string): void {
        const task = board.tasks.find((item) => item.id === taskId);
        if (!task) {
            return;
        }
        if (mobile) {
            openSourceMobile(task.id);
            return;
        }
        void openTab({ app, doc: { id: task.id, action: ["cb-get-focus"] } }).catch((err) => {
            showMessage(`${t("openSourceFailed")}: ${String(err)}`, 5000, "error");
        });
    }

    /**
     * The mobile app has no custom tabs and replaces `openTab` with a no-op.
     * Documents are opened by root id; the task block id is resolved first,
     * falling back to the block id when the query returns nothing.
     */
    function openSourceMobile(taskId: string): void {
        void (async () => {
            let rootId = taskId;
            try {
                const resolved = await getBlockRootId(taskId);
                if (resolved !== "") {
                    rootId = resolved;
                }
            } catch {
                // Fall back to the block id: the app opens its document.
            }
            try {
                openMobileFileById(app, rootId, ["cb-get-focus"]);
            } catch (err) {
                showMessage(`${t("openSourceFailed")}: ${String(err)}`, 5000, "error");
            }
        })();
    }

    function handleOpenSource(): void {
        const task = selectedTask;
        if (!task) {
            return;
        }
        openSource(task.id);
    }

    function handleDetach(): void {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        confirm(t("detach"), t("confirmDetach"), () => {
            void (async () => {
                try {
                    await detachTask(task.id);
                    removeTask(task.id, notebook);
                    closeDetail();
                    scheduleRefresh(notebook, 3500);
                } catch (err) {
                    showMessage(`${t("detachFailed")}: ${String(err)}`, 5000, "error");
                }
            })();
        });
    }

    function handleDelete(): void {
        const task = selectedTask;
        const notebook = settings.dailyNoteNotebook;
        if (!task || !notebook) {
            return;
        }
        confirm(t("delete"), t("confirmDelete"), () => {
            void (async () => {
                try {
                    await deleteTask(task.id);
                    removeTask(task.id, notebook);
                    closeDetail();
                    scheduleRefresh(notebook, 3500);
                } catch (err) {
                    showMessage(`${t("deleteFailed")}: ${String(err)}`, 5000, "error");
                }
            })();
        });
    }
</script>

{#if mobile}
    <MobileKanban
        tasks={board.tasks}
        {filter}
        loading={board.loading}
        error={settings.dailyNoteNotebook ? board.error : ""}
        notebookConfigured={!!settings.dailyNoteNotebook}
        calendarVisible={calendarState.visible}
        meetings={calendarState.meetings}
        calendarPending={calendarState.pending}
        calendarSyncing={calendarState.syncing}
        calendarFailedAccountIds={calendarState.failedAccountIds}
        calendarAccountCount={calendarState.accountCount}
        calendarLastSyncAt={calendarState.lastSyncAt}
        calendarAccountNames={calendarAccountNames}
        calendarCalendarNames={calendarCalendarNames}
        calendarForwardDays={calendarState.forwardDays}
        onClose={onClose}
        onOpenSettings={onOpenSettings}
        onOpenDetail={handleOpenDetail}
        onOpenMeeting={(blockId) => void openMeeting(blockId)}
        onOpenHistory={openHistory}
        onCreate={handleCreate}
        onToggleDone={handleToggleDone}
        onLongPress={handleLongPressTask}
        onSyncNow={handleCalendarSyncNow}
        onFixAccounts={onOpenSettings}
        onRefresh={handleRefresh}
        updateState={update ? updateState : undefined}
        onUpdatePlugin={handlePluginUpdate}
        {showLockNow}
        onLockNow={handleLockNow}
        {showUnlockNow}
        onUnlockNow={handleUnlockFromToolbar}
        {unlockNowBusy}
    />
{:else}
    <KanbanBoard
        tasks={board.tasks}
        {filter}
        loading={board.loading}
        error={settings.dailyNoteNotebook ? board.error : ""}
        notebookConfigured={!!settings.dailyNoteNotebook}
        onFilterChange={handleFilterChange}
        onCreate={handleCreate}
        onOpenDetail={handleOpenDetail}
        onCloseDetail={handleBoardCloseDetail}
        onCloseMeeting={handleBoardCloseMeeting}
        onOpenSource={openSource}
        onStatusChange={handleStatusChange}
        onUndoStatusChange={(taskId, status, start, end, progress) =>
            void handleUndoStatusChange(taskId, status, start, end, progress)}
        onRefresh={handleRefresh}
        onExport={handleExportOpen}
        onOpenSettings={onOpenSettings}
        meetings={calendarState.meetings}
        calendarVisible={calendarState.visible}
        calendarPending={calendarState.pending}
        calendarSyncing={calendarState.syncing}
        calendarFailedAccountIds={calendarState.failedAccountIds}
        calendarAccountCount={calendarState.accountCount}
        calendarLastSyncAt={calendarState.lastSyncAt}
        calendarAccountNames={calendarAccountNames}
        calendarCalendarNames={calendarCalendarNames}
        calendarForwardDays={calendarState.forwardDays}
        onOpenMeeting={(blockId) => void openMeeting(blockId)}
        onOpenHistory={openHistory}
        onSyncNow={handleCalendarSyncNow}
        onFixAccounts={onOpenSettings}
        updateState={update ? updateState : undefined}
        onUpdatePlugin={handlePluginUpdate}
        {showLockNow}
        onLockNow={handleLockNow}
        {showUnlockNow}
        onUnlockNow={handleUnlockFromToolbar}
        {unlockNowBusy}
    />
{/if}

<MeetingHistoryPanel
    open={historyOpen}
    notebook={settings.dailyNoteNotebook}
    calendar={settings.calendar}
    detailOpen={meetingDetail !== null}
    conclusionUpdates={historyConclusionUpdates}
    onClose={closeHistory}
    onOpenMeeting={(blockId) => void openMeeting(blockId)}
    {mobile}
/>

<MeetingDetail
    open={meetingDetail !== null}
    meeting={meetingDetail}
    conclusion={meetingConclusion}
    sourceLabel={meetingSource}
    onClose={closeMeeting}
    onSaveConclusion={handleSaveConclusion}
    onAddAction={handleAddAction}
    onConvertAction={handleConvertAction}
    onToggleActionTask={handleToggleActionTask}
    onOpenSource={handleOpenMeetingSource}
    onDirtyChange={(dirty) => (meetingDirty = dirty)}
    mobile={mobile}
/>

{#if selectedTask}
    <!-- Keyed by id (R20): switching tasks remounts the drawer and clears any
         progress draft typed for the previous task. -->
    {#key selectedTask.id}
        <TaskDetail
            task={selectedTask}
            {logs}
            {logsLoading}
            mobile={mobile}
            meetingLink={taskMeetingLink}
            onOpenMeeting={() => {
                if (selectedTask?.meetingId) {
                    void openMeeting(selectedTask.meetingId);
                }
            }}
            onClose={closeDetail}
            onSaveTitle={(title) => void handleSaveTitle(title)}
            onSaveDescription={handleSaveDescription}
            onDirtyChange={(dirty) => (taskDirty = dirty)}
            onChangeStatus={handleDetailStatusChange}
            onChangeDates={(start, end) => void handleChangeDates(start, end)}
            onChangePriority={(priority) => void handleChangePriority(priority)}
            onChangeProgress={(progress) => void handleChangeProgress(progress)}
            onChangeRemind={(remind) => void handleChangeRemind(remind)}
            onAddLog={(markdown) => handleAddLog(markdown)}
            onAddLogImages={(log, assets) => void handleAddLogImages(log, assets)}
            onDeleteLog={(log) => void handleDeleteLog(log)}
            onDeleteLogImage={(log, imageId) => void handleDeleteLogImage(log, imageId)}
            onRestoreLog={(snapshot) => void handleRestoreLog(snapshot)}
            onOpenSource={handleOpenSource}
            onDetach={handleDetach}
            onDelete={handleDelete}
            onSetPrivate={handleSetPrivate}
            onUnsetPrivate={handleUnsetPrivate}
        />
    {/key}
{/if}

<CreateTaskDialog
    open={dialogOpen}
    today={todayStr()}
    defaultPriority={settings.defaultPriority}
    onSubmit={handleCreateSubmit}
    onCancel={handleCancel}
    mobile={mobile}
/>

<ExportDialog
    open={exportOpen}
    tasks={board.tasks}
    today={filter.today}
    onSubmit={handleExportSubmit}
    onPlan={handleExportPlan}
    onCancel={closeExportDialog}
    mobile={mobile}
/>

{#if mobile}
    <MobileMoveSheet
        open={moveSheetTask !== null}
        task={moveSheetTask}
        onSelectStatus={handleSheetSelectStatus}
        onChangeDates={(taskId, start, end) =>
            void handleSheetChangeDates(taskId, start, end)}
        onCancel={() => {
            moveSheetTaskId = null;
        }}
    />
{/if}
