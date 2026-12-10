<script module lang="ts">
    // Radio groups need a name unique to each mounted dialog; a module counter
    // keeps static previews and remounted instances from sharing one.
    let dialogSeq = 0;
</script>

<script lang="ts">
    import { formatMonthShortLabel, t, tf } from "@/i18n";
    import type { DateStr } from "@/model/dates";
    import {
        countExportNotes,
        exportFileName,
        exportYearOptions,
        filterTasksByRange,
        isExportRangeInvalid
    } from "@/model/export";
    import type { ExportLogOrder, ExportRange } from "@/model/export";
    import type { Task } from "@/model/tasks";

    let {
        open,
        tasks,
        today,
        onSubmit,
        onCancel
    }: {
        open: boolean;
        tasks: Task[];
        today: DateStr;
        onSubmit(options: {
            range: ExportRange;
            logOrder: ExportLogOrder;
            includeAuto: boolean;
        }): Promise<boolean>;
        onCancel(): void;
    } = $props();

    const MONTHS: ReadonlyArray<string> = [
        "01",
        "02",
        "03",
        "04",
        "05",
        "06",
        "07",
        "08",
        "09",
        "10",
        "11",
        "12"
    ];
    const radioName = `export-range-${++dialogSeq}`;

    let mode = $state<"all" | "range">("all");
    let startYear = $state("");
    let startMonth = $state("01");
    let endYear = $state("");
    let endMonth = $state("12");
    let logOrder = $state<ExportLogOrder>("desc");
    let includeAuto = $state(false);
    let submitting = $state(false);

    // Reset the form on every (re)open; only props are read here, so changing
    // an option never retriggers the reset.
    $effect(() => {
        if (open) {
            const year = today.slice(0, 4);
            mode = "all";
            startYear = year;
            startMonth = "01";
            endYear = year;
            endMonth = "12";
            logOrder = "desc";
            includeAuto = false;
            submitting = false;
        }
    });

    const range = $derived<ExportRange>({
        mode,
        startYear,
        startMonth,
        endYear,
        endMonth
    });
    const filtered = $derived(filterTasksByRange(tasks, range));
    const invalid = $derived(isExportRangeInvalid(range));
    const years = $derived(exportYearOptions(tasks, today));
    const fileName = $derived(exportFileName(range, today));

    const countText = $derived.by(() => {
        if (invalid) {
            return t("exportRangeInvalid", "开始年月不能晚于结束年月");
        }
        if (filtered.length === 0) {
            return t("exportRangeEmpty", "该范围内没有任务");
        }
        return tf("exportCount", {
            tasks: filtered.length,
            notes: countExportNotes(filtered)
        });
    });

    const confirmText = $derived.by(() => {
        if (submitting) {
            return t("exporting", "正在导出…");
        }
        if (invalid) {
            return t("exportInvalidButton", "范围无效");
        }
        if (filtered.length === 0) {
            return t("exportEmptyButton", "范围为空");
        }
        return tf("exportConfirm", { count: filtered.length });
    });

    async function handleSubmit(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (submitting || invalid || filtered.length === 0) {
            return;
        }
        submitting = true;
        try {
            await onSubmit({ range, logOrder, includeAuto });
        } finally {
            submitting = false;
        }
    }

    function handleBackdropClick(event: MouseEvent): void {
        if (event.target === event.currentTarget && !submitting) {
            onCancel();
        }
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (open && event.key === "Escape" && !submitting) {
            onCancel();
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="export-dialog-backdrop" onclick={handleBackdropClick}>
        <form
            class="export-dialog"
            data-testid="export-dialog"
            onsubmit={handleSubmit}
        >
            <div>
                <h2 class="export-dialog-title">{t("exportDialogTitle", "导出日记任务")}</h2>
                <p class="export-dialog-subtitle">
                    {t("exportDialogSubtitle", "按任务所在日记的日期筛选，导出为单个 Markdown 文件。")}
                </p>
            </div>

            <section class="export-dialog-section">
                <p class="export-dialog-label">{t("exportRangeSection", "范围")}</p>
                <div class="export-range-options">
                    <label class="export-range-option">
                        <input
                            type="radio"
                            name={radioName}
                            value="all"
                            data-testid="export-range-all"
                            bind:group={mode}
                        />
                        <span>{t("exportRangeAll", "全部任务")}</span>
                    </label>
                    <label class="export-range-option">
                        <input
                            type="radio"
                            name={radioName}
                            value="range"
                            data-testid="export-range-custom"
                            bind:group={mode}
                        />
                        <span>{t("exportRangeCustom", "指定范围")}</span>
                    </label>
                </div>

                {#if mode === "range"}
                    <div class="export-range-details" data-testid="export-range-details">
                        <div class="export-range-bound">
                            <span class="export-range-bound-label">{t("exportRangeFrom", "从")}</span>
                            <select
                                class="export-select"
                                data-testid="export-start-year"
                                aria-label={t("exportStartYear", "开始年份")}
                                bind:value={startYear}
                            >
                                {#each years as year (year)}
                                    <option value={year}>{tf("exportYearOption", { year })}</option>
                                {/each}
                            </select>
                            <select
                                class="export-select"
                                data-testid="export-start-month"
                                aria-label={t("exportStartMonth", "开始月份")}
                                bind:value={startMonth}
                            >
                                <option value="">{t("exportWholeYear", "全年")}</option>
                                {#each MONTHS as month (month)}
                                    <option value={month}>{formatMonthShortLabel(`2026-${month}`)}</option>
                                {/each}
                            </select>
                        </div>
                        <div class="export-range-bound">
                            <span class="export-range-bound-label">{t("exportRangeTo", "至")}</span>
                            <select
                                class="export-select"
                                data-testid="export-end-year"
                                aria-label={t("exportEndYear", "结束年份")}
                                bind:value={endYear}
                            >
                                {#each years as year (year)}
                                    <option value={year}>{tf("exportYearOption", { year })}</option>
                                {/each}
                            </select>
                            <select
                                class="export-select"
                                data-testid="export-end-month"
                                aria-label={t("exportEndMonth", "结束月份")}
                                bind:value={endMonth}
                            >
                                <option value="">{t("exportWholeYear", "全年")}</option>
                                {#each MONTHS as month (month)}
                                    <option value={month}>{formatMonthShortLabel(`2026-${month}`)}</option>
                                {/each}
                            </select>
                        </div>
                    </div>
                {/if}

                <p
                    class="export-range-count"
                    class:is-error={invalid}
                    class:is-empty={!invalid && filtered.length === 0}
                    data-testid="export-range-count"
                    aria-live="polite"
                >{countText}</p>
            </section>

            <section class="export-dialog-section">
                <p class="export-dialog-label">
                    {t("exportLogSection", "任务进展记录")}
                </p>
                <div class="export-dialog-row">
                    <span class="export-dialog-row-label">{t("exportLogOrder", "排序")}</span>
                    <div
                        class="export-order-switch"
                        role="group"
                        aria-label={t("exportLogOrderLabel", "导出进展排序")}
                    >
                        <button
                            class="export-order-option"
                            class:is-active={logOrder === "desc"}
                            data-testid="export-order-desc"
                            type="button"
                            aria-pressed={logOrder === "desc"}
                            onclick={() => (logOrder = "desc")}
                        >{t("orderNewest", "最新在前")}</button>
                        <button
                            class="export-order-option"
                            class:is-active={logOrder === "asc"}
                            data-testid="export-order-asc"
                            type="button"
                            aria-pressed={logOrder === "asc"}
                            onclick={() => (logOrder = "asc")}
                        >{t("orderOldest", "最早在前")}</button>
                    </div>
                </div>
                <label class="export-auto">
                    <input
                        type="checkbox"
                        data-testid="export-include-auto"
                        bind:checked={includeAuto}
                    />
                    <span>
                        {t("exportIncludeAuto", "包含自动记录")}
                        <small>
                            {t("exportIncludeAutoHint", "状态变化、进度调整时自动生成的进展")}
                        </small>
                    </span>
                </label>
            </section>

            <section class="export-dialog-section">
                <p class="export-dialog-label">{t("exportSaveSection", "保存")}</p>
                <p class="export-save-hint">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                        <circle
                            cx="8"
                            cy="8"
                            r="6.2"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.3"
                        />
                        <path
                            d="M8 7.2v4"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.4"
                            stroke-linecap="round"
                        />
                        <circle cx="8" cy="4.9" r="0.9" fill="currentColor" />
                    </svg>
                    <span>
                        {t("exportSaveHint", "点击导出后会弹出系统保存对话框，可选择保存位置和文件名。")}
                    </span>
                </p>
                <div class="export-file-name">
                    <span>{t("exportFileNameLabel", "文件名")}</span>
                    <strong data-testid="export-filename">{fileName}</strong>
                </div>
            </section>

            <div class="export-dialog-actions">
                <button
                    class="kanban-button"
                    data-testid="export-cancel-button"
                    type="button"
                    onclick={onCancel}
                >
                    {t("cancel", "取消")}
                </button>
                <button
                    class="kanban-button kanban-button-primary"
                    data-testid="export-confirm-button"
                    type="submit"
                    disabled={submitting || invalid || filtered.length === 0}
                >
                    {confirmText}
                </button>
            </div>
        </form>
    </div>
{/if}

<style>
    .export-dialog-backdrop {
        position: fixed;
        inset: 0;
        z-index: 30;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgb(0 0 0 / 35%);
    }

    .export-dialog {
        display: flex;
        flex-direction: column;
        gap: 0;
        box-sizing: border-box;
        width: min(460px, calc(100vw - 32px));
        max-height: calc(100vh - 32px);
        padding: 20px;
        overflow-y: auto;
        border-radius: 8px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        box-shadow: 0 8px 32px rgb(0 0 0 / 25%);
    }

    .export-dialog-title {
        margin: 0;
        font-size: 16px;
    }

    .export-dialog-subtitle {
        margin: 4px 0 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
        line-height: 1.6;
    }

    .export-dialog-section {
        margin-top: 16px;
        padding-top: 14px;
        border-top: 1px solid var(--b3-border-color, #d7dae0);
    }

    .export-dialog-label {
        margin: 0 0 8px;
        font-size: 12px;
        font-weight: 600;
    }

    .export-range-options {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .export-range-option {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        cursor: pointer;
    }

    .export-range-option input,
    .export-auto input {
        margin: 0;
        accent-color: var(--daily-todo-accent);
    }

    .export-range-details {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin: 9px 0 0 22px;
    }

    .export-range-bound {
        display: flex;
        align-items: center;
        gap: 6px;
    }

    .export-range-bound-label {
        width: 16px;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
    }

    .export-select {
        height: 28px;
        padding: 0 6px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font-size: 12px;
    }

    .export-range-count {
        margin: 9px 0 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
    }

    .export-range-count.is-error {
        color: #e5534b;
    }

    .export-range-count.is-empty {
        color: #b45309;
    }

    .export-dialog-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .export-dialog-row-label {
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
    }

    .export-order-switch {
        display: inline-flex;
        gap: 2px;
        padding: 2px;
        border-radius: 6px;
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .export-order-option {
        padding: 2px 8px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: var(--b3-theme-on-surface, #6b7280);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .export-order-option.is-active {
        background: var(--b3-theme-background, #fff);
        color: var(--daily-todo-accent);
        font-weight: 600;
        box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
    }

    .export-order-option:focus-visible {
        outline: 2px solid var(--daily-todo-accent);
        outline-offset: 1px;
    }

    .export-auto {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin-top: 10px;
        font-size: 13px;
        cursor: pointer;
    }

    .export-auto input {
        flex: 0 0 auto;
        margin-top: 2px;
    }

    .export-auto small {
        display: block;
        margin-top: 2px;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 11.5px;
        line-height: 1.55;
    }

    .export-save-hint {
        display: flex;
        align-items: flex-start;
        gap: 7px;
        margin: 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
        line-height: 1.65;
    }

    .export-save-hint svg {
        flex: 0 0 auto;
        width: 13px;
        height: 13px;
        margin-top: 2px;
        color: var(--daily-todo-accent);
    }

    .export-file-name {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 10px;
        padding: 6px 9px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: var(--b3-theme-surface, #f2f3f5);
        font-size: 12px;
    }

    .export-file-name span {
        flex: 0 0 auto;
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .export-file-name strong {
        overflow-wrap: anywhere;
        font-weight: 500;
    }

    .export-dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 18px;
    }
</style>
