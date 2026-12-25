<script lang="ts">
    import { tick, untrack } from "svelte";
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
        onCancel,
        mobile = false
    }: {
        open: boolean;
        today: string;
        defaultPriority: Priority;
        onSubmit(input: CreateTaskInput): void;
        onCancel(): void;
        /** Full-screen dialog on the mobile frontend. */
        mobile?: boolean;
    } = $props();

    let title = $state("");
    let titleInput = $state<HTMLInputElement | undefined>(undefined);
    let description = $state("");
    let start = $state("");
    let end = $state("");
    let priority = $state<Priority>("2");
    let error = $state("");
    let remind = $state("");
    let customRemindMode = $state(false);
    let isPrivate = $state(false);

    // Reset the form on every (re)open. Only `open` is tracked: the initial values are
    // read untracked, so a parent re-render (e.g. the settings store emitting a new object,
    // which the v1.7.3 privacy checkbox follows live) never wipes a draft that is being typed.
    $effect(() => {
        if (open) {
            untrack(() => {
                title = "";
                description = "";
                start = today;
                end = "";
                priority = defaultPriority;
                error = "";
                remind = "";
                customRemindMode = false;
                isPrivate = false;
            });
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
        if (remind !== "" && remind < `${start} 00:00`) {
            error = t("reminderBeforeStart", "提醒时间不能早于开始日期");
            return;
        }
        error = "";
        onSubmit({
            title,
            start,
            end,
            priority,
            description,
            ...(remind !== "" ? { remind } : {}),
            ...(privacyEnabled && isPrivate ? { private: true } : {})
        });
    }

    // v1.7.3 (#68): the private-task checkbox follows the privacy master switch — shown and
    // default unchecked only while the switch is on (same rule as the detail's privacy button).
    const privacyEnabled = $derived($settingsStore.privacyEnabled);

    // --- 提醒（新建时可直接设置；一次性绝对时间，不依赖结束日期） -----
    const startFloor = $derived(`${start} 00:00`);
    const dueStamp = $derived(end === "" ? "" : `${end} 09:00`);
    const dayBeforeStamp = $derived(end === "" ? "" : `${shiftDate(end, -1)} 09:00`);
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

    function handleEndChange(event: Event): void {
        const nextEnd = (event.currentTarget as HTMLInputElement).value;
        // Presets follow the end date; custom times stay put.
        if (remind !== "" && end !== "") {
            if (remind === `${end} 09:00`) {
                remind = nextEnd === "" ? remind : `${nextEnd} 09:00`;
            } else if (remind === `${shiftDate(end, -1)} 09:00`) {
                remind =
                    nextEnd === "" ? remind : `${shiftDate(nextEnd, -1)} 09:00`;
            }
        }
        end = nextEnd;
    }

    function handleRemindChange(event: Event): void {
        const value = (event.currentTarget as HTMLSelectElement).value;
        error = "";
        if (value === "custom") {
            customRemindMode = true;
            customDraft =
                remind !== ""
                    ? remind.replace(" ", "T").slice(0, 16)
                    : defaultCustomStamp().replace(" ", "T");
            return;
        }
        customRemindMode = false;
        remind = value === "none" ? "" : value === "due" ? dueStamp : dayBeforeStamp;
    }

    function handleCustomRemindChange(event: Event): void {
        const value = (event.currentTarget as HTMLInputElement).value;
        customDraft = value;
        remind = value === "" ? "" : value.replace("T", " ").slice(0, 16);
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

    function handlePriorityChange(event: Event): void {
        priority = (event.currentTarget as HTMLSelectElement).value as Priority;
    }
</script>

{#if open}
    <div class="task-dialog-backdrop" class:is-mobile={mobile}>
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
                <input
                    data-testid="end-input"
                    type="date"
                    value={end}
                    onchange={handleEndChange}
                />
            </label>

            <label class="task-dialog-field">
                <span>{t("reminderLabel", "提醒")}</span>
                <select
                    data-testid="create-remind"
                    value={remindOption}
                    onchange={handleRemindChange}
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
            {#if remindOption === "custom"}
                <label class="task-dialog-field">
                    <span>{t("reminderCustom")}</span>
                    <input
                        data-testid="create-remind-custom"
                        type="datetime-local"
                        min={`${start}T00:00`}
                        value={customRemindValue()}
                        onchange={handleCustomRemindChange}
                    />
                </label>
            {/if}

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

            {#if privacyEnabled}
                <label class="task-dialog-field task-dialog-private">
                    <span class="task-dialog-private-row">
                        <input
                            data-testid="create-private"
                            type="checkbox"
                            bind:checked={isPrivate}
                        />
                        <span>{t("createPrivateLabel", "隐私任务")}</span>
                    </span>
                    <span class="task-dialog-private-hint">{t("createPrivateHint")}</span>
                </label>
            {/if}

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
    .task-dialog-backdrop.is-mobile {
        align-items: stretch;
        padding: 0;
    }

    .task-dialog-backdrop.is-mobile .task-dialog {
        box-sizing: border-box;
        width: 100%;
        max-width: none;
        height: 100%;
        max-height: none;
        border-radius: 0;
        padding: calc(16px + env(safe-area-inset-top)) 16px
            calc(16px + env(safe-area-inset-bottom));
        overflow-y: auto;
    }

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

    .task-dialog-private {
        gap: 2px;
    }

    .task-dialog-private-row {
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
    }

    .task-dialog-private-row input[type="checkbox"] {
        width: 14px;
        height: 14px;
        margin: 0;
        padding: 0;
    }

    .task-dialog-private-hint {
        padding-left: 20px;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 11.5px;
        line-height: 1.55;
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
