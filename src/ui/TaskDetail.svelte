<script lang="ts">
    import { onDestroy, untrack } from "svelte";
    import { confirm, showMessage } from "siyuan";
    import { uploadAsset } from "@/api";
    import { formatPriorityLabel, t, tf } from "@/i18n";
    import { formatImageSize, imageAssetUrl, validateImageFile } from "@/model/images";
    import { logSnapshot } from "@/model/logs";
    import type { LogEntry, LogSnapshot } from "@/model/logs";
    import { settingsStore } from "@/model/settings";
    import type { Priority, Task, TaskStatus } from "@/model/tasks";
    import DateField from "@/ui/DateField.svelte";
    import ImageLightbox from "@/ui/ImageLightbox.svelte";
    import MarkdownEditor from "@/ui/MarkdownEditor.svelte";

    let {
        task,
        logs,
        logsLoading,
        onClose,
        onSaveTitle,
        onSaveDescription,
        onChangeStatus,
        onChangeDates,
        onChangePriority,
        onChangeProgress,
        onChangeRemind = () => {},
        onAddLog,
        onAddLogImages = () => {},
        onDeleteLog = () => {},
        onDeleteLogImage = () => {},
        onRestoreLog = () => {},
        onOpenSource,
        onDetach,
        onDelete,
        onSetPrivate = () => {},
        onUnsetPrivate = () => {},
        meetingLink = null,
        onOpenMeeting = () => {},
        onDirtyChange = () => {},
        mobile = false
    }: {
        task: Task;
        logs: LogEntry[];
        logsLoading: boolean;
        onClose(): void;
        onSaveTitle(title: string): void;
        /** Saves the description; resolves to the normalized read-back, or false on failure. */
        onSaveDescription(
            text: string
        ): Promise<string | false | void> | string | false | void;
        onChangeStatus(status: TaskStatus): void;
        onChangeDates(start: string, end: string): void;
        onChangePriority(priority: Priority): void;
        onChangeProgress(progress: number): void;
        /** Sets an existing reminder stamp, or clears it with "". */
        onChangeRemind?(remind: string): void;
        /** Appends a rich progress entry; resolves to false on failure. */
        onAddLog(markdown: string): Promise<boolean | void> | boolean | void;
        /** Appends images to an existing legacy progress entry. */
        onAddLogImages?(log: LogEntry, assets: string[]): void;
        onDeleteLog?(log: LogEntry): void;
        onDeleteLogImage?(log: LogEntry, imageId: string): void;
        /** Recreates a deleted progress entry (undo). */
        onRestoreLog?(snapshot: LogSnapshot): void;
        onOpenSource(): void;
        onDetach(): void;
        onDelete(): void;
        /** 「🔒 设为隐私任务」 (spec 1.6.0 §5): the container confirms and writes the mark. */
        onSetPrivate?(): void;
        /** 「取消隐私任务」 (spec 1.6.0 §5): offered for an open private task (unlocked session). */
        onUnsetPrivate?(): void;
        /** Meeting this task was converted from, when any. */
        meetingLink?: { title: string; date: string } | null;
        onOpenMeeting?(): void;
        /** Reports whether the description or progress draft has unsaved edits. */
        onDirtyChange?(dirty: boolean): void;
        /** Full-screen page on the mobile frontend. */
        mobile?: boolean;
    } = $props();

    // Editable copies of the task fields. The container owns persistence: it
    // applies each callback and passes the updated task back, so these mirror
    // the props whenever the task changes (including a task swap).
    // `untrack` is intentional: these capture the initial values once, and
    // the effect below keeps them in sync with later prop updates.
    let title = $state(untrack(() => task.title));
    let descriptionDraft = $state(untrack(() => task.description));
    let start = $state(untrack(() => task.start));
    let end = $state(untrack(() => task.end));
    let status = $state(untrack(() => task.status));
    let priority = $state(untrack(() => task.priority));
    let progress = $state(untrack(() => task.progress));
    let remind = $state(untrack(() => task.remind ?? ""));
    let customRemindMode = $state(false);
    let logDraft = $state("");
    let logEditorKey = $state(0);
    let logSubmitting = $state(false);
    let showAllLogs = $state(false);
    let sortOrder = $state<"desc" | "asc">("desc");

    // The values the latest saves submitted; used to skip duplicate saves and
    // to detect external updates without clobbering an unsaved draft. These are
    // reactive: the dirty derivations must recompute when a save advances the
    // baseline even if the draft string itself did not change (e.g. the
    // read-back equals the draft after Markdown normalization).
    let savedTitle = $state(untrack(() => task.title));
    let savedDescription = $state(untrack(() => task.description));
    // Last prop values seen by the sync effect. A prop change that merely
    // catches up with our own save is not an external edit.
    let seenTitle = untrack(() => task.title);
    let seenDescription = untrack(() => task.description);
    let savingDescription = $state(false);
    let descriptionSavedFlash = $state(false);
    let descriptionSavedTimer: ReturnType<typeof setTimeout> | null = null;
    let descriptionUpload = $state({ uploading: 0, failed: 0 });
    let logUpload = $state({ uploading: 0, failed: 0 });
    let shownTaskId = untrack(() => task.id);

    const descriptionDirty = $derived(descriptionDraft !== savedDescription);
    const dirty = $derived(descriptionDirty || logDraft.trim() !== "");

    function clearDescriptionSavedTimer(): void {
        if (descriptionSavedTimer !== null) {
            clearTimeout(descriptionSavedTimer);
            descriptionSavedTimer = null;
        }
    }

    onDestroy(clearDescriptionSavedTimer);

    $effect(() => {
        const taskChanged = task.id !== shownTaskId;
        start = task.start;
        end = task.end;
        status = task.status;
        priority = task.priority;
        progress = task.progress;
        remind = task.remind ?? "";
        if (taskChanged) {
            customRemindMode = false;
        }
        // A different task always resets the editable copies, even when the
        // two tasks happen to share text; otherwise only an externally updated
        // value replaces the local copy, so an unsaved draft survives.
        if (taskChanged) {
            title = task.title;
            savedTitle = task.title;
            seenTitle = task.title;
        } else if (task.title !== seenTitle) {
            seenTitle = task.title;
            if (task.title !== savedTitle) {
                title = task.title;
                savedTitle = task.title;
            }
        }
        if (taskChanged) {
            descriptionDraft = task.description;
            savedDescription = task.description;
            seenDescription = task.description;
        } else if (task.description !== seenDescription) {
            seenDescription = task.description;
            if (task.description !== savedDescription) {
                descriptionDraft = task.description;
                savedDescription = task.description;
            }
        }
        if (taskChanged) {
            showAllLogs = false;
            sortOrder = "desc";
            shownTaskId = task.id;
            descriptionSavedFlash = false;
            clearDescriptionSavedTimer();
        }
    });

    $effect(() => {
        onDirtyChange(dirty);
    });

    // Completion is binary: the stored progress is 100 for done tasks, and the
    // slider reports 100 even if a stale prop still carries another value.
    const shownProgress = $derived(status === "done" ? 100 : progress);

    // Automatic entries are hidden by default; expanding shows the full
    // timeline. Progress is stored oldest-first and displayed newest-first.
    const autoLogCount = $derived(logs.filter((log) => log.auto === true).length);
    const visibleLogs = $derived(
        showAllLogs ? logs : logs.filter((log) => log.auto !== true)
    );
    const orderedLogs = $derived(
        sortOrder === "desc" ? [...visibleLogs].reverse() : visibleLogs
    );

    const finished = $derived(status === "done" || status === "cancelled");
    const priorities: ReadonlyArray<Priority> = ["0", "1", "2"];

    // --- 图片、撤销与旧进展灯箱（描述/进展编辑器内部负责上传与缩略图） ---
    let undoNotice = $state<null | { message: string; action: () => void }>(null);
    let undoTimer: ReturnType<typeof setTimeout> | null = null;
    let logFileInput = $state<HTMLInputElement | undefined>(undefined);
    let pendingLogTarget = $state<LogEntry | null>(null);
    let lightbox = $state<null | {
        images: { asset: string; alt?: string }[];
        index: number;
        sourceLabel: string;
        canDelete: boolean;
        log?: LogEntry;
    }>(null);

    function imageErrorMessage(key: "imageTypeError" | "imageSizeError", file: File): string {
        if (key === "imageSizeError") {
            return tf("imageSizeError", { size: formatImageSize(file.size) });
        }
        return t("imageTypeError", "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。");
    }

    function showUndo(message: string, action: () => void): void {
        undoNotice = { message, action };
        if (undoTimer !== null) {
            clearTimeout(undoTimer);
        }
        undoTimer = setTimeout(() => {
            undoNotice = null;
            undoTimer = null;
        }, 5000);
    }

    function runUndo(): void {
        const notice = undoNotice;
        undoNotice = null;
        if (undoTimer !== null) {
            clearTimeout(undoTimer);
            undoTimer = null;
        }
        notice?.action();
    }

    function pickLogImageFor(log: LogEntry): void {
        pendingLogTarget = log;
        logFileInput?.click();
    }

    /** Adds images to a legacy progress entry picked from its own button. */
    async function handleLogFileChange(event: Event): Promise<void> {
        const input = event.currentTarget as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = "";
        const target = pendingLogTarget;
        pendingLogTarget = null;
        if (target === null) {
            return;
        }
        for (const file of files) {
            const invalid = validateImageFile(file);
            if (invalid !== null) {
                showMessage(imageErrorMessage(invalid, file), 5000, "error");
                continue;
            }
            try {
                const asset = await uploadAsset(file);
                onAddLogImages(target, [asset]);
            } catch {
                showMessage(
                    t("imageUploadError", "图片上传失败，请检查网络后重试。"),
                    5000,
                    "error"
                );
            }
        }
    }

    function deleteLogEntryWithUndo(log: LogEntry): void {
        const snapshot = logSnapshot(log);
        const remove = (): void => {
            onDeleteLog(log);
            showUndo(t("logDeleted", "已删除进展"), () => {
                onRestoreLog(snapshot);
            });
        };
        const count = log.images?.length ?? 0;
        if (count > 0) {
            confirm(
                t("logDeleteTitle", "删除进展"),
                tf("logDeleteWithImages", { count }),
                remove
            );
            return;
        }
        remove();
    }

    function deleteLogImageWithUndo(
        log: LogEntry,
        image: { id: string; asset: string }
    ): void {
        onDeleteLogImage(log, image.id);
        showUndo(t("imageDeleted", "已删除图片"), () => {
            onAddLogImages(log, [image.asset]);
        });
    }

    function openLogLightbox(log: LogEntry, index: number): void {
        lightbox = {
            images: (log.images ?? []).map((image) => ({
                asset: image.asset,
                alt: t("logImageAlt", "进展图片")
            })),
            index,
            sourceLabel: log.content,
            canDelete: !finished,
            log
        };
    }

    function handleLightboxDelete(index: number): void {
        const state = lightbox;
        if (state === null) {
            return;
        }
        const record = state.log?.images?.[index];
        if (state.log && record) {
            deleteLogImageWithUndo(state.log, record);
        }
        // The log's image list is owned by the container; close and let the
        // refreshed props drive the next open.
        lightbox = null;
    }

    function requestClose(): void {
        if (!dirty) {
            onClose();
            return;
        }
        confirm(
            t("meetingDiscardTitle", "放弃未保存的修改？"),
            t("taskDiscardMessage", "描述或进展草稿尚未保存，关闭后将丢失。"),
            () => {
                descriptionDraft = savedDescription;
                logDraft = "";
                onClose();
            }
        );
    }

    // --- 提醒（v1.3.2）：一次性绝对时间，不依赖结束日期 -------------------
    const remindSent = $derived(task.remindSent === true);
    // Only finished tasks close reminders; no end date is required.
    const remindDisabled = $derived(finished);
    const startFloor = $derived(`${start} 00:00`);
    const dueStamp = $derived(end === "" ? "" : `${end} 09:00`);
    const dayBeforeStamp = $derived(
        end === "" ? "" : `${shiftDate(end, -1)} 09:00`
    );
    const dueAvailable = $derived(dueStamp !== "" && dueStamp >= startFloor);
    const dayBeforeAvailable = $derived(
        dayBeforeStamp !== "" && dayBeforeStamp >= startFloor
    );

    let remindOption = $derived(
        customRemindMode
            ? "custom"
            : remind === ""
              ? "none"
              : remind === dueStamp
                ? "due"
                : remind === dayBeforeStamp
                  ? "dayBefore"
                  : "custom"
    );
    let remindError = $state("");
    let customDraft = $state("");

    function shiftDate(date: string, days: number): string {
        const parsed = new Date(`${date}T00:00:00`);
        parsed.setDate(parsed.getDate() + days);
        const month = String(parsed.getMonth() + 1).padStart(2, "0");
        const day = String(parsed.getDate()).padStart(2, "0");
        return `${parsed.getFullYear()}-${month}-${day}`;
    }

    function defaultCustomStamp(): string {
        return `${start} 09:00`;
    }

    function handleRemindOptionChange(event: Event): void {
        const value = (event.currentTarget as HTMLSelectElement).value;
        remindError = "";
        if (value === "custom") {
            customRemindMode = true;
            customDraft =
                remind !== ""
                    ? remind.replace(" ", "T").slice(0, 16)
                    : defaultCustomStamp().replace(" ", "T");
            return;
        }
        customRemindMode = false;
        if (value === "none") {
            remind = "";
            onChangeRemind?.("");
            return;
        }
        const stamp = value === "due" ? dueStamp : dayBeforeStamp;
        if (stamp < startFloor) {
            remindError = t("reminderBeforeStart", "提醒时间不能早于开始日期");
            return;
        }
        remind = stamp;
        onChangeRemind?.(stamp);
    }

    // v1.7.4 (#69): the custom reminder is a calendar date field + a native time field.
    function commitCustomRemind(date: string, time: string): void {
        customDraft = `${date}T${time}`;
        const stamp = `${date} ${time}`;
        if (stamp < startFloor) {
            remindError = t("reminderBeforeStart", "提醒时间不能早于开始日期");
            return;
        }
        remindError = "";
        remind = stamp;
        onChangeRemind?.(stamp);
    }

    function handleCustomRemindDateChange(event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        if (value === "") {
            return;
        }
        commitCustomRemind(value, customRemindTime());
    }

    function handleCustomRemindTimeChange(event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        if (value === "") {
            return;
        }
        commitCustomRemind(customRemindDate(), value);
    }

    function customRemindValue(): string {
        if (customDraft !== "") {
            return customDraft;
        }
        if (remind !== "") {
            return remind.replace(" ", "T").slice(0, 16);
        }
        return defaultCustomStamp().replace(" ", "T");
    }

    function customRemindDate(): string {
        return customRemindValue().slice(0, 10);
    }

    function customRemindTime(): string {
        return customRemindValue().slice(11, 16) || "09:00";
    }
    const statuses: ReadonlyArray<{ value: TaskStatus; labelKey: string }> = [
        { value: "todo", labelKey: "columnTodo" },
        { value: "doing", labelKey: "columnDoing" },
        { value: "done", labelKey: "columnDone" },
        { value: "cancelled", labelKey: "columnCancelled" }
    ];

    function saveTitle(): void {
        const next = title.trim();
        if (next === "" || next === savedTitle) {
            return;
        }
        title = next;
        savedTitle = next;
        onSaveTitle(next);
    }

    // The description is saved explicitly with the same semantics as the
    // meeting conclusion: dirty = draft ≠ saved baseline; success replaces
    // the draft with the normalized read-back and flashes "saved"; failure
    // keeps the draft; pending or failed uploads block the save.
    async function saveDescription(): Promise<void> {
        if (savingDescription || finished) {
            return;
        }
        if (descriptionUpload.uploading > 0) {
            showMessage(
                t("markdownImagesUploadingSave", "图片还在上传，稍等一下再保存。"),
                5000,
                "error"
            );
            return;
        }
        if (descriptionUpload.failed > 0) {
            showMessage(
                t("markdownImagesFailedSave", "有图片上传失败，先重试或移除再保存。"),
                5000,
                "error"
            );
            return;
        }
        if (descriptionDraft === savedDescription) {
            return;
        }
        savingDescription = true;
        descriptionSavedFlash = false;
        clearDescriptionSavedTimer();
        try {
            const result = await onSaveDescription(descriptionDraft);
            if (result === false) {
                return;
            }
            const readback = typeof result === "string" ? result : descriptionDraft;
            descriptionDraft = readback;
            savedDescription = readback;
            descriptionSavedFlash = true;
            descriptionSavedTimer = setTimeout(() => {
                descriptionSavedFlash = false;
                descriptionSavedTimer = null;
            }, 2000);
        } catch {
            // The container reports the failure; the draft stays for a retry.
        } finally {
            savingDescription = false;
        }
    }

    // The slider drives the status: 100% completes the task, anything else
    // means it is being worked on. The container persists the status change,
    // so this local update is the optimistic view.
    function handleProgressChange(event: Event): void {
        const next = Number((event.currentTarget as HTMLInputElement).value);
        if (next === task.progress) {
            progress = next;
            return;
        }
        progress = next;
        status = next >= 100 ? "done" : "doing";
        onChangeProgress(next);
    }

    function handleTitleKeydown(event: KeyboardEvent): void {
        // Enter while an IME candidate window is open confirms the candidate,
        // not the title. `keyCode === 229` covers browsers that do not set
        // `isComposing` for the final composition keydown.
        if (event.isComposing || event.keyCode === 229) {
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            saveTitle();
        }
    }

    // The container validates the dates (and may move the end date); this
    // component always reports the full pair after a change, end may be "".
    function handleStartChange(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const nextStart = input.value;
        // A reminder earlier than the new start date blocks the date change:
        // keep the old start and offer to clear the reminder and save.
        if (remind !== "" && remind < `${nextStart} 00:00`) {
            input.value = start;
            confirm(
                t("reminderConflictTitle", "提醒时间早于新的开始日期"),
                t(
                    "reminderConflictBody",
                    "无法保存开始日期变更。可以调整提醒时间，或清除提醒后保存。\n\n点「确定」= 清除提醒并保存；点「取消」= 保持原开始日期。"
                ),
                () => {
                    remind = "";
                    onChangeRemind?.("");
                    start = nextStart;
                    onChangeDates(nextStart, end);
                }
            );
            return;
        }
        remindError = "";
        start = nextStart;
        onChangeDates(start, end);
    }

    function handleEndChange(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const nextEnd = input.value;
        // Presets follow the end date; custom times stay where they are.
        let nextRemind = remind;
        if (remind !== "" && end !== "") {
            if (remind === `${end} 09:00`) {
                nextRemind = nextEnd === "" ? remind : `${nextEnd} 09:00`;
            } else if (remind === `${shiftDate(end, -1)} 09:00`) {
                nextRemind =
                    nextEnd === "" ? remind : `${shiftDate(nextEnd, -1)} 09:00`;
            }
        }
        if (remind !== "" && nextRemind !== remind && nextRemind < `${start} 00:00`) {
            input.value = end;
            confirm(
                t("reminderConflictTitle", "提醒时间早于新的开始日期"),
                t(
                    "reminderConflictEndBody",
                    "无法保存结束日期变更。可以调整提醒时间，或清除提醒后保存。\n\n点「确定」= 清除提醒并保存；点「取消」= 保持原结束日期。"
                ),
                () => {
                    remind = "";
                    onChangeRemind?.("");
                    end = nextEnd;
                    onChangeDates(start, nextEnd);
                }
            );
            return;
        }
        remindError = "";
        end = nextEnd;
        if (nextRemind !== remind) {
            remind = nextRemind;
            onChangeRemind?.(nextRemind);
        }
        onChangeDates(start, end);
    }

    function handleStatusChange(event: Event): void {
        status = (event.currentTarget as HTMLSelectElement).value as TaskStatus;
        onChangeStatus(status);
    }

    function handlePriorityChange(event: Event): void {
        priority = (event.currentTarget as HTMLSelectElement).value as Priority;
        onChangePriority(priority);
    }

    async function handleAddLog(): Promise<void> {
        if (finished || logSubmitting) {
            return;
        }
        if (logUpload.uploading > 0) {
            showMessage(
                t("logImagesUploading", "图片还在上传，稍等一下再记录。"),
                5000,
                "error"
            );
            return;
        }
        if (logUpload.failed > 0) {
            showMessage(
                t("logImagesFailed", "有图片上传失败，先重试或移除再记录。"),
                5000,
                "error"
            );
            return;
        }
        const markdown = logDraft.trim();
        if (markdown === "") {
            showMessage(
                t("logTextRequired", "先写一句进展或添加图片再记录。"),
                5000,
                "error"
            );
            return;
        }
        logSubmitting = true;
        try {
            const ok = await onAddLog(markdown);
            if (ok === false) {
                return;
            }
            logDraft = "";
            // Remount the editor: clears its mode, pending list and selection.
            logEditorKey += 1;
        } catch {
            // The container reports the failure; keep the draft for a retry.
        } finally {
            logSubmitting = false;
        }
    }
