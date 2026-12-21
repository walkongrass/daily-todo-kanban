<script lang="ts">
    import { filterStripTasks } from "@/model/tasks";
    import type { DateStr } from "@/model/dates";
    import { maskLockedTasks, privacySession } from "@/model/privacy";
    import { settingsStore } from "@/model/settings";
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
    // re-injection needed. Locked private tasks are masked before filtering
    // (spec 1.6.0 §6.1): their title becomes the masked title and the
    // description is emptied, so the strip never receives the real content.
    const tasks = $derived(
        maskLockedTasks(
            filterStripTasks($taskState.tasks, docId, docDate, includeDone),
            $settingsStore.privacyEnabled,
            $privacySession.unlocked
        )
    );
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
