<script lang="ts">
    import { untrack } from "svelte";
    import { confirm, showMessage } from "siyuan";
    import { uploadAsset } from "@/api";
    import { formatPriorityLabel, t, tf } from "@/i18n";
    import {
        composeDescription,
        descriptionTextWithoutImages,
        formatImageSize,
        imageAssetUrl,
        parseDescriptionImages,
        validateImageFile
    } from "@/model/images";
    import type { DescriptionImage } from "@/model/images";
    import { logSnapshot } from "@/model/logs";
    import type { LogEntry, LogSnapshot } from "@/model/logs";
    import { settingsStore } from "@/model/settings";
    import type { Priority, Task, TaskStatus } from "@/model/tasks";
    import ImageLightbox from "@/ui/ImageLightbox.svelte";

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
        meetingLink = null,
        onOpenMeeting = () => {},
        mobile = false
    }: {
        task: Task;
        logs: LogEntry[];
        logsLoading: boolean;
        onClose(): void;
        onSaveTitle(title: string): void;
        onSaveDescription(text: string): Promise<boolean> | boolean | void;
        onChangeStatus(status: TaskStatus): void;
        onChangeDates(start: string, end: string): void;
        onChangePriority(priority: Priority): void;
        onChangeProgress(progress: number): void;
        /** Sets an existing reminder stamp, or clears it with "". */
        onChangeRemind?(remind: string): void;
        /** Appends a progress entry; `images` are uploaded asset paths. */
        onAddLog(text: string, images: string[]): void;
        /** Appends images to an existing progress entry. */
        onAddLogImages?(log: LogEntry, assets: string[]): void;
        onDeleteLog?(log: LogEntry): void;
        onDeleteLogImage?(log: LogEntry, imageId: string): void;
        /** Recreates a deleted progress entry (undo). */
        onRestoreLog?(snapshot: LogSnapshot): void;
        onOpenSource(): void;
        onDetach(): void;
        onDelete(): void;
        /** Meeting this task was converted from, when any. */
        meetingLink?: { title: string; date: string } | null;
        onOpenMeeting?(): void;
        /** Full-screen page on the mobile frontend. */
        mobile?: boolean;
    } = $props();

    // Editable copies of the task fields. The container owns persistence: it
    // applies each callback and passes the updated task back, so these mirror
    // the props whenever the task changes (including a task swap).
    // `untrack` is intentional: these capture the initial values once, and
    // the effect below keeps them in sync with later prop updates.
    let title = $state(untrack(() => task.title));
    // The description is edited as two independent parts: the text box owns
    // the prose, the image area owns the references; storage still keeps them
    // in one Markdown block, composed on save (references last).
    let descriptionText = $state(untrack(() => descriptionTextWithoutImages(task.description)));
    let descriptionImages = $state<DescriptionImage[]>(
        untrack(() => splitDescriptionImages(task.description))
    );
    let start = $state(untrack(() => task.start));
    let end = $state(untrack(() => task.end));
    let status = $state(untrack(() => task.status));
    let priority = $state(untrack(() => task.priority));
    let progress = $state(untrack(() => task.progress));
    let remind = $state(untrack(() => task.remind ?? ""));
    let customRemindMode = $state(false);
    let logText = $state("");
    let showAllLogs = $state(false);
    let sortOrder = $state<"desc" | "asc">("desc");

    // The values the latest saves submitted; used to skip duplicate saves and
    // to detect external updates without clobbering an unsaved draft.
    let savedTitle = untrack(() => task.title);
    let savedDescription = untrack(() => task.description);
    // Split baseline for the no-op check: an unchanged draft (text and image
    // list both untouched) must not write, even when the stored form still has
    // interleaved references from an older version.
    let savedDescriptionText = untrack(() => descriptionTextWithoutImages(task.description));
    let savedDescriptionImages = untrack(() => splitDescriptionImages(task.description));
    let savingDescription = $state(false);
    let shownTaskId = untrack(() => task.id);

    function splitDescriptionImages(raw: string): DescriptionImage[] {
        return parseDescriptionImages(raw).map((ref) => ({ alt: ref.alt, asset: ref.asset }));
    }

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
        if (taskChanged || task.title !== savedTitle) {
            title = task.title;
            savedTitle = task.title;
        }
        if (taskChanged || task.description !== savedDescription) {
            descriptionText = descriptionTextWithoutImages(task.description);
            descriptionImages = splitDescriptionImages(task.description);
            savedDescription = task.description;
            savedDescriptionText = descriptionText;
            savedDescriptionImages = descriptionImages.map((image) => ({ ...image }));
        }
        if (taskChanged) {
            showAllLogs = false;
            sortOrder = "desc";
            shownTaskId = task.id;
        }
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

    // --- 图片（v1.4）：描述内嵌引用 + 进展日志附图 -----------------------
    interface PendingUpload {
        key: number;
        file: File;
        status: "uploading" | "done" | "failed";
        asset?: string;
    }
    let nextUploadKey = 0;
    let descPending = $state<PendingUpload[]>([]);
    let logPending = $state<PendingUpload[]>([]);
    let descFileInput = $state<HTMLInputElement | undefined>(undefined);
    let logFileInput = $state<HTMLInputElement | undefined>(undefined);
    let pendingLogTarget = $state<LogEntry | null>(null);
    let undoNotice = $state<null | { message: string; action: () => void }>(null);
    let undoTimer: ReturnType<typeof setTimeout> | null = null;
    let missingAssets = $state<Set<string>>(new Set());
    let lightbox = $state<null | {
        images: { asset: string; alt?: string }[];
        index: number;
        sourceLabel: string;
        canDelete: boolean;
        kind: "description" | "log";
        log?: LogEntry;
    }>(null);

    const descriptionLines = $derived(
        descriptionText.split("\n").filter((line) => line !== "")
    );

    // There is no task-wide image cap (owner 2026-12-10): the description and
    // the progress area each report their own count, including pending items.
    function descriptionImageCount(): number {
        return descriptionImages.length + descPending.length;
    }

    function logImageCount(): number {
        const committed = logs.reduce(
            (total, entry) => total + (entry.images?.length ?? 0),
            0
        );
        return committed + logPending.length;
    }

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

    function clipboardImageFiles(event: ClipboardEvent): File[] {
        const items = event.clipboardData?.items;
        if (!items) {
            return [];
        }
        const files: File[] = [];
        for (let index = 0; index < items.length; index += 1) {
            const item = items[index];
            if (item.kind === "file" && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file !== null) {
                    files.push(file);
                }
            }
        }
        return files;
    }

    function addDescriptionImage(asset: string): void {
        descriptionImages = [...descriptionImages, { alt: "", asset }];
    }

    async function startDescriptionUpload(file: File): Promise<void> {
        const invalid = validateImageFile(file);
        if (invalid !== null) {
            showMessage(imageErrorMessage(invalid, file), 5000, "error");
            return;
        }
        const pending: PendingUpload = {
            key: nextUploadKey,
            file,
            status: "uploading"
        };
        nextUploadKey += 1;
        descPending = [...descPending, pending];
        try {
            const asset = await uploadAsset(file);
            descPending = descPending.filter((item) => item.key !== pending.key);
            addDescriptionImage(asset);
        } catch {
            descPending = descPending.map((item) =>
                item.key === pending.key ? { ...item, status: "failed" } : item
            );
        }
    }

    function retryDescriptionUpload(pending: PendingUpload): void {
        descPending = descPending.filter((item) => item.key !== pending.key);
        void startDescriptionUpload(pending.file);
    }

    function discardDescriptionUpload(pending: PendingUpload): void {
        descPending = descPending.filter((item) => item.key !== pending.key);
    }

    function handleDescriptionPaste(event: ClipboardEvent): void {
        const files = clipboardImageFiles(event);
        if (files.length === 0) {
            return;
        }
        // Pasting into the text box adds the image to the image area; the
        // written text is never touched by an upload.
        event.preventDefault();
        for (const file of files) {
            void startDescriptionUpload(file);
        }
    }

    function handleDescriptionFileChange(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = "";
        for (const file of files) {
            void startDescriptionUpload(file);
        }
    }

    /** Removes one image from the area; undo restores it at the same position. */
    function deleteDescriptionImage(index: number): void {
        const removed = descriptionImages[index];
        if (!removed) {
            return;
        }
        descriptionImages = descriptionImages.filter((_, i) => i !== index);
        showUndo(t("imageDeleted", "已删除图片"), () => {
            const restored = [...descriptionImages];
            restored.splice(index, 0, removed);
            descriptionImages = restored;
        });
    }

    function openDescriptionLightbox(index: number): void {
        lightbox = {
            images: descriptionImages.map((image) => ({ asset: image.asset, alt: image.alt })),
            index,
            sourceLabel: t("imageSourceDescription", "描述"),
            canDelete: !finished,
            kind: "description"
        };
    }

    async function startLogUpload(file: File): Promise<void> {
        const invalid = validateImageFile(file);
        if (invalid !== null) {
            showMessage(imageErrorMessage(invalid, file), 5000, "error");
            return;
        }
        const pending: PendingUpload = {
            key: nextUploadKey,
            file,
            status: "uploading"
        };
        nextUploadKey += 1;
        logPending = [...logPending, pending];
        try {
            const asset = await uploadAsset(file);
            logPending = logPending.map((item) =>
                item.key === pending.key ? { ...item, status: "done", asset } : item
            );
        } catch {
            logPending = logPending.map((item) =>
                item.key === pending.key ? { ...item, status: "failed" } : item
            );
        }
    }

    function retryLogUpload(pending: PendingUpload): void {
        logPending = logPending.filter((item) => item.key !== pending.key);
        void startLogUpload(pending.file);
    }

    function discardLogUpload(pending: PendingUpload): void {
        logPending = logPending.filter((item) => item.key !== pending.key);
    }

    function handleLogPaste(event: ClipboardEvent): void {
        const files = clipboardImageFiles(event);
        if (files.length === 0) {
            return;
        }
        event.preventDefault();
        for (const file of files) {
            void startLogUpload(file);
        }
    }

    function pickLogImageFor(log: LogEntry): void {
        pendingLogTarget = log;
        logFileInput?.click();
    }

    async function handleLogFileChange(event: Event): Promise<void> {
        const input = event.currentTarget as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = "";
        const target = pendingLogTarget;
        pendingLogTarget = null;
        if (target === null) {
            for (const file of files) {
                void startLogUpload(file);
            }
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
            kind: "log",
            log
        };
    }

    function handleLightboxDelete(index: number): void {
        const state = lightbox;
        if (state === null) {
            return;
        }
        const image = state.images[index];
        if (!image) {
            return;
        }
        if (state.kind === "description") {
            deleteDescriptionImage(index);
            const remaining = state.images.filter((_, i) => i !== index);
            if (remaining.length === 0) {
                lightbox = null;
                return;
            }
            lightbox = {
                ...state,
                images: remaining,
                index: Math.min(index, remaining.length - 1)
            };
            return;
        }
        if (state.log) {
            const record = state.log.images?.[index];
            if (record) {
                deleteLogImageWithUndo(state.log, record);
            }
        }
        // The log's image list is owned by the container; close and let the
        // refreshed props drive the next open.
        lightbox = null;
    }

    function markImageMissing(asset: string): void {
        const next = new Set(missingAssets);
        next.add(asset);
        missingAssets = next;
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

    function handleCustomRemindChange(event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        customDraft = value;
        if (value === "") {
            return;
        }
        const stamp = value.replace("T", " ").slice(0, 16);
        if (stamp < startFloor) {
            remindError = t("reminderBeforeStart", "提醒时间不能早于开始日期");
            return;
        }
        remindError = "";
        remind = stamp;
        onChangeRemind?.(stamp);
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

    // The description is multi-line, so Enter inserts a newline; it is saved
    // on blur and by the explicit save button. Saving composes the split view
    // back into one Markdown block (text first, then one reference per line).
    // The no-op check compares the split baseline, so merely opening an older
    // task with interleaved references does not rewrite it; an empty (trimmed)
    // text with no images clears the description. `savedDescription` only
    // advances when the container does not report failure, so a failed save
    // keeps the draft for a retry, and the in-flight guard prevents duplicate
    // saves when blur and the button race each other.
    async function saveDescription(): Promise<void> {
        if (savingDescription) {
            return;
        }
        const nextText = descriptionText.trim();
        const unchanged =
            nextText === savedDescriptionText &&
            descriptionImages.length === savedDescriptionImages.length &&
            descriptionImages.every(
                (image, index) =>
                    image.asset === savedDescriptionImages[index].asset &&
                    image.alt === savedDescriptionImages[index].alt
            );
        if (unchanged) {
            return;
        }
        const next = composeDescription(nextText, descriptionImages);
        savingDescription = true;
        try {
            descriptionText = nextText;
            const result = await onSaveDescription(next);
            if (result !== false) {
                savedDescription = next;
                savedDescriptionText = nextText;
                savedDescriptionImages = descriptionImages.map((image) => ({ ...image }));
            }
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

    function handleAddLog(): void {
        if (finished) {
            return;
        }
        if (logPending.some((pending) => pending.status === "uploading")) {
            showMessage(
                t("logImagesUploading", "图片还在上传，稍等一下再记录。"),
                5000,
                "error"
            );
            return;
        }
        if (logPending.some((pending) => pending.status === "failed")) {
            showMessage(
                t("logImagesFailed", "有图片上传失败，先重试或移除再记录。"),
                5000,
                "error"
            );
            return;
        }
        const text = logText.trim();
        const images = logPending
            .filter((pending) => pending.status === "done" && pending.asset)
            .map((pending) => pending.asset as string);
        if (text === "" && images.length === 0) {
            showMessage(
                t("logTextRequired", "先写一句进展或添加图片再记录。"),
                5000,
                "error"
            );
            return;
        }
        // An image-only entry still needs a log line; the default label keeps
        // the note readable when the plugin is disabled.
        onAddLog(text === "" ? t("logImageOnly", "图片") : text, images);
        logText = "";
        logPending = [];
    }
</script>

<aside class="task-detail" class:is-mobile={mobile}>
    <header class="task-detail-header">
        <h2 class="task-detail-heading">{t("taskDetail", "任务详情")}</h2>
        <button
            class="task-detail-close"
            type="button"
            aria-label={t("close", "关闭")}
            onclick={onClose}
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
                <div
                    class="task-detail-description-readonly"
                    data-testid="detail-description-readonly"
                >
                    {#each descriptionLines as line, index (index)}
                        <div class="task-description-line">{line}</div>
                    {/each}
                </div>
                {#if descriptionImages.length > 0}
                    <div
                        class="task-description-images task-description-images-row"
                        data-testid="desc-readonly-images"
                    >
                        {#each descriptionImages as image, index (index)}
                            <button
                                class="task-description-image"
                                data-testid="desc-readonly-image"
                                type="button"
                                onclick={() => openDescriptionLightbox(index)}
                            >
                                {#if missingAssets.has(image.asset)}
                                    <span
                                        class="task-image-missing"
                                        data-testid="desc-image-missing"
                                        >{tf("imageMissing", { asset: image.asset })}</span
                                    >
                                {:else}
                                    <img
                                        src={imageAssetUrl(image.asset)}
                                        alt={image.alt}
                                        onerror={() => markImageMissing(image.asset)}
                                    />
                                {/if}
                            </button>
                        {/each}
                    </div>
                {/if}
            {:else}
                <textarea
                    class="task-detail-description-input"
                    data-testid="detail-description-input"
                    rows="3"
                    placeholder={t("descriptionPlaceholder")}
                    bind:value={descriptionText}
                    onblur={saveDescription}
                    onpaste={handleDescriptionPaste}
                ></textarea>
                <div class="task-description-images" data-testid="desc-images">
                    <div class="task-image-toolbar">
                        <span
                            class="task-description-images-title"
                            data-testid="desc-images-title"
                            >{t("descriptionImagesTitle", "图片")}</span
                        >
                        <button
                            class="task-detail-button"
                            data-testid="desc-add-image"
                            type="button"
                            onclick={() => descFileInput?.click()}
                        >{t("imageAdd", "添加图片")}</button>
                        <input
                            class="task-image-file"
                            data-testid="desc-file-input"
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            bind:this={descFileInput}
                            onchange={handleDescriptionFileChange}
                        />
                        <span class="task-image-hint"
                            >{t("imagePasteHint", "可直接粘贴截图")}</span
                        >
                        <span class="task-image-count" data-testid="desc-image-count"
                            >{tf("imageCount", { n: descriptionImageCount() })}</span
                        >
                    </div>
                    <div class="task-image-strip">
                        {#each descriptionImages as image, index (index)}
                            <div class="task-image-thumb">
                                <button
                                    class="task-image-thumb-open"
                                    data-testid="desc-thumb"
                                    type="button"
                                    onclick={() => openDescriptionLightbox(index)}
                                >
                                    <img
                                        src={imageAssetUrl(image.asset)}
                                        alt={image.alt}
                                    />
                                </button>
                                <button
                                    class="task-image-thumb-remove"
                                    data-testid="desc-thumb-remove"
                                    type="button"
                                    aria-label={t("imageRemove", "移除")}
                                    onclick={() => deleteDescriptionImage(index)}
                                >×</button>
                            </div>
                        {/each}
                        {#each descPending as pending (pending.key)}
                            <div
                                class="task-image-thumb task-image-thumb-pending"
                                data-testid="desc-pending"
                            >
                                {#if pending.status === "uploading"}
                                    <span>{t("imageUploading", "上传中…")}</span>
                                {:else}
                                    <span>{t("imageUploadFailed", "上传失败")}</span>
                                    <button
                                        type="button"
                                        data-testid="desc-pending-retry"
                                        onclick={() => retryDescriptionUpload(pending)}
                                    >{t("imageRetry", "重试")}</button>
                                    <button
                                        type="button"
                                        data-testid="desc-pending-remove"
                                        onclick={() => discardDescriptionUpload(pending)}
                                    >{t("imageRemove", "移除")}</button>
                                {/if}
                            </div>
                        {/each}
                        {#if descriptionImages.length === 0 && descPending.length === 0}
                            <span class="task-image-empty" data-testid="desc-images-empty"
                                >{t(
                                    "descriptionImagesEmpty",
                                    "还没有图片，可直接粘贴截图或点「添加图片」"
                                )}</span
                            >
                        {/if}
                    </div>
                </div>
                <button
                    class="task-detail-button"
                    data-testid="save-description-button"
                    type="button"
                    onclick={saveDescription}
                >
                    {t("saveDescription")}
                </button>
            {/if}
        </div>
    </div>

    <div class="task-detail-row">
        <label class="task-detail-field">
            <span>{t("startDate")}</span>
            <input
                class="task-detail-input"
                data-testid="detail-start"
                type="date"
                value={start}
                onchange={handleStartChange}
            />
        </label>
        <label class="task-detail-field">
            <span>{t("endDate")}</span>
            <input
                class="task-detail-input"
                data-testid="detail-end"
                type="date"
                value={end}
                onchange={handleEndChange}
            />
        </label>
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
            <label class="task-detail-field">
                <span>{t("reminderCustom")}</span>
                <input
                    class="task-detail-input"
                    data-testid="detail-remind-custom"
                    type="datetime-local"
                    min={`${start}T00:00`}
                    value={customRemindValue()}
                    onchange={handleCustomRemindChange}
                />
            </label>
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
            <textarea
                class="task-detail-log-input"
                data-testid="log-input"
                rows="3"
                placeholder={t("logPlaceholder")}
                bind:value={logText}
                onpaste={handleLogPaste}
            ></textarea>
            <div class="task-image-toolbar">
                <button
                    class="task-detail-button"
                    data-testid="log-add-image"
                    type="button"
                    onclick={() => {
                        pendingLogTarget = null;
                        logFileInput?.click();
                    }}
                >{t("imageAdd", "添加图片")}</button>
                <input
                    class="task-image-file"
                    data-testid="log-file-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    bind:this={logFileInput}
                    onchange={handleLogFileChange}
                />
                <span class="task-image-hint">{t("imagePasteHint", "可直接粘贴截图")}</span>
                <span class="task-image-count" data-testid="log-image-count"
                    >{tf("imageCount", { n: logImageCount() })}</span
                >
            </div>
            <div class="task-image-strip">
                {#each logPending as pending (pending.key)}
                    <div class="task-image-thumb" data-testid="log-pending-thumb">
                        {#if pending.status === "uploading"}
                            <span>{t("imageUploading", "上传中…")}</span>
                        {:else if pending.status === "failed"}
                            <span>{t("imageUploadFailed", "上传失败")}</span>
                            <button
                                type="button"
                                data-testid="log-pending-retry"
                                onclick={() => retryLogUpload(pending)}
                            >{t("imageRetry", "重试")}</button>
                            <button
                                type="button"
                                data-testid="log-pending-remove"
                                onclick={() => discardLogUpload(pending)}
                            >{t("imageRemove", "移除")}</button>
                        {:else if pending.asset}
                            <img
                                class="task-image-thumb-image"
                                src={imageAssetUrl(pending.asset)}
                                alt={t("logImageAlt", "进展图片")}
                            />
                            <button
                                class="task-image-thumb-remove"
                                data-testid="log-pending-remove-done"
                                type="button"
                                aria-label={t("imageRemove", "移除")}
                                onclick={() => discardLogUpload(pending)}
                            >×</button>
                        {/if}
                    </div>
                {/each}
            </div>
            <button
                class="task-detail-button task-detail-button-primary"
                data-testid="add-log-button"
                type="button"
                onclick={handleAddLog}
            >
                {t("addLog")}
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
                    </li>
                {/each}
            </ol>
        {/if}
    </section>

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
</aside>

<style>
    .task-detail.is-mobile {
        position: fixed;
        box-sizing: border-box;
        width: 100vw;
        max-width: 100vw;
        padding: calc(12px + env(safe-area-inset-top)) 16px
            calc(16px + env(safe-area-inset-bottom));
        border-left: 0;
        box-shadow: none;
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
        gap: 12px;
        width: min(420px, 100vw);
        padding: 16px;
        overflow-y: auto;
        border-left: 1px solid var(--b3-border-color, #d0d0d0);
        background: var(--b3-theme-background, #fff);
        box-shadow: -4px 0 16px rgb(0 0 0 / 12%);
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

    .task-detail-logs {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-height: 0;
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

    .task-detail-description-readonly {
        box-sizing: border-box;
        width: 100%;
        min-height: 58px;
        padding: 6px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: var(--b3-theme-surface, #f5f5f5);
        color: inherit;
        font-size: 13px;
        line-height: 1.5;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }

    .task-detail-log-input,
    .task-detail-description-input {
        box-sizing: border-box;
        width: 100%;
        min-height: 72px;
        flex-shrink: 0;
        padding: 6px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font-size: 13px;
        resize: vertical;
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
        flex-wrap: wrap;
        gap: 8px;
        margin-top: auto;
        padding-top: 8px;
        border-top: 1px solid var(--b3-border-color, #d0d0d0);
    }

    .task-image-toolbar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 6px;
    }

    .task-image-hint {
        font-size: 12px;
        opacity: 0.7;
    }

    .task-image-count {
        margin-left: auto;
        font-size: 12px;
        opacity: 0.8;
    }

    .task-image-file {
        display: none;
    }

    .task-image-strip {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 6px;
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

    .task-image-thumb-open img,
    .task-image-thumb-image {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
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

    .task-image-thumb-pending {
        flex-direction: column;
        gap: 2px;
        padding: 4px;
        font-size: 11px;
        text-align: center;
    }

    .task-image-thumb-pending button {
        border: 0;
        background: transparent;
        padding: 0;
        color: var(--b3-theme-primary, #3b82f6);
        font-size: 11px;
        cursor: pointer;
    }

    .task-description-images {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 6px;
    }

    /* The read-only view has no toolbar: its images sit in one row. */
    .task-description-images-row {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }

    .task-description-images-title {
        font-size: 13px;
        font-weight: 600;
    }

    .task-description-images .task-image-thumb {
        width: 62px;
        height: 62px;
    }

    .task-description-image {
        display: block;
        width: 62px;
        height: 62px;
        padding: 0;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 6px;
        overflow: hidden;
        background: var(--b3-theme-surface, #f5f5f5);
        cursor: zoom-in;
    }

    .task-description-image img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .task-description-images .task-image-missing {
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        padding: 2px;
        overflow: hidden;
        font-size: 9px;
        line-height: 1.2;
        text-align: center;
        word-break: break-all;
        opacity: 0.7;
    }

    .task-image-empty {
        font-size: 12px;
        opacity: 0.65;
    }

    .task-image-missing {
        display: inline-block;
        padding: 12px;
        border: 1px dashed var(--b3-border-color, #d0d0d0);
        border-radius: 8px;
        font-size: 12px;
        opacity: 0.7;
    }

    .task-description-line {
        white-space: pre-wrap;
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
</style>
