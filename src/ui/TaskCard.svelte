<script lang="ts">
    import { formatPriorityLabel, t } from "@/i18n";
    import { formatMmDd, isOverdueRange, todayStr } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import type { Task } from "@/model/tasks";

    let { task }: { task: Task } = $props();

    // `today` is captured once per mounted card; the board refreshes often
    // enough that a stale day across midnight is not a concern here.
    const today = todayStr();

    const overdue = $derived(
        (task.status === "todo" || task.status === "doing") &&
            isOverdueRange(task.start, task.end, today)
    );
    const dateText = $derived(
        task.end === ""
            ? formatMmDd(task.start)
            : `${formatMmDd(task.start)} → ${formatMmDd(task.end)}`
    );
    const priorityText = $derived(
        formatPriorityLabel(task.priority, $settingsStore.priorityLabels[task.priority])
    );
</script>

<div
    class="task-card priority-{task.priority}"
    data-testid="task-{task.id}"
    draggable="true"
>
    <span class="task-card-priority-bar" aria-hidden="true"></span>
    <div class="task-card-content">
        <div class="task-card-heading">
            <span class="task-card-priority-label">{priorityText}</span>
            <span class="task-card-title" title={task.title}>{task.title}</span>
        </div>
        {#if task.description}
            <div class="task-card-description" data-testid="task-description-{task.id}">
                {task.description}
            </div>
        {/if}
        <div class="task-card-dates" class:overdue>{dateText}</div>
        <div
            class="task-card-progress"
            data-testid="task-progress-{task.id}"
            role="progressbar"
            aria-label={t("progress", "进度")}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={task.progress}
        >
            <span class="task-card-progress-track">
                <span
                    class="task-card-progress-fill"
                    style="width: {task.progress}%"
                ></span>
            </span>
            <span class="task-card-progress-value">{task.progress}%</span>
        </div>
        <div class="task-card-meta">
            <span class="task-card-logs">{task.logCount} {t("logs")}</span>
            <span class="task-card-source">{formatMmDd(task.docDate)}</span>
        </div>
    </div>
</div>
