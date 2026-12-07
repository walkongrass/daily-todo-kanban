<script lang="ts">
    import { filterStripTasks } from "@/model/tasks";
    import type { DateStr } from "@/model/dates";
    import { taskState } from "@/stores/taskStore";
    import Strip from "@/ui/Strip.svelte";

    let {
        docId,
        docDate,
        includeDone,
        collapsed,
        onToggleCollapse,
        onToggleDone,
        onOpenTask
    }: {
        docId: string;
        docDate: DateStr;
        includeDone: boolean;
        collapsed: boolean;
        onToggleCollapse(): void;
        onToggleDone(taskId: string, done: boolean): void;
        onOpenTask(taskId: string): void;
    } = $props();

    // Subscribing to the store here (rather than querying once at injection
    // time) is what makes the strip update after kanban/WS writes, with no
    // re-injection needed.
    const tasks = $derived(filterStripTasks($taskState.tasks, docId, docDate, includeDone));
</script>

{#if tasks.length > 0}
    <Strip
        {tasks}
        {collapsed}
        date={docDate}
        {onToggleCollapse}
        {onToggleDone}
        {onOpenTask}
    />
{/if}
