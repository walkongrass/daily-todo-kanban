<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import { formatMonthLabel, formatPriorityLabel, t, tf } from "@/i18n";
    import type { PendingMeeting } from "@/model/calendar/apply";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingDayLabel } from "@/model/calendar/meetingDays";
    import { compareDates } from "@/model/dates";
    import type { PluginUpdateState } from "@/model/pluginUpdate";
    import { maskLockedTasks, maskTitle, privacySession } from "@/model/privacy";
    import { completionLabel, partitionRecentDone } from "@/model/recentDone";
    import { settingsStore } from "@/model/settings";
    import {
        filterTasks,
        groupTasksByDueDate,
        groupTasksByMonth,
        groupTasksByPriority,
        groupTasksByStartDate,
        sortTasks
    } from "@/model/tasks";
    import type {
        ColumnViewMode,
        Priority,
        Task,
        TaskColumnGroup,
        TaskFilter,
        TaskMonthGroup,
        TaskStatus
    } from "@/model/tasks";
    import { columnViewStore, setColumnViewMode } from "@/stores/columnViewStore";
    import ColumnViewMenu from "@/ui/ColumnViewMenu.svelte";
    import MeetingColumn from "@/ui/MeetingColumn.svelte";
    import TaskCard from "@/ui/TaskCard.svelte";
    import TimelineView from "@/ui/TimelineView.svelte";
    import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";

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
        onCloseMeeting = () => undefined,
        onOpenSource,
        onStatusChange,
        onUndoStatusChange,
        onRefresh,
        onExport,
        onOpenSettings,
        meetings = [],
        calendarVisible = false,
        calendarPending = [],
        calendarSyncing = false,
        calendarFailedAccountIds = [],
        calendarAccountCount = 0,
        calendarLastSyncAt = "",
        calendarAccountNames = {},
        calendarCalendarNames = {},
        calendarForwardDays = 0,
        onOpenMeeting = () => undefined,
        onOpenHistory = () => undefined,
        onSyncNow = () => undefined,
        onFixAccounts = () => undefined,
        updateState = undefined,
        onUpdatePlugin = () => undefined,
        showLockNow = false,
        onLockNow = () => undefined,
        showUnlockNow = false,
        onUnlockNow = () => undefined,
        unlockNowBusy = false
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
        /** Closes the meeting drawer; the board blank-click rule closes both. */
        onCloseMeeting?: () => void;
        onOpenSource(taskId: string): void;
        onStatusChange(taskId: string, status: TaskStatus): void;
        /** Restores the previous status and dates after an archive drag. */
        onUndoStatusChange?(
            taskId: string,
            previousStatus: TaskStatus,
            previousStart: string,
            previousEnd: string,
            previousProgress: number
        ): void;
        onRefresh(): void;
        onExport(): void;
        onOpenSettings(): void;
        meetings?: StoredMeeting[];
        calendarVisible?: boolean;
        calendarPending?: PendingMeeting[];
        calendarSyncing?: boolean;
        calendarFailedAccountIds?: string[];
        calendarAccountCount?: number;
        calendarLastSyncAt?: string;
        calendarAccountNames?: Record<string, string>;
        calendarCalendarNames?: Record<string, string>;
        calendarForwardDays?: number;
        onOpenMeeting?(blockId: string): void;
        onOpenHistory?(): void;
        onSyncNow?(): void;
        onFixAccounts?(): void;
        updateState?: PluginUpdateState;
        onUpdatePlugin?(): void;
        /** True while the private-task session is unlocked and at least one private task exists. */
        showLockNow?: boolean;
        /** 「🔓 已解锁 · 上锁」: locks the session again (spec 1.6.0 §7.3). */
        onLockNow?(): void;
        /** True while the session is locked and at least one private task exists (spec 1.7.0 §23.6.1). */
        showUnlockNow?: boolean;
        /** 「🔒 解锁」: one-tap system verification or the unlock dialog (spec 1.7.0 §23.6.3). */
        onUnlockNow?(): void;
        /** Disables the 解锁 button while the one-tap attempt is in flight. */
        unlockNowBusy?: boolean;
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

    // Spec 1.6.0 §6.1: locked private tasks enter the views masked (masked title, empty
    // description) so the real content never reaches a component prop or the DOM; the search
    // matches only the masked title. Internal title-based matching (just-done / undo) keeps
    // using the raw `tasks` list.
    const privacyEnabled = $derived($settingsStore.privacyEnabled);
    const privacyUnlocked = $derived($privacySession.unlocked);
    const displayTasks = $derived(maskLockedTasks(tasks, privacyEnabled, privacyUnlocked));
    const visibleTasks = $derived(filterTasks(displayTasks, filter));
    const columnViewPrefs = $derived($columnViewStore);

    function groupsForMode(mode: ColumnViewMode, columnTasks: Task[]): TaskColumnGroup[] {
        switch (mode) {
            case "priority":
                return groupTasksByPriority(columnTasks);
            case "start":
                return groupTasksByStartDate(columnTasks);
            case "due":
                return groupTasksByDueDate(columnTasks);
            default:
                return [];
        }
    }

    const columns = $derived.by(() => {
        return COLUMN_DEFS.map((definition) => {
            const columnTasks = sortTasks(
                visibleTasks.filter((task) => task.status === definition.status)
            );
            const grouped = GROUPED_STATUSES.has(definition.status);
            // The done column shows the recent-done area (last 7 days, newest
            // completion first) first; everything else stays month-grouped.
            const split =
                definition.status === "done"
                    ? partitionRecentDone(columnTasks, filter.today)
                    : null;
            const viewMode: ColumnViewMode =
                definition.status === "todo" || definition.status === "doing"
                    ? columnViewPrefs[definition.status]
                    : "flat";
            return {
                status: definition.status,
                label: t(definition.labelKey),
                tasks: columnTasks,
                grouped,
                recent: split?.recent ?? [],
                groups: grouped
                    ? groupTasksByMonth(split !== null ? split.rest : columnTasks)
                    : [],
                viewMode,
                viewGroups:
                    !grouped && viewMode !== "flat"
                        ? groupsForMode(viewMode, columnTasks)
                        : []
            };
        });
    });

    interface ColumnView {
        status: TaskStatus;
        label: string;
        tasks: Task[];
        grouped: boolean;
        recent: Task[];
        groups: ReturnType<typeof groupTasksByMonth>;
        viewMode: ColumnViewMode;
        viewGroups: TaskColumnGroup[];
    }

    // Done column view state (session only):
    // - at most one date group is expanded at a time: "recent" or a month key;
    //   spec 1.6.0 §10: the recent-done area starts COLLAPSED (no group expanded) and
    //   completing a task no longer auto-expands it. A manual expand / collapse stays
    //   session-only (not persisted).
    // - until "load all" is clicked the list shows the recent area plus the
    //   two newest month groups and the load-all entry (at most 4 rows).
    let expandedDone = $state<string | null>(null);
    let doneShowAllMonths = $state(false);

    type DoneRow =
        | { kind: "recent" }
        | { kind: "month"; group: TaskMonthGroup }
        | { kind: "loadAll" };

    function doneRowKey(row: DoneRow): string {
        switch (row.kind) {
            case "recent":
                return "recent";
            case "month":
                return `month:${row.group.month}`;
            default:
                return "loadAll";
        }
    }

    function isDoneRowExpanded(row: DoneRow, expanded: string | null): boolean {
        if (expanded === null) {
            return false;
        }
        if (row.kind === "recent") {
            return expanded === "recent";
        }
        return row.kind === "month" && row.group.month === expanded;
    }

    const doneView = $derived.by(() => {
        const column = columns.find((item) => item.status === "done");
        const recent = column?.recent ?? [];
        const allMonths = column?.groups ?? [];
        const visibleMonths = doneShowAllMonths ? allMonths : allMonths.slice(0, 2);
        const hiddenCount = allMonths.length - visibleMonths.length;
        const recentExists = recent.length > 0;
        // A requested expansion that is no longer available (its group was
        // filtered away or fell out of the visible months) falls back to the
        // default state: everything collapsed (spec 1.6.0 §10).
        let expanded: string | null = expandedDone;
        if (expanded === "recent") {
            expanded = recentExists ? "recent" : null;
        } else if (
            expanded !== null &&
            !visibleMonths.some((group) => group.month === expanded)
        ) {
            expanded = null;
        }
        const rows: DoneRow[] = [];
        if (recentExists) {
            rows.push({ kind: "recent" });
        }
        for (const group of visibleMonths) {
            rows.push({ kind: "month", group });
        }
        if (hiddenCount > 0) {
            rows.push({ kind: "loadAll" });
        }
        const expandedIndex =
            expanded === null
                ? -1
                : rows.findIndex((row) =>
                      row.kind === "recent"
                          ? expanded === "recent"
                          : row.kind === "month" && row.group.month === expanded
                  );
        const expandedRow = expandedIndex >= 0 ? rows[expandedIndex] : null;
        // Everything up to and including the expanded group stays in the
        // normal flow; after it at most two month groups and the load-all
        // entry are pinned to the column bottom.
        const flow: DoneRow[] =
            expanded === null
                ? rows
                : [
                      ...rows.slice(0, expandedIndex),
                      ...(expandedRow !== null ? [expandedRow] : [])
                  ];
        const pinned: DoneRow[] = [];
        if (expanded !== null) {
            let pinnedMonths = 0;
            for (const row of rows.slice(expandedIndex + 1)) {
                if (row.kind === "month") {
                    if (pinnedMonths < 2) {
                        pinned.push(row);
                        pinnedMonths += 1;
                    }
                } else if (row.kind === "loadAll") {
                    pinned.push(row);
                }
            }
        }
        return {
            recent,
            allMonths,
            visibleMonths,
            hiddenCount,
            expanded,
            rows,
            flow,
            expandedRow,
            pinned
        };
    });

    function toggleDoneGroup(key: string): void {
        expandedDone = doneView.expanded === key ? null : key;
    }

    async function loadAllDoneMonths(): Promise<void> {
        // The first month that was hidden until now (always the third one).
        const firstNew = doneView.allMonths[doneView.visibleMonths.length]?.month;
        doneShowAllMonths = true;
        expandedDone = null;
        await tick();
        if (firstNew !== undefined) {
            boardEl?.querySelector<HTMLElement>(
                `[data-testid="month-header-done-${firstNew}"]`
            )?.focus();
        }
    }

    function groupKey(group: TaskColumnGroup): string {
        switch (group.kind) {
            case "priority":
                return `p${group.priority}`;
            case "start":
                return `start-${group.date}`;
            case "due":
                return `due-${group.date}`;
            default:
                return "no-due";
        }
    }

    function groupLabel(group: TaskColumnGroup): string {
        switch (group.kind) {
            case "priority":
                return formatPriorityLabel(
                    group.priority,
                    $settingsStore.priorityLabels[group.priority]
                );
            case "start":
            case "due":
                return meetingDayLabel(group.date, filter.today);
            default:
                return t("columnViewNoDue", "无到期日");
        }
    }

    // The cancelled column starts folded into a narrow bin every time the
    // board opens; expanding is a temporary view, not a saved preference.
    let cancelledOpen = $state(false);
    let cancelledBinEl = $state<HTMLButtonElement | null>(null);
    let cancelledHeaderEl = $state<HTMLButtonElement | null>(null);

    const cancelledTasks = $derived(visibleTasks.filter((task) => task.status === "cancelled"));
    const cancelledExpanded = $derived(cancelledOpen && cancelledTasks.length > 0);

    // The grid must reserve a narrow track for the folded bin and one full
    // track fewer for the missing column (four layouts: meetings × folded).
    const columnsTemplate = $derived.by(() => {
        const wide = "minmax(200px, 1fr)";
        const wideCount = 3 + (calendarVisible ? 1 : 0) + (cancelledExpanded ? 1 : 0);
        const parts = Array.from({ length: wideCount }, () => wide);
        if (!cancelledExpanded && cancelledTasks.length > 0) {
            parts.push("40px");
        }
        return parts.join(" ");
    });

    async function expandCancelled(): Promise<void> {
        cancelledOpen = true;
        await tick();
        cancelledHeaderEl?.focus();
    }

    async function collapseCancelled(): Promise<void> {
        cancelledOpen = false;
        await tick();
        cancelledBinEl?.focus();
    }

    function handleCancelledKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape" && cancelledExpanded) {
            event.stopPropagation();
            void collapseCancelled();
        }
    }

    // Explicit expand/collapse choices for the cancelled column, keyed by
    // `status:month`: cancelled months open independently of one another.
    let expandedMonths = $state<Record<string, boolean>>({});

    function monthStateKey(status: TaskStatus, month: string): string {
        return `${status}:${month}`;
    }

    function isMonthExpanded(status: TaskStatus, month: string): boolean {
        // Every month starts collapsed; only an explicit click on the month
        // header opens one for this session. Dropping a task never expands.
        return expandedMonths[monthStateKey(status, month)] ?? false;
    }

    function toggleMonth(status: TaskStatus, month: string, expanded: boolean): void {
        expandedMonths[monthStateKey(status, month)] = !expanded;
    }

    // Light feedback after archiving by drag: counts flash for ~0.9s and a
    // status line offers an 8-second undo. The notice is view state only.
    const FLASH_MS = 900;
    const UNDO_MS = 8000;
    const JUST_DONE_MS = 3000;

    interface LastMove {
        taskId: string;
        title: string;
        /** Whether the moved task is private: the notice shows the masked title while locked. */
        isPrivate: boolean;
        from: TaskStatus;
        to: TaskStatus;
        start: string;
        end: string;
        progress: number;
        month: string;
        expanded: Record<string, boolean>;
        expandedDone: string | null;
    }

    let lastMove = $state<LastMove | null>(null);
    let flashKeys = $state<string[]>([]);
    let flashTimer: ReturnType<typeof setTimeout> | null = null;
    let undoTimer: ReturnType<typeof setTimeout> | null = null;

    // Cards that just entered the done column stay highlighted (with the
    // "just completed" tag) for 3 seconds. Multiple cards can overlap.
    let justDoneIds = $state<string[]>([]);
    const justDoneTimers = new Map<string, ReturnType<typeof setTimeout>>();
    let boardEl = $state<HTMLElement | null>(null);

    function markJustDone(ids: string[]): void {
        if (ids.length === 0) {
            return;
        }
        const next = new Set(justDoneIds);
        for (const id of ids) {
            next.add(id);
            const existing = justDoneTimers.get(id);
            if (existing !== undefined) {
                clearTimeout(existing);
            }
            justDoneTimers.set(
                id,
                setTimeout(() => {
                    justDoneTimers.delete(id);
                    justDoneIds = justDoneIds.filter((item) => item !== id);
                }, JUST_DONE_MS)
            );
        }
        justDoneIds = [...next];
    }

    function clearJustDone(ids: string[]): void {
        if (ids.length === 0) {
            return;
        }
        for (const id of ids) {
            const timer = justDoneTimers.get(id);
            if (timer !== undefined) {
                clearTimeout(timer);
                justDoneTimers.delete(id);
            }
        }
        const remove = new Set(ids);
        justDoneIds = justDoneIds.filter((item) => !remove.has(item));
    }

    function scrollCardIntoView(taskId: string): void {
        const root = boardEl;
        if (root === null) {
            return;
        }
        for (const card of root.querySelectorAll<HTMLElement>(".task-card")) {
            if (card.dataset.testid === `task-${taskId}`) {
                if (typeof card.scrollIntoView === "function") {
                    card.scrollIntoView({ block: "nearest" });
                }
                return;
            }
        }
    }

    // The expanded done-group window starts at the top whenever a different
    // group becomes expanded; data refreshes for the same group keep the
    // current scroll position.
    let lastDoneWindowKey: string | null = null;
    $effect(() => {
        const key = doneView.expanded;
        if (key === lastDoneWindowKey) {
            return;
        }
        lastDoneWindowKey = key;
        if (key === null) {
            return;
        }
        const windowEl = boardEl?.querySelector<HTMLElement>(".done-expanded-cards");
        if (windowEl !== null && windowEl !== undefined) {
            windowEl.scrollTop = 0;
        }
    });

    interface TaskSnapshot {
        id: string;
        status: TaskStatus;
        title: string;
    }

    // The previous task list lets the board react to completions from every
    // entry point (drag, detail status, progress 100%, strip checkbox, mobile)
    // without threading a "just completed" signal through the parent.
    let previousTaskSnapshot: TaskSnapshot[] | null = null;

    $effect(() => {
        const currentTasks = tasks;
        const snapshot: TaskSnapshot[] = currentTasks.map((task) => ({
            id: task.id,
            status: task.status,
            title: task.title
        }));
        const previous = previousTaskSnapshot;
        previousTaskSnapshot = snapshot;
        if (previous === null) {
            return;
        }

        // A highlight only lasts while the task is still done in the column.
        const currentById = new Map(currentTasks.map((task) => [task.id, task]));
        const stale = justDoneIds.filter((id) => currentById.get(id)?.status !== "done");
        clearJustDone(stale);

        const previousById = new Map(previous.map((item) => [item.id, item]));
        const currentIds = new Set(currentTasks.map((task) => task.id));
        const vanishedNonDone = previous.filter(
            (item) => item.status !== "done" && !currentIds.has(item.id)
        );
        const newlyDone: string[] = [];
        for (const task of currentTasks) {
            if (task.status !== "done") {
                continue;
            }
            const before = previousById.get(task.id);
            if (before !== undefined) {
                if (before.status !== "done") {
                    newlyDone.push(task.id);
                }
                continue;
            }
            // A future-dated completion moves the block and may rebuild it
            // under a new id; match the new done task to the vanished one.
            const matches = vanishedNonDone.filter((item) => item.title === task.title);
            if (matches.length === 1) {
                newlyDone.push(task.id);
            }
        }
        if (newlyDone.length === 0) {
            return;
        }

        markJustDone(newlyDone);
        // Spec 1.6.0 §10: completing a task never auto-expands the recent-done area and never
        // scrolls to the new card — only the count badge flashes. When the user has manually
        // expanded the recent-done area in this session, the new card still scrolls into view.
        flashCounts(["done", "done:recent"]);
        if (expandedDone === "recent") {
            const scrollId = newlyDone[0];
            void tick().then(() => {
                scrollCardIntoView(scrollId);
            });
        }
    });

    function flashCounts(keys: string[]): void {
        flashKeys = keys;
        if (flashTimer !== null) {
            clearTimeout(flashTimer);
        }
        flashTimer = setTimeout(() => {
            flashKeys = [];
            flashTimer = null;
        }, FLASH_MS);
    }

    function clearMoveNotice(): void {
        lastMove = null;
        if (undoTimer !== null) {
            clearTimeout(undoTimer);
            undoTimer = null;
        }
    }

    /**
     * Resolves the task to undo. A future-dated completion physically moves
     * the block and may rebuild it under a new id, so fall back to the title
     * when the original id is gone.
     */
    function undoTaskId(move: LastMove): string | null {
        if (tasks.some((task) => task.id === move.taskId)) {
            return move.taskId;
        }
        const matches = tasks.filter(
            (task) => task.title === move.title && task.status === move.to
        );
        return matches.length === 1 ? matches[0].id : null;
    }

    function undoMove(): void {
        const move = lastMove;
        if (move === null) {
            return;
        }
        expandedMonths = move.expanded;
        if (move.to === "done") {
            expandedDone = move.expandedDone;
        }
        const taskId = undoTaskId(move);
        clearMoveNotice();
        const clearIds = justDoneIds.filter((id) => {
            if (id === move.taskId || id === taskId) {
                return true;
            }
            if (move.to !== "done") {
                return false;
            }
            const task = tasks.find((item) => item.id === id);
            return task !== undefined && task.title === move.title;
        });
        clearJustDone(clearIds);
        if (taskId !== null) {
            onUndoStatusChange?.(taskId, move.from, move.start, move.end, move.progress);
        }
    }

    onDestroy(() => {
        if (flashTimer !== null) {
            clearTimeout(flashTimer);
        }
        if (undoTimer !== null) {
            clearTimeout(undoTimer);
        }
        for (const timer of justDoneTimers.values()) {
            clearTimeout(timer);
        }
        justDoneTimers.clear();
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
        // Meeting cards, their pending entry, history rows and the history
        // entry have their own handlers; treating them as blank would close
        // the panel the click is opening.
        if (
            event.target.closest(
                ".meeting-card, .meeting-pending-entry, .meeting-pending-history-item, .meeting-history-entry"
            )
        ) {
            clearClickTimer();
            return;
        }
        if (event.target.closest(".task-card, .kanban-topbar, .task-month-header")) {
            return;
        }
        clearClickTimer();
        onCloseDetail();
        onCloseMeeting();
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
        // Archiving (done/cancelled) keeps month groups exactly as they are:
        // the date rule lives in setTaskStatus, the view only updates counts.
        const previousExpanded = { ...expandedMonths };
        const previousExpandedDone = expandedDone;
        onStatusChange(taskId, status);

        if (GROUPED_STATUSES.has(status)) {
            // Mirror the date rule to know which month group receives the card
            // (the view never expands it).
            const targetStart =
                status === "done" && compareDates(draggedTask.start, filter.today) > 0
                    ? filter.today
                    : draggedTask.start;
            const month = targetStart.slice(0, 7);
            lastMove = {
                taskId,
                title: draggedTask.title,
                isPrivate: draggedTask.private === true,
                from: draggedTask.status,
                to: status,
                start: draggedTask.start,
                end: draggedTask.end,
                progress: draggedTask.progress,
                month,
                expanded: previousExpanded,
                expandedDone: previousExpandedDone
            };
            flashCounts(
                status === "done" ? [status, `${status}:recent`] : [status, `${status}:${month}`]
            );
            if (undoTimer !== null) {
                clearTimeout(undoTimer);
            }
            undoTimer = setTimeout(() => {
                lastMove = null;
                undoTimer = null;
            }, UNDO_MS);
        }
    }

    function handleDragEnd(): void {
        draggingId = "";
        dragOverStatus = null;
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
<div class="kanban-board" bind:this={boardEl}>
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
            <button
                class="kanban-button kanban-icon-button"
                data-testid="open-settings"
                type="button"
                aria-label={t("openSettings")}
                title={t("openSettings")}
                onclick={onOpenSettings}
            >
                <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    data-icon="settings-gear"
                    aria-hidden="true"
                >
                    <path
                        fill="currentColor"
                        fill-rule="evenodd"
                        d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61L19.14 12.94zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"
                    />
                </svg>
            </button>
            {#if showUnlockNow}
                <button
                    class="kanban-button privacy-lock-now privacy-unlock-now"
                    type="button"
                    data-testid="privacy-unlock-now"
                    aria-label={t("privacyUnlockNowAria")}
                    title={t("privacyUnlockNowAria")}
                    disabled={unlockNowBusy}
                    onclick={() => {
                        if (!unlockNowBusy) {
                            onUnlockNow();
                        }
                    }}
                >
                    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path
                            d="M4.5 7V5.5a3.5 3.5 0 0 1 7 0V7"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            stroke-linecap="round"
                        />
                        <rect
                            x="3"
                            y="7"
                            width="10"
                            height="7"
                            rx="1.6"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                        />
                    </svg>
                    {t("privacyUnlockNow")}
                </button>
            {:else if showLockNow}
                <button
                    class="kanban-button privacy-lock-now"
                    type="button"
                    data-testid="privacy-lock-now"
                    onclick={onLockNow}
                >
                    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path
                            d="M4.5 7V5.5a3.5 3.5 0 0 1 6.4-2"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            stroke-linecap="round"
                        />
                        <rect
                            x="3"
                            y="7"
                            width="10"
                            height="7"
                            rx="1.6"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                        />
                    </svg>
                    {t("privacyLockNow")}
                </button>
            {/if}
            {#if updateState}
                <UpdateNoticeButton state={updateState} onUpdate={onUpdatePlugin} />
            {/if}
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
        <div
            class="kanban-columns"
            style:grid-template-columns={columnsTemplate}
            onclick={handleBoardClick}
        >
        {#if calendarVisible}
            <MeetingColumn
                visible={calendarVisible}
                {meetings}
                pending={calendarPending}
                syncing={calendarSyncing}
                failedAccountIds={calendarFailedAccountIds}
                accountCount={calendarAccountCount}
                lastSyncAt={calendarLastSyncAt}
                accountNames={calendarAccountNames}
                calendarNames={calendarCalendarNames}
                forwardDays={calendarForwardDays}
                search={filter.search}
                {onOpenMeeting}
                {onOpenHistory}
                {onSyncNow}
                {onFixAccounts}
            />
        {/if}
        {#snippet doneRow(row: DoneRow, expanded: boolean)}
            {#if row.kind === "recent"}
                <section
                    class="task-month-group recent-done-group"
                    class:is-expanded={expanded}
                    data-testid="recent-done-group"
                >
                    <button
                        class="task-month-header recent-done-header"
                        id="recent-done-header"
                        type="button"
                        data-testid="recent-done-header"
                        aria-expanded={expanded}
                        aria-controls="recent-done-cards"
                        onclick={() => toggleDoneGroup("recent")}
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
                        <span class="task-month-name">{t("recentDoneHeading")}</span>
                        <span class="task-month-chip">{t("recentDoneRange")}</span>
                        <span
                            class="task-month-count"
                            data-testid="recent-done-count"
                            class:is-flashing={flashKeys.includes("done:recent")}
                            >{doneView.recent.length}</span
                        >
                    </button>
                    <!-- The expanded cards window is a focusable scroll region (keyboard scrolling). -->
                    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                    <div
                        class="task-month-cards"
                        class:done-expanded-cards={expanded}
                        id="recent-done-cards"
                        data-testid="recent-done-cards"
                        aria-hidden={expanded ? "false" : "true"}
                        role={expanded ? "region" : undefined}
                        tabindex={expanded ? 0 : undefined}
                        aria-labelledby={expanded ? "recent-done-header" : undefined}
                    >
                        <div class="task-month-cards-inner">
                            {#each doneView.recent as task (task.id)}
                                <TaskCard
                                    {task}
                                    recentDone
                                    completionLabel={completionLabel(task, filter.today)}
                                    justDone={justDoneIds.includes(task.id)}
                                />
                            {/each}
                        </div>
                    </div>
                </section>
            {:else if row.kind === "month"}
                {@const group = row.group}
                {@const cardsId = `month-cards-done-${group.month}`}
                {@const headerId = `month-header-done-${group.month}`}
                <section
                    class="task-month-group"
                    class:is-expanded={expanded}
                    data-month={group.month}
                    data-testid="month-done-{group.month}"
                >
                    <button
                        class="task-month-header"
                        id={headerId}
                        type="button"
                        data-testid="month-header-done-{group.month}"
                        aria-expanded={expanded}
                        aria-controls={cardsId}
                        onclick={() => toggleDoneGroup(group.month)}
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
                        <span
                            class="task-month-count"
                            class:is-flashing={flashKeys.includes(`done:${group.month}`)}
                            >{group.tasks.length}</span
                        >
                    </button>
                    <!-- The expanded cards window is a focusable scroll region (keyboard scrolling). -->
                    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                    <div
                        class="task-month-cards"
                        class:done-expanded-cards={expanded}
                        id={cardsId}
                        data-testid={cardsId}
                        aria-hidden={expanded ? "false" : "true"}
                        role={expanded ? "region" : undefined}
                        tabindex={expanded ? 0 : undefined}
                        aria-labelledby={expanded ? headerId : undefined}
                    >
                        <div class="task-month-cards-inner">
                            {#each group.tasks as task (task.id)}
                                <TaskCard
                                    {task}
                                    completionLabel={completionLabel(task, filter.today)}
                                    justDone={justDoneIds.includes(task.id)}
                                />
                            {/each}
                        </div>
                    </div>
                </section>
            {:else}
                <button
                    class="done-load-all"
                    type="button"
                    data-testid="done-load-all"
                    onclick={() => void loadAllDoneMonths()}
                >
                    <svg
                        class="done-load-all-icon"
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        aria-hidden="true"
                    >
                        <path
                            d="M4 4.5l4 4 4-4M4 8.5l4 4 4-4"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        />
                    </svg>
                    <span class="done-load-all-label">{t("doneLoadAll")}</span>
                    <span class="done-load-all-more" data-testid="done-load-all-more"
                        >{tf("doneLoadAllMore", { count: doneView.hiddenCount })}</span
                    >
                </button>
            {/if}
        {/snippet}
        <!-- Discoverability hint (#siyuan-plugin:#66, Prd AC): the todo column is the only one
             that creates a task on blank-space double-click, so only it carries the hint. It
             sits inside the column body (so a double-click on the hint itself still hits the
             body check and creates), is pointer-events:none (never blocks a gesture), and
             replaces the "no tasks" line when the column is empty (Prd AC 1). -->
        {#snippet todoAddHint(taskCount: number)}
            {#if taskCount === 0}
                <div class="kanban-column-empty todo-add-hint" data-testid="todo-add-hint">
                    {t("todoDoubleClickHint")}
                </div>
            {:else}
                <div class="todo-add-hint" data-testid="todo-add-hint">{t("todoDoubleClickHint")}</div>
            {/if}
        {/snippet}
        {#snippet columnSection(column: ColumnView)}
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
                onkeydown={column.status === "cancelled" ? handleCancelledKeydown : undefined}
            >
                <header class="kanban-column-header">
                    {#if column.status === "cancelled"}
                        <button
                            class="cancelled-collapse"
                            type="button"
                            data-testid="cancelled-collapse"
                            aria-expanded="true"
                            aria-label={t("cancelledTasksAria", "已取消任务")}
                            bind:this={cancelledHeaderEl}
                            onclick={() => void collapseCancelled()}
                        >
                            <span class="kanban-column-title">{column.label}</span>
                            <span
                                class="kanban-column-count"
                                class:is-flashing={flashKeys.includes(column.status)}
                            >{column.tasks.length}</span>
                        </button>
                    {:else}
                        <span class="kanban-column-title">{column.label}</span>
                        <div class="kanban-column-meta">
                            {#if column.status === "todo" || column.status === "doing"}
                                <ColumnViewMenu
                                    mode={column.viewMode}
                                    onChange={(mode) =>
                                        setColumnViewMode(
                                            column.status === "todo" ? "todo" : "doing",
                                            mode
                                        )}
                                />
                            {/if}
                            <span
                                class="kanban-column-count"
                                class:is-flashing={flashKeys.includes(column.status)}
                            >{column.tasks.length}</span>
                        </div>
                    {/if}
                </header>
                {#if column.status === "done"}
                    <div
                        class="kanban-column-body kanban-column-body-monthly"
                        class:is-done-expanded={doneView.expanded !== null}
                    >
                        {#each doneView.flow as row (doneRowKey(row))}
                            {@render doneRow(row, isDoneRowExpanded(row, doneView.expanded))}
                        {/each}
                        {#if doneView.expanded !== null && doneView.pinned.length > 0}
                            <div class="done-pinned-footer" data-testid="done-pinned-footer">
                                {#each doneView.pinned as row (doneRowKey(row))}
                                    {@render doneRow(row, false)}
                                {/each}
                            </div>
                        {/if}
                        {#if doneView.rows.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {:else if column.grouped}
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
                                    <span
                                        class="task-month-count"
                                        class:is-flashing={flashKeys.includes(
                                            `${column.status}:${group.month}`
                                        )}
                                    >{group.tasks.length}</span>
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
                        {#if column.status === "todo"}
                            {@render todoAddHint(column.tasks.length)}
                        {:else if column.groups.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {:else if column.viewMode !== "flat"}
                    <div
                        class="kanban-column-body kanban-column-body-groups"
                        data-testid="column-groups-{column.status}"
                    >
                        {#each column.viewGroups as group (groupKey(group))}
                            {@const key = groupKey(group)}
                            <section
                                class="task-group"
                                data-testid="task-group-{column.status}-{key}"
                                data-group={key}
                            >
                                <div
                                    class="task-group-header"
                                    class:priority-0={group.kind === "priority" &&
                                        group.priority === "0"}
                                    class:priority-1={group.kind === "priority" &&
                                        group.priority === "1"}
                                    class:priority-2={group.kind === "priority" &&
                                        group.priority === "2"}
                                    data-testid="task-group-header-{column.status}-{key}"
                                    data-group={key}
                                >
                                    <span class="task-group-name">{groupLabel(group)}</span>
                                    <span
                                        class="task-group-count"
                                        data-testid="task-group-count-{column.status}-{key}"
                                        >{group.tasks.length}</span
                                    >
                                </div>
                                {#each group.tasks as task (task.id)}
                                    <TaskCard {task} />
                                {/each}
                            </section>
                        {/each}
                        {#if column.status === "todo"}
                            {@render todoAddHint(column.tasks.length)}
                        {:else if column.viewGroups.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {:else}
                    <div class="kanban-column-body">
                        {#each column.tasks as task (task.id)}
                            <TaskCard {task} />
                        {/each}
                        {#if column.status === "todo"}
                            {@render todoAddHint(column.tasks.length)}
                        {:else if column.tasks.length === 0}
                            <div class="kanban-column-empty">{t("noTasks")}</div>
                        {/if}
                    </div>
                {/if}
            </section>
        {/snippet}

        {#each columns as column (column.status)}
            {#if column.status === "cancelled"}
                {#if cancelledExpanded}
                    {@render columnSection(column)}
                {:else if column.tasks.length > 0}
                    <button
                        class="cancelled-bin"
                        type="button"
                        data-testid="cancelled-bin"
                        aria-expanded="false"
                        aria-label={t("cancelledTasksAria", "已取消任务")}
                        title={t("cancelledTasksAria", "已取消任务")}
                        bind:this={cancelledBinEl}
                        onclick={() => void expandCancelled()}
                    >
                        <span class="cancelled-bin-icon" aria-hidden="true">🗑</span>
                        <span class="cancelled-bin-label"
                            >{tf("cancelledStripCount", {
                                count: column.tasks.length
                            })}</span
                        >
                    </button>
                {/if}
            {:else}
                {@render columnSection(column)}
            {/if}
        {/each}
        </div>
        {#if calendarVisible}
            <div class="board-stats" data-testid="board-stats">
                {t("meetingStatsMeetings", "会议")} {meetings.length} · {t(
                    "meetingStatsPending",
                    "待补结论"
                )} {calendarPending.length}
            </div>
        {/if}
    {:else}
        <TimelineView
            tasks={visibleTasks}
            {filter}
            onOpenDetail={onOpenDetail}
            {meetings}
            {onOpenMeeting}
        />
    {/if}

    {#if lastMove !== null}
        {@const movedTitle =
            privacyEnabled && !privacyUnlocked && lastMove.isPrivate
                ? maskTitle(lastMove.title)
                : lastMove.title}
        <div class="kanban-move-notice" role="status" data-testid="move-notice">
            <span class="kanban-move-text">
                {tf("moveNotice", {
                    title: movedTitle,
                    column: t(lastMove.to === "done" ? "columnDone" : "columnCancelled"),
                    month:
                        lastMove.to === "done"
                            ? t("recentDoneHeading")
                            : formatMonthLabel(lastMove.month)
                })}
            </span>
            <button
                type="button"
                class="kanban-move-undo"
                data-testid="undo-move"
                onclick={undoMove}
            >{t("undo")}</button>
        </div>
    {/if}
</div>

<style>
    .kanban-button-export {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    .privacy-lock-now {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        white-space: nowrap;
    }

    .kanban-icon-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        padding: 0;
        flex: 0 0 auto;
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
