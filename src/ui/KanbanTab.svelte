<script lang="ts">
    import { onMount } from "svelte";
    import { get } from "svelte/store";
    import { showMessage } from "siyuan";
    import { t } from "@/i18n";
    import { todayStr } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import { createTask, setTaskStatus } from "@/model/taskActions";
    import type { CreateTaskInput } from "@/model/taskActions";
    import type { TaskFilter, TaskStatus } from "@/model/tasks";
    import { applyTask, refreshTasks, scheduleRefresh, taskState } from "@/stores/taskStore";
    import CreateTaskDialog from "@/ui/CreateTaskDialog.svelte";
    import KanbanBoard from "@/ui/KanbanBoard.svelte";

    let { onOpenSettings }: { onOpenSettings: () => void } = $props();

    let settings = $state(get(settingsStore));
    let board = $state(get(taskState));
    let filter = $state<TaskFilter>({
        scope: "all",
        priority: "all",
        search: "",
        today: todayStr()
    });
    let dialogOpen = $state(false);
    let submitting = $state(false);

    // Placeholder selection until Task 17 mounts the TaskDetail drawer.
    let selectedTaskId = $state<string | null>(null);

    onMount(() => {
        const unsubscribeSettings = settingsStore.subscribe((value) => {
            const previousNotebook = settings.dailyNoteNotebook;
            settings = value;
            if (value.dailyNoteNotebook !== previousNotebook) {
                // Empty notebook falls through to refreshTasks(""), which clears
                // the board; KanbanBoard shows the setup banner.
                void refreshTasks(value.dailyNoteNotebook);
            }
        });
        const unsubscribeTasks = taskState.subscribe((value) => {
            board = value;
        });

        if (settings.dailyNoteNotebook) {
            void refreshTasks(settings.dailyNoteNotebook);
        } else {
            // The store outlives individual tabs; clear tasks left by a
            // previously configured notebook.
            void refreshTasks("");
        }

        return () => {
            unsubscribeSettings();
            unsubscribeTasks();
        };
    });

    function handleFilterChange(patch: Partial<TaskFilter>): void {
        filter = { ...filter, ...patch };
    }

    function handleRefresh(): void {
        if (settings.dailyNoteNotebook) {
            void refreshTasks(settings.dailyNoteNotebook);
        }
    }

    function handleCreate(): void {
        if (!settings.dailyNoteNotebook) {
            showMessage(t("notebookNotConfigured"), 4000, "error");
            return;
        }
        dialogOpen = true;
    }

    async function handleCreateSubmit(input: CreateTaskInput): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        if (!notebook || submitting) {
            return;
        }
        submitting = true;
        try {
            const created = await createTask(notebook, input);
            applyTask(created);
            // SQL lags writes by 1.5-3s; reconcile after the index catches up.
            scheduleRefresh(notebook, 3500);
            dialogOpen = false;
        } catch (err) {
            // Nothing was applied optimistically, so the board stays consistent.
            showMessage(`${t("createFailed", "新建任务失败")}: ${String(err)}`, 5000, "error");
        } finally {
            submitting = false;
        }
    }

    async function handleStatusChange(taskId: string, status: TaskStatus): Promise<void> {
        const notebook = settings.dailyNoteNotebook;
        const task = board.tasks.find((item) => item.id === taskId);
        if (!task || !notebook || task.status === status) {
            return;
        }
        try {
            const updated = await setTaskStatus(task, status);
            applyTask(updated);
            scheduleRefresh(notebook, 3500);
        } catch (err) {
            showMessage(`${t("statusChangeFailed", "更新任务状态失败")}: ${String(err)}`, 5000, "error");
            // Re-read from the kernel: the optimistic state was never applied,
            // so this only reconciles with any external change.
            void refreshTasks(notebook);
        }
    }

    function handleCancel(): void {
        dialogOpen = false;
    }

    function handleOpenDetail(taskId: string): void {
        // Task 17 replaces this with loading logs and opening TaskDetail.
        selectedTaskId = taskId;
    }
</script>

<KanbanBoard
    tasks={board.tasks}
    {filter}
    loading={board.loading}
    error={settings.dailyNoteNotebook ? board.error : ""}
    notebookConfigured={!!settings.dailyNoteNotebook}
    onFilterChange={handleFilterChange}
    onCreate={handleCreate}
    onOpenDetail={handleOpenDetail}
    onStatusChange={handleStatusChange}
    onRefresh={handleRefresh}
    onOpenSettings={onOpenSettings}
/>

<CreateTaskDialog
    open={dialogOpen}
    today={todayStr()}
    defaultPriority={settings.defaultPriority}
    onSubmit={handleCreateSubmit}
    onCancel={handleCancel}
/>
