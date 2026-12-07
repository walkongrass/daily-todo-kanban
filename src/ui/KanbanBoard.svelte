<script lang="ts">
    import { onDestroy } from "svelte";
    import { t } from "@/i18n";
    import { filterTasks, sortTasks } from "@/model/tasks";
    import type { Priority, Task, TaskFilter, TaskStatus } from "@/model/tasks";
    import TaskCard from "@/ui/TaskCard.svelte";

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
        onOpenSettings(): void;
    } = $props();

    const COLUMN_DEFS: ReadonlyArray<{ status: TaskStatus; labelKey: string }> = [
        { status: "todo", labelKey: "columnTodo" },
        { status: "doing", labelKey: "columnDoing" },
        { status: "done", labelKey: "columnDone" },
        { status: "cancelled", labelKey: "columnCancelled" }
    ];

    const columns = $derived.by(() => {
        const visible = filterTasks(tasks, filter);
        return COLUMN_DEFS.map((definition) => ({
            status: definition.status,
            label: t(definition.labelKey),
            tasks: sortTasks(visible.filter((task) => task.status === definition.status))
        }));
    });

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
        if (event.target.closest(".task-card, .kanban-topbar")) {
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
        onStatusChange(taskId, status);
    }

    function handleDragEnd(): void {
        draggingId = "";
        dragOverStatus = null;
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
<div class="kanban-board" onclick={handleBoardClick}>
    <header class="kanban-topbar">
        <h1 class="kanban-title">{t("topBarTitle")}</h1>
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
                <option value="0">{t("priority0")}</option>
                <option value="1">{t("priority1")}</option>
                <option value="2">{t("priority2")}</option>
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

    <div class="kanban-columns">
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
                <div class="kanban-column-body">
                    {#each column.tasks as task (task.id)}
                        <TaskCard {task} />
                    {/each}
                    {#if column.tasks.length === 0}
                        <div class="kanban-column-empty">{t("noTasks")}</div>
                    {/if}
                </div>
            </section>
        {/each}
    </div>
</div>

<style>
    .kanban-column.drag-over {
        background: var(--b3-theme-primary-light, #e8f0fe);
        outline: 2px dashed var(--b3-theme-primary, #3b82f6);
        outline-offset: -2px;
    }
</style>
