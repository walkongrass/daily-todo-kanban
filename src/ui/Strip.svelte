<script lang="ts">
    import { untrack } from "svelte";
    import { formatPriorityLabel, t } from "@/i18n";
    import { formatMmDd } from "@/model/dates";
    import type { DateStr } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import type { Task } from "@/model/tasks";

    let {
        tasks,
        collapsed,
        date,
        onToggleCollapse,
        onToggleDone,
        onOpenTask
    }: {
        tasks: Task[];
        collapsed: boolean;
        date: DateStr;
        onToggleCollapse(): void;
        onToggleDone(taskId: string, done: boolean): void;
        onOpenTask(taskId: string): void;
    } = $props();

    // The host passes the session's remembered collapsed state once. Toggling
    // is local so the strip works without re-injecting the component, and a
    // later prop change still re-synchronizes it.
    let isCollapsed = $state(untrack(() => collapsed));

    $effect(() => {
        isCollapsed = collapsed;
    });

    function handleToggleCollapse(): void {
        isCollapsed = !isCollapsed;
        onToggleCollapse();
    }

    function dateRange(task: Task): string {
        return task.end === ""
            ? formatMmDd(task.start)
            : `${formatMmDd(task.start)} → ${formatMmDd(task.end)}`;
    }

    function priorityText(task: Task): string {
        return formatPriorityLabel(
            task.priority,
            $settingsStore.priorityLabels[task.priority]
        );
    }

    function handleToggleDone(task: Task, event: Event): void {
        onToggleDone(task.id, (event.currentTarget as HTMLInputElement).checked);
    }
</script>

<div class="todo-strip-panel" data-testid="strip" data-date={date}>
    <div class="todo-strip-header">
        <span class="todo-strip-heading">{t("crossDayTasks")} · {tasks.length}</span>
        <button
            type="button"
            class="todo-strip-toggle"
            data-testid="strip-toggle"
            aria-expanded={!isCollapsed}
            aria-label={t("crossDayTasks")}
            onclick={handleToggleCollapse}
        >{isCollapsed ? "▸" : "▾"}</button>
    </div>
    {#if !isCollapsed}
        <ul class="todo-strip-list">
            {#each tasks as task (task.id)}
                <li
                    class="todo-strip-row"
                    class:done={task.status === "done" || task.status === "cancelled"}
                    data-testid="strip-task-{task.id}"
                >
                    <input
                        type="checkbox"
                        class="todo-strip-checkbox"
                        data-testid="strip-checkbox-{task.id}"
                        checked={task.status === "done"}
                        aria-label={task.title}
                        onchange={(event) => handleToggleDone(task, event)}
                    />
                    <button
                        type="button"
                        class="todo-strip-title"
                        data-testid="strip-title-{task.id}"
                        title={task.title}
                        onclick={() => onOpenTask(task.id)}
                    >{task.title}</button>
                    <span class="todo-strip-dates">{dateRange(task)}</span>
                    <span class="todo-strip-priority priority-{task.priority}">
                        {priorityText(task)}
                    </span>
                    <span class="todo-strip-progress" data-testid="strip-progress-{task.id}"
                        >{task.progress}%</span
                    >
                    <span class="todo-strip-logs">{task.logCount} {t("logs")}</span>
                    <button
                        type="button"
                        class="todo-strip-open"
                        data-testid="strip-open-{task.id}"
                        title={t("openSource")}
                        aria-label={t("openSource")}
                        onclick={() => onOpenTask(task.id)}
                    >↗</button>
                </li>
            {/each}
        </ul>
    {/if}
</div>

<style>
    .todo-strip-panel {
        margin: 8px 16px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: var(--b3-theme-surface, #f7f8fa);
        color: var(--b3-theme-on-background, #1f2328);
        font-size: 13px;
        overflow: hidden;
    }

    .todo-strip-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 10px;
    }

    .todo-strip-heading {
        font-weight: 600;
    }

    .todo-strip-toggle {
        padding: 0 4px;
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 12px;
        line-height: 1;
    }

    .todo-strip-list {
        margin: 0;
        padding: 0 10px 8px;
        list-style: none;
    }

    .todo-strip-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 4px 0;
    }

    .todo-strip-row.done {
        opacity: 0.6;
    }

    .todo-strip-checkbox {
        margin: 0;
        flex: none;
    }

    .todo-strip-title {
        flex: 1;
        min-width: 0;
        padding: 0;
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font: inherit;
        text-align: left;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .todo-strip-title:hover {
        text-decoration: underline;
    }

    .todo-strip-dates,
    .todo-strip-progress,
    .todo-strip-logs {
        color: var(--b3-theme-on-surface, #6b7280);
        white-space: nowrap;
    }

    .todo-strip-progress {
        font-variant-numeric: tabular-nums;
    }

    .todo-strip-priority {
        padding: 0 6px;
        border-radius: 999px;
        font-size: 11px;
        white-space: nowrap;
    }

    .priority-0 {
        background: #fde2e1;
        color: #a4262c;
    }

    .priority-1 {
        background: #fff1cc;
        color: #8a6100;
    }

    .priority-2 {
        background: #e3f1fd;
        color: #1b5e8c;
    }

    .todo-strip-open {
        flex: none;
        padding: 0 4px;
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
    }
</style>
