<script lang="ts">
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

    // Task cards are presentational; the board owns their interactions so the
    // card component stays a pure `{ task }` view.
    function handleColumnClick(event: MouseEvent): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        const card = event.target.closest<HTMLElement>('[data-testid^="task-"]');
        if (card === null) {
            return;
        }
        const testId = card.dataset.testid ?? "";
        onOpenDetail(testId.slice("task-".length));
    }
</script>

<div class="kanban-board">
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
            <!-- Click delegation for the cards inside this column. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
            <section
                class="kanban-column"
                data-testid="column-{column.status}"
                role="group"
                onclick={handleColumnClick}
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
