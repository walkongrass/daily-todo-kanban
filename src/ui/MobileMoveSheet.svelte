<script lang="ts">
    import { t } from "@/i18n";
    import { isTaskLocked, maskTitle, privacySession } from "@/model/privacy";
    import { settingsStore } from "@/model/settings";
    import type { Task, TaskStatus } from "@/model/tasks";

    let {
        open,
        task,
        onSelectStatus,
        onChangeDates,
        onCancel
    }: {
        open: boolean;
        task: Task | null;
        onSelectStatus(taskId: string, status: TaskStatus): void;
        onChangeDates(taskId: string, start: string, end: string): Promise<void> | void;
        onCancel(): void;
    } = $props();

    const statuses: Array<{ status: TaskStatus; labelKey: string }> = [
        { status: "todo", labelKey: "columnTodo" },
        { status: "doing", labelKey: "columnDoing" },
        { status: "done", labelKey: "columnDone" },
        { status: "cancelled", labelKey: "columnCancelled" }
    ];

    let editingDates = $state(false);
    let start = $state("");
    let end = $state("");
    let saving = $state(false);
    let savingError = $state("");

    // Reset the transient date editor whenever a new sheet opens or the task
    // changes, so a cancelled edit never leaks onto the next task.
    $effect(() => {
        if (open) {
            editingDates = false;
            start = task?.start ?? "";
            end = task?.end ?? "";
            saving = false;
            savingError = "";
        }
    });

    // Spec 1.6.0 §6.2: the long-press move sheet is not a detail entry (long press is not
    // intercepted), so a locked private task must show its masked title here too.
    const displayTitle = $derived(
        task !== null && isTaskLocked(task, $settingsStore.privacyEnabled, $privacySession.unlocked)
            ? maskTitle(task.title)
            : task?.title ?? ""
    );

    const startMissing = $derived(start.trim() === "");
    const endBeforeStart = $derived(!startMissing && end.trim() !== "" && end < start);
    const dateError = $derived(
        startMissing
            ? t("errorStartRequired")
            : endBeforeStart
              ? t("errorEndBeforeStart")
              : ""
    );

    async function saveDates(): Promise<void> {
        if (task === null || startMissing || endBeforeStart || saving) {
            return;
        }
        saving = true;
        savingError = "";
        try {
            await onChangeDates(task.id, start, end);
        } catch {
            savingError = t("updateDatesFailed");
        } finally {
            saving = false;
        }
    }
</script>

{#if open && task !== null}
    <div class="mobile-sheet" data-testid="mobile-move-sheet">
        <button
            class="mobile-sheet-scrim"
            type="button"
            aria-label={t("cancel")}
            onclick={onCancel}
        ></button>
        <div class="mobile-sheet-panel" role="dialog" aria-modal="true">
            <div class="mobile-sheet-handle" aria-hidden="true"></div>
            <div class="mobile-sheet-title">{displayTitle}</div>
            <div class="mobile-sheet-statuses">
                {#each statuses as option (option.status)}
                    <button
                        class="mobile-sheet-status"
                        class:is-current={task.status === option.status}
                        type="button"
                        data-testid="move-status-{option.status}"
                        onclick={() => onSelectStatus(task.id, option.status)}
                    >
                        <span>{t(option.labelKey)}</span>
                        {#if task.status === option.status}
                            <span class="mobile-sheet-current" data-testid="move-status-current">
                                {t("mobileCurrentStatus")}
                            </span>
                        {/if}
                    </button>
                {/each}
            </div>

            {#if !editingDates}
                <button
                    class="mobile-sheet-action"
                    type="button"
                    data-testid="move-edit-dates"
                    onclick={() => {
                        editingDates = true;
                    }}
                >
                    {t("mobileEditDates")}
                </button>
            {:else}
                <div class="mobile-sheet-dates">
                    <label class="mobile-sheet-field">
                        <span>{t("startDate")}</span>
                        <input
                            type="date"
                            data-testid="move-start-date"
                            value={start}
                            oninput={(event) => {
                                start = event.currentTarget.value;
                            }}
                        />
                    </label>
                    <label class="mobile-sheet-field">
                        <span>{t("endDate")}</span>
                        <input
                            type="date"
                            data-testid="move-end-date"
                            value={end}
                            oninput={(event) => {
                                end = event.currentTarget.value;
                            }}
                        />
                    </label>
                    {#if dateError !== ""}
                        <div class="mobile-sheet-error" data-testid="move-date-error">
                            {dateError}
                        </div>
                    {/if}
                    {#if savingError !== ""}
                        <div class="mobile-sheet-error" data-testid="move-save-error">
                            {savingError}
                        </div>
                    {/if}
                    <button
                        class="mobile-sheet-action mobile-sheet-action--primary"
                        type="button"
                        data-testid="move-save-dates"
                        disabled={startMissing || endBeforeStart || saving}
                        onclick={() => void saveDates()}
                    >
                        {t("mobileSaveDates", "保存日期")}
                    </button>
                </div>
            {/if}

            <button
                class="mobile-sheet-action mobile-sheet-action--cancel"
                type="button"
                data-testid="move-cancel"
                onclick={onCancel}
            >
                {t("cancel")}
            </button>
        </div>
    </div>
{/if}

<style>
    .mobile-sheet {
        position: fixed;
        inset: 0;
        z-index: 40;
        display: flex;
        align-items: flex-end;
    }

    .mobile-sheet-scrim {
        position: absolute;
        inset: 0;
        border: 0;
        background: rgba(0, 0, 0, 0.32);
    }

    .mobile-sheet-panel {
        position: relative;
        box-sizing: border-box;
        width: 100%;
        max-height: 80vh;
        overflow: auto;
        padding: 10px 16px calc(16px + env(safe-area-inset-bottom));
        border-radius: 14px 14px 0 0;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #1f2328);
        box-shadow: 0 -6px 24px rgba(0, 0, 0, 0.18);
    }

    .mobile-sheet-handle {
        width: 36px;
        height: 4px;
        margin: 0 auto 10px;
        border-radius: 2px;
        background: var(--b3-border-color, #d7dae0);
    }

    .mobile-sheet-title {
        margin-bottom: 10px;
        font-size: 15px;
        font-weight: 600;
        overflow-wrap: anywhere;
    }

    .mobile-sheet-statuses {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-bottom: 10px;
    }

    .mobile-sheet-status {
        display: flex;
        align-items: center;
        justify-content: space-between;
        min-height: 44px;
        padding: 0 12px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 14px;
        text-align: left;
    }

    .mobile-sheet-status.is-current {
        border-color: var(--daily-todo-accent, #409eba);
        color: var(--daily-todo-accent, #409eba);
    }

    .mobile-sheet-current {
        font-size: 12px;
    }

    .mobile-sheet-action {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        min-height: 44px;
        margin-top: 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 14px;
    }

    .mobile-sheet-action--primary {
        border-color: var(--daily-todo-accent, #409eba);
        background: var(--daily-todo-accent, #409eba);
        color: #fff;
    }

    .mobile-sheet-action--primary:disabled {
        opacity: 0.5;
    }

    .mobile-sheet-action--cancel {
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .mobile-sheet-dates {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .mobile-sheet-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 13px;
    }

    .mobile-sheet-field input {
        min-height: 40px;
        padding: 0 10px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font: inherit;
    }

    .mobile-sheet-error {
        color: #c0392b;
        font-size: 12px;
    }
</style>
