<script lang="ts">
    import { untrack } from "svelte";
    import { t } from "@/i18n";
    import type { LogEntry } from "@/model/logs";
    import type { Priority, Task, TaskStatus } from "@/model/tasks";

    let {
        task,
        logs,
        logsLoading,
        onClose,
        onSaveTitle,
        onChangeStatus,
        onChangeDates,
        onChangePriority,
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
        onChangeStatus(status: TaskStatus): void;
        onChangeDates(start: string, end: string): void;
        onChangePriority(priority: Priority): void;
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
    let start = $state(untrack(() => task.start));
    let end = $state(untrack(() => task.end));
    let status = $state(untrack(() => task.status));
    let priority = $state(untrack(() => task.priority));
    let logText = $state("");

    // The title the latest save submitted; used to skip duplicate saves from
    // Enter followed by blur and to detect external title updates.
    let savedTitle = untrack(() => task.title);
    let shownTaskId = untrack(() => task.id);

    $effect(() => {
        start = task.start;
        end = task.end;
        status = task.status;
        priority = task.priority;
        // A different task always resets the title, even when the two tasks
        // happen to share a title; otherwise only an externally updated title
        // replaces the editable copy.
        if (task.id !== shownTaskId || task.title !== savedTitle) {
            shownTaskId = task.id;
            title = task.title;
            savedTitle = task.title;
        }
    });

    const logDisabled = $derived(status === "done" || status === "cancelled");
    const priorities: ReadonlyArray<Priority> = ["0", "1", "2"];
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
        start = (event.currentTarget as HTMLInputElement).value;
        onChangeDates(start, end);
    }

    function handleEndChange(event: Event): void {
        end = (event.currentTarget as HTMLInputElement).value;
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
        if (text === "" || logDisabled) {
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
                    <option {value}>{t(`priority${value}`)}</option>
                {/each}
            </select>
        </label>
    </div>

    <section class="task-detail-logs">
        <h3 class="task-detail-section-title">{t("logs")}</h3>
        {#if logsLoading}
            <div class="task-detail-status">{t("loading")}</div>
        {:else if logs.length === 0}
            <div class="task-detail-empty">{t("noLogs", "暂无进展")}</div>
        {:else}
            <ol class="task-log-list">
                {#each logs as log (log.id)}
                    <li class="task-log-entry" data-testid="log-entry">{log.content}</li>
                {/each}
            </ol>
        {/if}

        <textarea
            class="task-detail-log-input"
            data-testid="log-input"
            rows="3"
            placeholder={t("logPlaceholder")}
            bind:value={logText}
            disabled={logDisabled}
        ></textarea>
        <button
            class="task-detail-button task-detail-button-primary"
            data-testid="add-log-button"
            type="button"
            disabled={logDisabled}
            onclick={handleAddLog}
        >
            {t("addLog")}
        </button>
        {#if logDisabled}
            <p class="task-detail-hint">{t("logDisabled")}</p>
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
        padding: 0 0 0 16px;
        font-size: 12px;
    }

    .task-log-entry {
        padding-left: 2px;
        line-height: 1.5;
    }

    .task-detail-log-input {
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

    .task-detail-hint {
        margin: 0;
        color: var(--b3-theme-on-surface-light, #888);
        font-size: 12px;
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
