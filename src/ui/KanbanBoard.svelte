<script lang="ts">
    import { onDestroy } from "svelte";
    import { formatMonthLabel, formatPriorityLabel, t } from "@/i18n";
    import { compareDates } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import { filterTasks, groupTasksByMonth, sortTasks } from "@/model/tasks";
    import type { Priority, Task, TaskFilter, TaskStatus } from "@/model/tasks";
    import TaskCard from "@/ui/TaskCard.svelte";
    import TimelineView from "@/ui/TimelineView.svelte";

    let {
        tasks,
        filter,
        loading,
        error,
        notebookConfigured,
        onFilterChange,
        onCreate,
        onOpenDetail,
        onCloseDetail,
        onOpenSource,
        onStatusChange,
        onRefresh,
        onExport,
        onOpenSettings
    }: {
        tasks: Task[];
        filter: TaskFilter;
        loading: boolean;
        error: string;
        notebookConfigured: boolean;
        onFilterChange(patch: Partial<TaskFilter>): void;
        onCreate(): void;
        onOpenDetail(taskId: string): void;
        onCloseDetail(): void;
        onOpenSource(taskId: string): void;
        onStatusChange(taskId: string, status: TaskStatus): void;
        onRefresh(): void;
        onExport(): void;
        onOpenSettings(): void;
    } = $props();

    let view = $state<"board" | "timeline">("board");

    const COLUMN_DEFS: ReadonlyArray<{ status: TaskStatus; labelKey: string }> = [
        { status: "todo", labelKey: "columnTodo" },
        { status: "doing", labelKey: "columnDoing" },
        { status: "done", labelKey: "columnDone" },
        { status: "cancelled", labelKey: "columnCancelled" }
    ];

    // Finished tasks are stacked under a header per start month. Todo and
    // doing stay flat: they are the working set and intentionally unbounded.
    const GROUPED_STATUSES: ReadonlySet<TaskStatus> = new Set(["done", "cancelled"]);

    const visibleTasks = $derived(filterTasks(tasks, filter));

    const columns = $derived.by(() => {
        return COLUMN_DEFS.map((definition) => {
            const columnTasks = sortTasks(
                visibleTasks.filter((task) => task.status === definition.status)
            );
            const grouped = GROUPED_STATUSES.has(definition.status);
            return {
                status: definition.status,
                label: t(definition.labelKey),
                tasks: columnTasks,
                grouped,
                groups: grouped ? groupTasksByMonth(columnTasks) : []
            };
        });
    });

    // Explicit expand/collapse choices, keyed by `status:month`. Months without
    // an entry default to expanded only when they are the newest group.
    let expandedMonths = $state<Record<string, boolean>>({});

    function monthStateKey(status: TaskStatus, month: string): string {
        return `${status}:${month}`;
    }

    function isMonthExpanded(status: TaskStatus, month: string): boolean {
        // Every month starts collapsed; only an explicit expand or a drop into
        // the column opens one for this session.
        return expandedMonths[monthStateKey(status, month)] ?? false;
    }

    function toggleMonth(status: TaskStatus, month: string, expanded: boolean): void {
        expandedMonths[monthStateKey(status, month)] = !expanded;
    }

    function expandMonthFor(status: TaskStatus, start: string): void {
        if (GROUPED_STATUSES.has(status)) {
            expandedMonths[monthStateKey(status, start.slice(0, 7))] = true;
        }
    }

    function handleScopeChange(event: Event): void {
        const value = (event.currentTarget as HTMLSelectElement).value;
        onFilterChange({ scope: value as TaskFilter["scope"] });
    }

    function handlePriorityChange(event: Event): void {
        const value = (event.currentTarget as HTMLSelectElement).value;
        onFilterChange({ priority: value as Priority | "all" });
    }

    function handleSearchInput(event: Event): void {
        onFilterChange({ search: (event.currentTarget as HTMLInputElement).value });
    }

    // A click opens the detail only after a short delay so that a double-click
    // can cancel it and open the source note instead. At most one timer is
    // pending: the second click of a double-click replaces the first one.
    const CLICK_DELAY_MS = 250;
    let clickTimer: ReturnType<typeof setTimeout> | null = null;

    function clearClickTimer(): void {
        if (clickTimer !== null) {
            clearTimeout(clickTimer);
            clickTimer = null;
        }
    }

    onDestroy(clearClickTimer);

    // Task cards are presentational; the board owns their interactions so the
    // card component stays a pure `{ task }` view. Cards are matched by class:
    // nested description/progress testids also start with `task-`.
    function handleColumnClick(event: MouseEvent): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        const card = event.target.closest<HTMLElement>(".task-card");
        if (card === null) {
            return;
        }
        const taskId = (card.dataset.testid ?? "").slice("task-".length);
        clearClickTimer();
        clickTimer = setTimeout(() => {
            clickTimer = null;
            onOpenDetail(taskId);
        }, CLICK_DELAY_MS);
    }

    // Clicking blank board space closes the detail drawer. Cards and the top
    // bar keep their own behavior; clearing the pending card-click timer
    // prevents a detail from opening right after the blank click.
    function handleBoardClick(event: MouseEvent): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        if (event.target.closest(".task-card, .kanban-topbar, .task-month-header")) {
            return;
        }
        clearClickTimer();
        onCloseDetail();
    }

    function handleColumnDblClick(event: MouseEvent, status: TaskStatus): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        // Never let the first click's timer open the detail as well.
        clearClickTimer();
        const card = event.target.closest<HTMLElement>(".task-card");
        if (card !== null) {
            onOpenSource((card.dataset.testid ?? "").slice("task-".length));
            return;
        }
        // Blank space in the todo column creates a task; other columns and the
        // header must not react.
        if (status !== "todo" || event.target.closest(".kanban-column-body") === null) {
            return;
        }
        onCreate();
    }

    // Drag and drop: dragstart is delegated from each column container, while
    // the dragged id also stays in a local variable as a jsdom fallback (jsdom
    // does not always provide a DataTransfer on synthetic drag events).
    let draggingId = "";
    let dragOverStatus = $state<TaskStatus | null>(null);

    function handleDragStart(event: DragEvent): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        const card = event.target.closest<HTMLElement>(".task-card");
        if (card === null) {
            return;
        }
        draggingId = (card.dataset.testid ?? "").slice("task-".length);
        event.dataTransfer?.setData("text/plain", draggingId);
    }

    function handleDragOver(event: DragEvent, status: TaskStatus): void {
        event.preventDefault();
        dragOverStatus = status;
    }

    function handleDragLeave(event: DragEvent, status: TaskStatus): void {
        // Moving between children of the same column also fires dragleave;
        // ignore those so the highlight does not flicker.
        const related = event.relatedTarget;
        if (related instanceof Node && (event.currentTarget as HTMLElement).contains(related)) {
            return;
        }
        if (dragOverStatus === status) {
            dragOverStatus = null;
        }
    }

    function handleDrop(event: DragEvent, status: TaskStatus): void {
        event.preventDefault();
        dragOverStatus = null;
        const taskId = event.dataTransfer?.getData("text/plain") || draggingId;
        draggingId = "";
        if (taskId === "") {
            return;
        }
        const draggedTask = tasks.find((task) => task.id === taskId);
        if (draggedTask === undefined || draggedTask.status === status) {
            return;
        }
        // Completing a future-dated task moves its start to today; mirror that
        // date rule so the month group that will receive the card is open.
        const nextStart =
            status === "done" && compareDates(draggedTask.start, filter.today) > 0
                ? filter.today
                : draggedTask.start;
        expandMonthFor(status, nextStart);
        onStatusChange(taskId, status);
    }

    function handleDragEnd(): void {
        draggingId = "";
        dragOverStatus = null;
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
<div class="kanban-board">
    <header class="kanban-topbar">
        <div class="kanban-topbar-left">
            <h1 class="kanban-title">{t("topBarTitle")}</h1>
            <nav class="view-switch" aria-label={t("viewSwitch")}>
                <button
                    class="view-option"
                    class:is-active={view === "board"}
                    type="button"
                    data-testid="view-board"
                    aria-current={view === "board" ? "page" : undefined}
                    onclick={() => (view = "board")}
                >{t("viewBoard")}</button>
                <button
                    class="view-option"
                    class:is-active={view === "timeline"}
                    type="button"
                    data-testid="view-timeline"
                    aria-current={view === "timeline" ? "page" : undefined}
                    onclick={() => (view = "timeline")}
                >{t("viewTimeline")}</button>
            </nav>
        </div>
        <div class="kanban-filters">
            <select
                class="kanban-select"
                data-testid="filter-scope"
                aria-label={t("filterAll")}
                value={filter.scope}
                onchange={handleScopeChange}
            >
                <option value="all">{t("filterAll")}</option>
                <option value="today">{t("filterToday")}</option>
                <option value="week">{t("filterWeek")}</option>
                <option value="overdue">{t("filterOverdue")}</option>
            </select>
            <select
                class="kanban-select"
                data-testid="filter-priority"
                aria-label={t("priorityAll")}
                value={filter.priority}
                onchange={handlePriorityChange}
            >
                <option value="all">{t("priorityAll")}</option>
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
            <input
                class="kanban-search"
                data-testid="filter-search"
                type="search"
                aria-label={t("searchPlaceholder")}
                placeholder={t("searchPlaceholder")}
                value={filter.search}
                oninput={handleSearchInput}
                onchange={handleSearchInput}
            />
            <button
                class="kanban-button"
                data-testid="refresh-button"
                type="button"
                disabled={loading}
                onclick={onRefresh}
            >
                {t("refresh")}
            </button>
            <button
                class="kanban-button kanban-button-export"
                data-testid="export-button"
                type="button"
                disabled={loading}
                onclick={onExport}
            >
                <svg
                    class="kanban-button-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                >
                    <path
                        d="M8 2.2v7.2m0 0L5 6.6m3 2.8 3-2.8M3.2 11.2v2.2h9.6v-2.2"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    />
                </svg>
                <span>{t("export", "导出")}</span>
            </button>
            <button
                class="kanban-button kanban-button-primary"
                data-testid="create-button"
                type="button"
                onclick={onCreate}
            >
                {t("newTask")}
            </button>
        </div>
    </header>

    {#if !notebookConfigured}
        <div class="notebook-banner" data-testid="notebook-banner">
            <span class="notebook-banner-text">{t("notebookNotConfigured")}</span>
            <button class="kanban-button" type="button" onclick={onOpenSettings}>
                {t("openSettings")}
            </button>
        </div>
    {/if}

    {#if loading}
        <div class="board-status" data-testid="board-loading">{t("loading")}</div>
    {/if}

    {#if error}
        <div class="board-status board-status-error" data-testid="board-error">
            <span>{t("loadFailed")}: {error}</span>
            <button
                class="kanban-button"
                data-testid="retry-button"
                type="button"
                onclick={onRefresh}
            >
                {t("retry")}
            </button>
        </div>
    {/if}

    {#if view === "board"}
        <div class="kanban-columns" onclick={handleBoardClick}>
        {#each columns as column (column.status)}
            <!-- Card interactions are delegated per column: clicks open the
                 detail, drags start on a card and drops know their target. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
            <section
                class="kanban-column"
                class:drag-over={dragOverStatus === column.status}
                data-testid="column-{column.status}"
                role="group"
                onclick={handleColumnClick}
                ondblclick={(event) => handleColumnDblClick(event, column.status)}
                ondragstart={handleDragStart}
                ondragend={handleDragEnd}
                ondragover={(event) => handleDragOver(event, column.status)}
                ondragleave={(event) => handleDragLeave(event, column.status)}
                ondrop={(event) => handleDrop(event, column.status)}
            >
                <header class="kanban-column-header">
                    <span class="kanban-column-title">{column.label}</span>
                    <span class="kanban-column-count">{column.tasks.length}</span>
                </header>
                {#if column.grouped}
                    <div class="kanban-column-body kanban-column-body-monthly">
                        {#each column.groups as group (group.month)}
                            {@const expanded = isMonthExpanded(
                                column.status,
                                group.month
                            )}
                            <section
                                class="task-month-group"
                                class:is-expanded={expanded}
                                data-month={group.month}
                                data-testid="month-{column.status}-{group.month}"
                            >
                                <button
                                    class="task-month-header"
                                    type="button"
                                    data-testid="month-header-{column.status}-{group.month}"
                                    aria-expanded={expanded}
                                    aria-controls="month-cards-{column.status}-{group.month}"
                                    onclick={() =>
                                        toggleMonth(column.status, group.month, expanded)}
                                >
                                    <svg
                                        class="task-month-chevron"
                                        width="14"
                                        height="14"
                                        viewBox="0 0 16 16"
                                        aria-hidden="true"
                                    >
                                        <path
                                            d="M6 4l4 4-4 4"
                                            fill="none"
                                            stroke="currentColor"
                                            stroke-width="1.6"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                        />
                                    </svg>
                                    <span class="task-month-name">
                                        {formatMonthLabel(group.month)}
                                    </span>
                                    {#if group.month === filter.today.slice(0, 7)}
                                        <span class="task-month-chip">
                                            {t("monthCurrent")}
                                        </span>
                                    {/if}
                                    <span class="task-month-count">{group.tasks.length}</span>
                                </button>
                                <div
                                    class="task-month-cards"
                                    id="month-cards-{column.status}-{group.month}"
                                    data-testid="month-cards-{column.status}-{group.month}"
                                    aria-hidden={!expanded}
                                >
                                    <div class="task-month-cards-inner">
                                        {#each group.tasks as task (task.id)}
                                            <TaskCard {task} />
                                        {/each}
                                    </div>
                                </div>
                            </section>
                        {/each}
                        {#if column.groups.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {:else}
                    <div class="kanban-column-body">
                        {#each column.tasks as task (task.id)}
                            <TaskCard {task} />
                        {/each}
                        {#if column.tasks.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {/if}
            </section>
        {/each}
        </div>
    {:else}
        <TimelineView tasks={visibleTasks} {filter} onOpenDetail={onOpenDetail} />
    {/if}
</div>

<style>
    .kanban-button-export {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    .kanban-button-icon {
        flex: 0 0 auto;
    }

    .kanban-column.drag-over {
        background: var(--b3-theme-primary-light, #e8f0fe);
        outline: 2px dashed var(--b3-theme-primary, #3b82f6);
        outline-offset: -2px;
    }
</style>
