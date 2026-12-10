<script lang="ts">
    import { tick } from "svelte";
    import { formatPriorityLabel, t } from "@/i18n";
    import { compareDates, isDateStr } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import type { CreateTaskInput } from "@/model/taskActions";
    import type { Priority } from "@/model/tasks";

    let {
        open,
        today,
        defaultPriority,
        onSubmit,
        onCancel
    }: {
        open: boolean;
        today: string;
        defaultPriority: Priority;
        onSubmit(input: CreateTaskInput): void;
        onCancel(): void;
    } = $props();

    let title = $state("");
    let titleInput = $state<HTMLInputElement | undefined>(undefined);
    let description = $state("");
    let start = $state("");
    let end = $state("");
    let priority = $state<Priority>("2");
    let error = $state("");

    // Reset the form on every (re)open. Only props are read here, so editing a
    // field never retriggers the reset.
    $effect(() => {
        if (open) {
            title = "";
            description = "";
            start = today;
            end = "";
            priority = defaultPriority;
            error = "";
            // The dialog is created with this update; focus once the title
            // input exists so the user can type immediately.
            void tick().then(() => titleInput?.focus());
        }
    });

    function handleSubmit(event: SubmitEvent): void {
        event.preventDefault();
        if (title.trim() === "") {
            error = t("errorTitleRequired", "请输入任务标题");
            return;
        }
        if (!isDateStr(start)) {
            error = t("errorStartRequired", "请选择有效的开始日期");
            return;
        }
        if (end !== "" && (!isDateStr(end) || compareDates(end, start) < 0)) {
            error = t("errorEndBeforeStart", "结束日期不能早于开始日期");
            return;
        }
        error = "";
        onSubmit({ title, start, end, priority, description });
    }

    function handlePriorityChange(event: Event): void {
        priority = (event.currentTarget as HTMLSelectElement).value as Priority;
    }
</script>

{#if open}
    <div class="task-dialog-backdrop">
        <form class="task-dialog" data-testid="create-task-form" onsubmit={handleSubmit}>
            <h2 class="task-dialog-title">{t("newTask")}</h2>

            <label class="task-dialog-field">
                <span>{t("title")}</span>
                <input
                    data-testid="title-input"
                    type="text"
                    bind:this={titleInput}
                    bind:value={title}
                />
            </label>

            <label class="task-dialog-field">
                <span>{t("description")}</span>
                <textarea
                    data-testid="description-input"
                    rows="3"
                    placeholder={t("descriptionPlaceholder")}
                    bind:value={description}
                ></textarea>
            </label>

            <label class="task-dialog-field">
                <span>{t("startDate")}</span>
                <input data-testid="start-input" type="date" bind:value={start} />
            </label>

            <label class="task-dialog-field">
                <span>{t("endDate")}</span>
                <input data-testid="end-input" type="date" bind:value={end} />
            </label>

            <label class="task-dialog-field">
                <span>{t("priority")}</span>
                <select
                    data-testid="priority-select"
                    value={priority}
                    onchange={handlePriorityChange}
                >
                    <option value="0">
                        {formatPriorityLabel("0", $settingsStore.priorityLabels["0"])}
                    </option>
                    <option value="1">
                        {formatPriorityLabel("1", $settingsStore.priorityLabels["1"])}
                    </option>
                    <option value="2">
                        {formatPriorityLabel("2", $settingsStore.priorityLabels["2"])}
                    </option>
                </select>
            </label>

            {#if error}
                <div class="task-dialog-error" data-testid="form-error" role="alert">
                    {error}
                </div>
            {/if}

            <div class="task-dialog-actions">
                <button
                    class="kanban-button"
                    data-testid="cancel-button"
                    type="button"
                    onclick={onCancel}
                >
                    {t("cancel")}
                </button>
                <button
                    class="kanban-button kanban-button-primary"
                    data-testid="submit-button"
                    type="submit"
                >
                    {t("create")}
                </button>
            </div>
        </form>
    </div>
{/if}

<style>
    .task-dialog-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgb(0 0 0 / 35%);
    }

    .task-dialog {
        display: flex;
        flex-direction: column;
        gap: 12px;
        width: min(420px, calc(100vw - 32px));
        padding: 20px;
        border-radius: 8px;
        background: var(--b3-theme-background, #fff);
        box-shadow: 0 8px 32px rgb(0 0 0 / 25%);
    }

    .task-dialog-title {
        margin: 0;
        font-size: 16px;
    }

    .task-dialog-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
    }

    .task-dialog-field input,
    .task-dialog-field select {
        padding: 4px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font-size: 13px;
    }

    .task-dialog-error {
        color: #e5534b;
        font-size: 12px;
    }

    .task-dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }
</style>
