<script lang="ts">
    import { untrack } from "svelte";
    import { confirm } from "siyuan";
    import { formatPriorityLabel, t, tf } from "@/i18n";
    import type { LogEntry } from "@/model/logs";
    import { settingsStore } from "@/model/settings";
    import type { Priority, Task, TaskStatus } from "@/model/tasks";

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
        onOpenSource,
        onDetach,
        onDelete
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
        onAddLog(text: string): void;
        onOpenSource(): void;
        onDetach(): void;
        onDelete(): void;
    } = $props();

    // Editable copies of the task fields. The container owns persistence: it
    // applies each callback and passes the updated task back, so these mirror
    // the props whenever the task changes (including a task swap).
    // `untrack` is intentional: these capture the initial values once, and
    // the effect below keeps them in sync with later prop updates.
    let title = $state(untrack(() => task.title));
    let description = $state(untrack(() => task.description));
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
    let savingDescription = $state(false);
    let shownTaskId = untrack(() => task.id);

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
            description = task.description;
            savedDescription = task.description;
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
    // on blur and by the explicit save button. An empty (trimmed) value clears
    // the description. `savedDescription` only advances when the container does
    // not report failure, so a failed save keeps the draft for a retry, and
    // the in-flight guard prevents duplicate saves when blur and the button
    // race each other.
    async function saveDescription(): Promise<void> {
        if (savingDescription) {
            return;
        }
        const next = description.trim();
        if (next === savedDescription) {
            return;
        }
        savingDescription = true;
        try {
            description = next;
            const result = await onSaveDescription(next);
            if (result !== false) {
                savedDescription = next;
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
        const text = logText.trim();
        if (text === "" || finished) {
            return;
        }
        onAddLog(text);
        logText = "";
    }
</script>

<aside class="task-detail">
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

        <div class="task-detail-field">
            <span>{t("description")}</span>
            {#if finished}
                <div
                    class="task-detail-description-readonly"
                    data-testid="detail-description-readonly"
                >{description}</div>
            {:else}
                <textarea
                    class="task-detail-description-input"
                    data-testid="detail-description-input"
                    rows="3"
                    placeholder={t("descriptionPlaceholder")}
                    bind:value={description}
                    onblur={saveDescription}
                ></textarea>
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
            ></textarea>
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
                    <li class="task-log-entry" data-testid="log-entry">{log.content}</li>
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
</aside>

<style>
    .task-detail {
        position: fixed;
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
</style>