</script>


<aside class="task-detail" class:is-mobile={mobile}>
    <div class="task-detail-scroll">
    <header class="task-detail-header">
        <div class="task-detail-header-left">
            <h2 class="task-detail-heading">{t("taskDetail", "任务详情")}</h2>
            {#if $settingsStore.privacyEnabled}
                {#if task.private === true}
                    <button
                        class="task-detail-privacy"
                        type="button"
                        data-testid="privacy-unmark"
                        onclick={() => onUnsetPrivate()}>{t("privacyUnmark")}</button
                    >
                {:else}
                    <button
                        class="task-detail-privacy"
                        type="button"
                        data-testid="privacy-mark"
                        onclick={() => onSetPrivate()}
                    >🔒 {t("privacyMark")}</button
                    >
                {/if}
            {/if}
        </div>
        <button
            class="task-detail-close"
            type="button"
            aria-label={t("close", "关闭")}
            onclick={requestClose}
        >
            {t("close", "关闭")}
        </button>
    </header>

    <div class="task-detail-title-group">
        <label class="task-detail-field">
            <span>{t("title")}</span>
            <input
                class="task-detail-input"
                data-testid="detail-title-input"
                type="text"
                bind:value={title}
                onkeydown={handleTitleKeydown}
                onblur={saveTitle}
            />
        </label>

        {#if meetingLink}
            <div class="task-detail-meeting" data-testid="task-meeting-link">
                {tf("taskFromMeeting", {
                    title: meetingLink.title,
                    date: meetingLink.date
                })}
                <button
                    class="task-detail-meeting-open"
                    type="button"
                    data-testid="task-open-meeting"
                    onclick={onOpenMeeting}
                >{t("taskOpenMeeting", "打开会议")}</button>
            </div>
        {/if}

        <div class="task-detail-field">
            <span>{t("description")}</span>
            {#if finished}
                <MarkdownEditor
                    value={task.description}
                    readOnly
                    testId="description"
                    previewTestId="detail-description-readonly"
                    placeholder={t("descriptionPlaceholder")}
                    imageSourceLabel={t("imageSourceDescription", "描述")}
                    {mobile}
                />
            {:else}
                <MarkdownEditor
                    bind:value={descriptionDraft}
                    testId="description"
                    inputTestId="detail-description-input"
                    placeholder={t("descriptionPlaceholder")}
                    imageSourceLabel={t("imageSourceDescription", "描述")}
                    {mobile}
                    onPendingChange={(counts) => (descriptionUpload = counts)}
                />
                <div class="task-description-save-row">
                    <button
                        class="task-detail-button task-detail-button-primary"
                        data-testid="save-description-button"
                        type="button"
                        disabled={savingDescription}
                        onclick={() => void saveDescription()}
                    >
                        {savingDescription
                            ? t("meetingSavingConclusion", "保存中…")
                            : t("saveDescription")}
                    </button>
                    {#if descriptionDirty}
                        <span class="task-description-dirty" data-testid="description-dirty"
                            >{t("meetingConclusionDirty", "未保存")}</span
                        >
                    {/if}
                    {#if descriptionSavedFlash && !descriptionDirty}
                        <span
                            class="task-description-saved"
                            role="status"
                            data-testid="description-saved"
                            >{t("meetingConclusionSaved", "已保存")}</span
                        >
                    {/if}
                </div>
            {/if}
        </div>
    </div>

    <div class="task-detail-row">
        <div class="task-detail-field">
            <span>{t("startDate")}</span>
            <DateField testid="detail-start" value={start} onchange={handleStartChange} />
        </div>
        <div class="task-detail-field">
            <span>{t("endDate")}</span>
            <DateField testid="detail-end" value={end} clearable onchange={handleEndChange} />
        </div>
    </div>

    <div class="task-detail-row">
        <label class="task-detail-field">
            <span>{t("status", "状态")}</span>
            <select
                class="task-detail-input"
                data-testid="detail-status"
                value={status}
                onchange={handleStatusChange}
            >
                {#each statuses as option (option.value)}
                    <option value={option.value}>{t(option.labelKey)}</option>
                {/each}
            </select>
        </label>
        <label class="task-detail-field">
            <span>{t("priority")}</span>
            <select
                class="task-detail-input"
                data-testid="detail-priority"
                value={priority}
                onchange={handlePriorityChange}
            >
                {#each priorities as value (value)}
                    <option {value}>
                        {formatPriorityLabel(value, $settingsStore.priorityLabels[value])}
                    </option>
                {/each}
            </select>
        </label>
    </div>

    <div class="task-detail-row">
        <label class="task-detail-field">
            <span>{t("reminderLabel", "提醒")}</span>
            <select
                class="task-detail-input"
                data-testid="detail-remind"
                value={remindOption}
                disabled={remindDisabled}
                onchange={handleRemindOptionChange}
            >
                <option value="none">{t("reminderNone")}</option>
                {#if end !== ""}
                    <option value="due" disabled={!dueAvailable}>
                        {t("reminderAtDue")}{dueAvailable ? "" : `（${t("reminderBeforeStartShort", "早于开始日期")}）`}
                    </option>
                    <option value="dayBefore" disabled={!dayBeforeAvailable}>
                        {t("reminderDayBefore")}{dayBeforeAvailable ? "" : `（${t("reminderBeforeStartShort", "早于开始日期")}）`}
                    </option>
                {/if}
                <option value="custom">{t("reminderCustom")}</option>
            </select>
        </label>
        {#if remindOption === "custom" && !remindDisabled}
            <div class="task-detail-field">
                <span>{t("reminderCustom")}</span>
                <div class="task-detail-remind-custom">
                    <DateField
                        testid="detail-remind-date"
                        value={customRemindDate()}
                        min={start}
                        onchange={handleCustomRemindDateChange}
                    />
                    <input
                        class="task-detail-input task-detail-time"
                        data-testid="detail-remind-time"
                        type="time"
                        value={customRemindTime()}
                        onchange={handleCustomRemindTimeChange}
                    />
                </div>
            </div>
        {/if}
    </div>
    {#if finished}
        <div class="task-detail-remind-hint" data-testid="detail-remind-hint">
            {t("reminderClosed")}
        </div>
    {:else if remindError !== ""}
        <div class="task-detail-remind-hint" data-testid="detail-remind-error">
            {remindError}
        </div>
    {:else if remind !== ""}
        <div class="task-detail-remind-hint" data-testid="detail-remind-hint">
            {remindSent
                ? t("reminderSent")
                : tf("reminderScheduled", { time: remind })}
        </div>
    {/if}

    <div class="task-detail-progress">
        <div class="task-detail-progress-head">
            <span>{t("progress")}</span>
            <span class="task-detail-progress-value" data-testid="detail-progress-value">{shownProgress}%</span>
        </div>
        <input
            class="task-detail-progress-range"
            data-testid="detail-progress"
            aria-label={t("progress")}
            type="range"
            min="0"
            max="100"
            step="1"
            value={shownProgress}
            onchange={handleProgressChange}
        />
    </div>

    <section class="task-detail-logs">
        <h3 class="task-detail-section-title">{t("logs")}</h3>

        {#if !finished}
            {#key logEditorKey}
                <MarkdownEditor
                    bind:value={logDraft}
                    testId="log"
                    inputTestId="log-input"
                    thumbTestId="log-compose-thumb"
                    dropHintTestId="log-compose-drop-hint"
                    placeholder={t("logPlaceholder")}
                    imageSourceLabel={t("imageSourceLog", "进展")}
                    {mobile}
                    onPendingChange={(counts) => (logUpload = counts)}
                />
            {/key}
            <input
                class="task-image-file"
                data-testid="log-legacy-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                bind:this={logFileInput}
                onchange={handleLogFileChange}
            />
            <button
                class="task-detail-button task-detail-button-primary task-log-submit"
                data-testid="add-log-button"
                type="button"
                disabled={logSubmitting}
                onclick={() => void handleAddLog()}
            >
                {logSubmitting ? t("logSubmitting", "记录中…") : t("addLog")}
            </button>
        {/if}

        {#if autoLogCount > 0 || visibleLogs.length > 1}
            <div class="task-log-controls">
                {#if autoLogCount > 0}
                    <button
                        class="task-log-toggle"
                        data-testid="toggle-logs-button"
                        type="button"
                        onclick={() => (showAllLogs = !showAllLogs)}
                    >
                        {showAllLogs
                            ? t("showManualLogs", "只看我添加的")
                            : tf("showAllLogs", { count: autoLogCount })}
                    </button>
                {/if}
                {#if visibleLogs.length > 1}
                    <div
                        class="task-log-sort"
                        role="group"
                        aria-label={t("logSortLabel", "进展排序")}
                    >
                        <button
                            class="task-log-sort-option"
                            class:is-active={sortOrder === "desc"}
                            data-testid="log-sort-desc"
                            type="button"
                            aria-pressed={sortOrder === "desc"}
                            onclick={() => (sortOrder = "desc")}
                        >{t("orderNewest", "最新在前")}</button>
                        <button
                            class="task-log-sort-option"
                            class:is-active={sortOrder === "asc"}
                            data-testid="log-sort-asc"
                            type="button"
                            aria-pressed={sortOrder === "asc"}
                            onclick={() => (sortOrder = "asc")}
                        >{t("orderOldest", "最早在前")}</button>
                    </div>
                {/if}
            </div>
        {/if}

        {#if logsLoading}
            <div class="task-detail-status">{t("loading")}</div>
        {:else if visibleLogs.length === 0}
            <div class="task-detail-empty">{t("noLogs", "暂无进展")}</div>
        {:else}
            <ol class="task-log-list">
                {#each orderedLogs as log (log.id)}
                    <li class="task-log-entry" data-testid="log-entry">
                        {#if log.body !== undefined}
                            <div class="task-log-entry-head">
                                <span class="task-log-content task-log-timestamp"
                                    >{log.content}</span
                                >
                                {#if !finished}
                                    <span class="task-log-actions">
                                        <button
                                            class="task-log-action"
                                            data-testid="log-delete"
                                            type="button"
                                            onclick={() => deleteLogEntryWithUndo(log)}
                                        >{t("logDelete", "删除")}</button>
                                    </span>
                                {/if}
                            </div>
                            <MarkdownEditor
                                value={log.body}
                                readOnly
                                testId="log"
                                previewTestId="log-rich-body"
                                previewImageTestId="log-rich-image"
                                imageSourceLabel={log.content}
                                {mobile}
                            />
                        {:else}
                            <div class="task-log-entry-head">
                                <span class="task-log-content">{log.content}</span>
                                {#if !finished}
                                    <span class="task-log-actions">
                                        <button
                                            class="task-log-action"
                                            data-testid="log-add-image"
                                            type="button"
                                            onclick={() => pickLogImageFor(log)}
                                        >{t("imageAdd", "添加图片")}</button>
                                        <button
                                            class="task-log-action"
                                            data-testid="log-delete"
                                            type="button"
                                            onclick={() => deleteLogEntryWithUndo(log)}
                                        >{t("logDelete", "删除")}</button>
                                    </span>
                                {/if}
                            </div>
                            {#if (log.images?.length ?? 0) > 0}
                                <div class="task-log-images">
                                    {#each log.images?.slice(0, 3) ?? [] as image, index (image.id)}
                                        <div class="task-image-thumb">
                                            <button
                                                class="task-image-thumb-open"
                                                data-testid="log-thumb"
                                                type="button"
                                                onclick={() => openLogLightbox(log, index)}
                                            >
                                                <img
                                                    src={imageAssetUrl(image.asset)}
                                                    alt={t("logImageAlt", "进展图片")}
                                                />
                                            </button>
                                            {#if !finished}
                                                <button
                                                    class="task-image-thumb-remove"
                                                    data-testid="log-thumb-remove"
                                                    type="button"
                                                    aria-label={t("imageRemove", "移除")}
                                                    onclick={() =>
                                                        deleteLogImageWithUndo(log, image)}
                                                >×</button>
                                            {/if}
                                        </div>
                                    {/each}
                                    {#if (log.images?.length ?? 0) > 3}
                                        <button
                                            class="task-image-more"
                                            data-testid="log-thumb-more"
                                            type="button"
                                            onclick={() => openLogLightbox(log, 3)}
                                        >+{ (log.images?.length ?? 0) - 3 }</button>
                                    {/if}
                                </div>
                            {/if}
                        {/if}
                    </li>
                {/each}
            </ol>
        {/if}
    </section>

    {#if undoNotice}
        <div class="task-undo-notice" data-testid="undo-notice">
            <span>{undoNotice.message}</span>
            <button
                class="task-undo-button"
                data-testid="undo-button"
                type="button"
                onclick={runUndo}
            >{t("undo", "撤销")}</button>
        </div>
    {/if}
    </div>

    <footer class="task-detail-actions">
        <button
            class="task-detail-button"
            data-testid="open-source-button"
            type="button"
            onclick={onOpenSource}
        >
            {t("openSource")}
        </button>
        <button
            class="task-detail-button"
            data-testid="detach-button"
            type="button"
            onclick={onDetach}
        >
            {t("detach")}
        </button>
        <button
            class="task-detail-button task-detail-button-danger"
            data-testid="delete-button"
            type="button"
            onclick={onDelete}
        >
            {t("delete")}
        </button>
    </footer>

    {#if lightbox}
        <ImageLightbox
            images={lightbox.images}
            startIndex={lightbox.index}
            sourceLabel={lightbox.sourceLabel}
            canDelete={lightbox.canDelete}
            onDelete={handleLightboxDelete}
            onClose={() => (lightbox = null)}
        />
    {/if}
</aside>

<style>
    .task-detail.is-mobile {
        position: fixed;
        box-sizing: border-box;
        width: 100vw;
        max-width: 100vw;
        padding: 0;
        border-left: 0;
        box-shadow: none;
    }

    .task-detail.is-mobile .task-detail-scroll {
        padding: calc(16px + env(safe-area-inset-top)) 16px 16px;
    }

    .task-detail.is-mobile .task-detail-actions {
        padding: 8px 16px calc(12px + env(safe-area-inset-bottom));
    }

    .task-detail {
        /* Absolute against the plugin tab content, below SiYuan's tab bar
           (the tab element opts in via position: relative in registerTab). */
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        z-index: 20;
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        width: min(453px, 100vw);
        overflow: hidden;
        border-left: 1px solid var(--b3-border-color, #d0d0d0);
        background: var(--b3-theme-background, #fff);
        box-shadow: -4px 0 16px rgb(0 0 0 / 12%);
    }

    /* Only the content region scrolls; the footer sits below it in normal
       flow, so the action buttons stay pinned to the bottom and never cover
       task content. */
    .task-detail-scroll {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: 12px;
        min-height: 0;
        padding: 16px;
        overflow-y: auto;
    }

    /* Scrolling flex children keep their natural height; otherwise a
       min-height: 0 section such as the logs shrinks and its content spills
       underneath the footer. */
    .task-detail-scroll > * {
        flex-shrink: 0;
    }

    .task-detail-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .task-detail-heading {
        margin: 0;
        font-size: 16px;
    }

    .task-detail-header-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
    }

    .task-detail-privacy {
        padding: 2px 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: none;
        color: inherit;
        font-size: 12px;
        white-space: nowrap;
        cursor: pointer;
    }

    .task-detail-privacy:hover {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .task-detail-close {
        padding: 2px 8px;
        border: none;
        border-radius: 4px;
        background: none;
        color: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .task-detail-row {
        display: flex;
        gap: 8px;
    }

    .task-detail-field {
        display: flex;
        flex: 1;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
    }

    .task-detail-input {
        padding: 4px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font-size: 13px;
    }

    .task-detail-remind-custom {
        display: flex;
        gap: 6px;
        align-items: stretch;
    }

    .task-detail-remind-custom :global(.cal-field) {
        flex: 1 1 auto;
        min-width: 0;
    }

    .task-detail-time {
        flex: 0 0 auto;
        width: 96px;
    }

    .task-detail-logs {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .task-detail-section-title {
        margin: 0;
        font-size: 13px;
    }

    .task-detail-status,
    .task-detail-empty {
        color: var(--b3-theme-on-surface-light, #888);
        font-size: 12px;
    }

    .task-log-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 0;
        padding: 0;
        font-size: 12px;
        list-style: none;
    }

    .task-log-controls {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .task-log-toggle {
        margin-right: auto;
        padding: 0;
        border: none;
        background: none;
        color: var(--b3-theme-primary, #3b82f6);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .task-log-toggle:hover {
        text-decoration: underline;
    }

    .task-log-sort {
        display: inline-flex;
        gap: 2px;
        padding: 2px;
        border-radius: 6px;
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .task-log-sort-option {
        padding: 2px 8px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: var(--b3-theme-on-surface, #6b7280);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
    }

    .task-log-sort-option:hover {
        color: var(--b3-theme-on-background, #1f2328);
    }

    .task-log-sort-option.is-active {
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-primary, #3b82f6);
        font-weight: 600;
        box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
    }

    .task-log-sort-option:focus-visible {
        outline: 2px solid var(--b3-theme-primary, #3b82f6);
        outline-offset: 1px;
    }

    .task-log-entry {
        padding-left: 2px;
        line-height: 1.5;
    }

    .task-detail-button {
        align-self: flex-start;
        padding: 4px 10px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: var(--b3-theme-surface, #f5f5f5);
        color: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .task-detail-button:disabled {
        cursor: not-allowed;
        opacity: 0.5;
    }

    .task-detail-button-primary {
        border-color: var(--b3-theme-primary, #3b82f6);
        background: var(--b3-theme-primary, #3b82f6);
        color: #fff;
    }

    .task-detail-button-danger {
        border-color: #e5534b;
        color: #e5534b;
    }

    .task-detail-actions {
        display: flex;
        flex: 0 0 auto;
        flex-wrap: wrap;
        gap: 8px;
        padding: 8px 16px 12px;
        border-top: 1px solid var(--b3-border-color, #d0d0d0);
        background: var(--b3-theme-background, #fff);
    }

    .task-image-file {
        display: none;
    }

    .task-image-thumb {
        position: relative;
        box-sizing: border-box;
        width: 64px;
        height: 64px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 6px;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--b3-theme-surface, #f5f5f5);
    }

    .task-image-thumb-open {
        width: 100%;
        height: 100%;
        padding: 0;
        border: 0;
        background: transparent;
        cursor: zoom-in;
    }

    .task-image-thumb-remove {
        position: absolute;
        top: 1px;
        right: 1px;
        width: 18px;
        height: 18px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: rgba(0, 0, 0, 0.55);
        color: #fff;
        font-size: 12px;
        line-height: 18px;
        cursor: pointer;
    }

    .task-log-entry-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
    }

    .task-log-content {
        flex: 1;
        overflow-wrap: anywhere;
    }

    .task-log-actions {
        display: flex;
        gap: 6px;
        opacity: 0.65;
    }

    .task-log-entry:hover .task-log-actions {
        opacity: 1;
    }

    .task-log-action {
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .task-log-images {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 6px;
    }

    .task-image-more {
        box-sizing: border-box;
        width: 64px;
        height: 64px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 6px;
        background: var(--b3-theme-surface, #f5f5f5);
        color: inherit;
        font-size: 13px;
        cursor: pointer;
    }

    .task-undo-notice {
        position: sticky;
        bottom: 8px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-top: 8px;
        padding: 8px 12px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 8px;
        background: var(--b3-theme-surface, #fff);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
        font-size: 12px;
    }

    .task-undo-button {
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        font-size: 12px;
        cursor: pointer;
    }
    .task-description-save-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 8px;
    }

    .task-description-dirty {
        font-size: 12px;
        color: var(--b3-theme-warning, #b45309);
    }

    .task-description-saved {
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .task-log-submit {
        margin-top: 8px;
    }

    .task-log-timestamp {
        font-size: 0.85em;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .task-log-entry :global(.md-editor) {
        margin-top: 4px;
    }
</style>
