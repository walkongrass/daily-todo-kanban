<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import { formatMonthLabel, formatPriorityLabel, t, tf } from "@/i18n";
    import type { PendingMeeting } from "@/model/calendar/apply";
    import { localDateTime } from "@/model/calendar/ical";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingDayLabel, splitMeetingDays } from "@/model/calendar/meetingDays";
    import { maskLockedTasks, privacySession } from "@/model/privacy";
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
        Task,
        TaskColumnGroup,
        TaskFilter,
        TaskStatus
    } from "@/model/tasks";
    import { columnViewStore, setColumnViewMode } from "@/stores/columnViewStore";
    import { nowStore } from "@/stores/nowStore";
    import ColumnViewMenu from "@/ui/ColumnViewMenu.svelte";
    import HistoryIcon from "@/ui/HistoryIcon.svelte";
    import MeetingCard from "@/ui/MeetingCard.svelte";
    import MeetingPendingRow from "@/ui/MeetingPendingRow.svelte";
    import MeetingSyncBar from "@/ui/MeetingSyncBar.svelte";
    import TaskCard from "@/ui/TaskCard.svelte";
    import {
        loadMobileLayout,
        nextMobileLayout,
        saveMobileLayout,
        type MobileLayout
    } from "@/ui/mobile/layoutPreference";
    import MobileTimeline from "@/ui/mobile/MobileTimeline.svelte";
    import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";
    import type { PluginUpdateState } from "@/model/pluginUpdate";

    let {
        tasks,
        filter,
        loading,
        error,
        notebookConfigured,
        calendarVisible,
        meetings,
        calendarPending,
        calendarSyncing,
        calendarFailedAccountIds,
        calendarAccountCount,
        calendarLastSyncAt,
        calendarAccountNames,
        calendarCalendarNames,
        calendarForwardDays = 0,
        onClose = () => undefined,
        onOpenSettings = () => undefined,
        onOpenDetail = () => undefined,
        onOpenMeeting = () => undefined,
        onOpenHistory = () => undefined,
        onCreate = () => undefined,
        onToggleDone = () => undefined,
        onLongPress = () => undefined,
        onSyncNow = () => undefined,
        onFixAccounts = () => undefined,
        onRefresh = () => undefined,
        updateState = undefined,
        onUpdatePlugin = () => undefined,
        showLockNow = false,
        onLockNow = () => undefined,
        showUnlockNow = false,
        onUnlockNow = () => undefined,
        unlockNowBusy = false,
        now
    }: {
        tasks: Task[];
        filter: TaskFilter;
        loading: boolean;
        error: string;
        notebookConfigured: boolean;
        calendarVisible: boolean;
        meetings: StoredMeeting[];
        calendarPending: PendingMeeting[];
        calendarSyncing: boolean;
        calendarFailedAccountIds: string[];
        calendarAccountCount: number;
        calendarLastSyncAt: string;
        calendarAccountNames: Record<string, string>;
        calendarCalendarNames: Record<string, string>;
        calendarForwardDays?: number;
        onClose?(): void;
        onOpenSettings?(): void;
        onOpenDetail?(taskId: string): void;
        onOpenMeeting?(blockId: string): void;
        onOpenHistory?(): void;
        onCreate?(): void;
        onToggleDone?(taskId: string, done: boolean): void;
        onLongPress?(taskId: string): void;
        onSyncNow?(): void;
        onFixAccounts?(): void;
        onRefresh?(): void;
        updateState?: PluginUpdateState;
        onUpdatePlugin?(): void;
        /** True while the private-task session is unlocked and at least one private task exists. */
        showLockNow?: boolean;
        /** 「🔓 已解锁 · 上锁」: locks the session again (spec 1.6.0 §7.3). */
        onLockNow?(): void;
        /** True while the session is locked and at least one private task exists (spec 1.7.0 §23.6.1). */
        showUnlockNow?: boolean;
        /** 「🔒 解锁」: opens the unlock dialog on phones (spec 1.7.0 §23.6.3). */
        onUnlockNow?(): void;
        /** Disables the 解锁 button while the one-tap attempt is in flight. */
        unlockNowBusy?: boolean;
        now?: Date;
    } = $props();

    const current = $derived(now ?? $nowStore);

    const STATUS_DEFS: ReadonlyArray<{ status: TaskStatus; labelKey: string }> = [
        { status: "todo", labelKey: "columnTodo" },
        { status: "doing", labelKey: "columnDoing" },
        { status: "done", labelKey: "columnDone" },
        { status: "cancelled", labelKey: "columnCancelled" }
    ];

    // Spec 1.6.0 §6.1: locked private tasks enter the views masked (masked title, empty
    // description); search matches only the masked title. Internal just-done / undo matching
    // keeps using the raw `tasks` list.
    const privacyEnabled = $derived($settingsStore.privacyEnabled);
    const privacyUnlocked = $derived($privacySession.unlocked);
    const displayTasks = $derived(maskLockedTasks(tasks, privacyEnabled, privacyUnlocked));
    const visibleTasks = $derived(filterTasks(displayTasks, filter));
    const columnViewPrefs = $derived($columnViewStore);
    const todayDate = $derived(localDateTime(current).date);

    function groupsForMode(mode: ColumnViewMode, statusTasks: Task[]): TaskColumnGroup[] {
        switch (mode) {
            case "priority":
                return groupTasksByPriority(statusTasks);
            case "start":
                return groupTasksByStartDate(statusTasks);
            case "due":
                return groupTasksByDueDate(statusTasks);
            default:
                return [];
        }
    }

    const statusGroups = $derived(
        STATUS_DEFS.map((definition) => {
            const statusTasks = sortTasks(
                visibleTasks.filter((task) => task.status === definition.status)
            );
            const viewMode: ColumnViewMode =
                definition.status === "todo" || definition.status === "doing"
                    ? columnViewPrefs[definition.status]
                    : "flat";
            // The done group leads with its recent-done area (last 7 days);
            // only the remaining tasks stay in the month groups.
            const split =
                definition.status === "done"
                    ? partitionRecentDone(statusTasks, todayDate)
                    : null;
            const rest = split !== null ? split.rest : statusTasks;
            return {
                ...definition,
                tasks: statusTasks,
                recent: split?.recent ?? [],
                rest,
                months: groupTasksByMonth(rest),
                viewMode,
                viewGroups:
                    viewMode !== "flat" ? groupsForMode(viewMode, statusTasks) : []
            };
        })
    );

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
                return meetingDayLabel(group.date, todayDate);
            default:
                return t("columnViewNoDue", "无到期日");
        }
    }

    const sortedMeetings = $derived(
        [...meetings].sort((left, right) => left.event.start.localeCompare(right.event.start))
    );
    const meetingSplit = $derived(splitMeetingDays(sortedMeetings, todayDate));
    const meetingFuture = $derived(
        calendarForwardDays > 0 ? meetingSplit.future : []
    );
    const meetingCount = $derived(
        meetingSplit.today.length +
            meetingFuture.reduce((count, group) => count + group.meetings.length, 0)
    );

    interface StatusGroup {
        status: TaskStatus;
        labelKey: string;
        tasks: Task[];
        recent: Task[];
        rest: Task[];
        months: ReturnType<typeof groupTasksByMonth>;
        viewMode: ColumnViewMode;
        viewGroups: TaskColumnGroup[];
    }

    // Newly completed cards are highlighted with the "just completed" tag for
    // 3 seconds. Mobile never scrolls the list on its own: the done group sits
    // below the working columns, so completing a todo must not pull the view.
    const JUST_DONE_MS = 3000;
    let justDoneIds = $state<string[]>([]);
    const justDoneTimers = new Map<string, ReturnType<typeof setTimeout>>();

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

    interface TaskSnapshot {
        id: string;
        status: TaskStatus;
        title: string;
    }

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

        const currentById = new Map(currentTasks.map((task) => [task.id, task]));
        clearJustDone(justDoneIds.filter((id) => currentById.get(id)?.status !== "done"));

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
            const matches = vanishedNonDone.filter((item) => item.title === task.title);
            if (matches.length === 1) {
                newlyDone.push(task.id);
            }
        }
        if (newlyDone.length > 0) {
            markJustDone(newlyDone);
        }
    });

    onDestroy(() => {
        for (const timer of justDoneTimers.values()) {
            clearTimeout(timer);
        }
        justDoneTimers.clear();
    });

    // Spec 1.6.0 §10: the recent-done block starts collapsed and completing a task never
    // expands it; the header row toggles it (session only, not persisted).
    let recentDoneOpen = $state(false);

    // The cancelled group starts folded into one row each time the board
    // opens; expanding is a temporary view, not a saved preference.
    let cancelledOpen = $state(false);
    let cancelledRowEl = $state<HTMLButtonElement | null>(null);
    let cancelledHeaderEl = $state<HTMLButtonElement | null>(null);

    const cancelledTasks = $derived(visibleTasks.filter((task) => task.status === "cancelled"));
    const cancelledExpanded = $derived(cancelledOpen && cancelledTasks.length > 0);

    async function expandCancelled(): Promise<void> {
        cancelledOpen = true;
        await tick();
        cancelledHeaderEl?.focus();
    }

    async function collapseCancelled(): Promise<void> {
        cancelledOpen = false;
        await tick();
        cancelledRowEl?.focus();
    }

    function handleCancelledKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape" && cancelledExpanded) {
            event.stopPropagation();
            void collapseCancelled();
        }
    }

    // The preference is device-local; it is read after mount so the component
    // also renders in a plain test environment.
    let layout = $state<MobileLayout>("grouped");
    onMount(() => {
        layout = loadMobileLayout();
    });

    function toggleLayout(): void {
        layout = nextMobileLayout(layout);
        saveMobileLayout(layout);
    }

    // Paged layout: the meeting page leads only when a calendar is visible.
    const pageKeys = $derived<string[]>([
        ...(calendarVisible ? ["meeting"] : []),
        ...STATUS_DEFS.map((definition) => definition.status)
    ]);
    let activePage = $state<string>("todo");
    let pagesElement = $state<HTMLElement | null>(null);

    $effect(() => {
        if (!pageKeys.includes(activePage)) {
            activePage = pageKeys[0] ?? "todo";
        }
    });

    function selectPage(key: string): void {
        activePage = key;
        const index = pageKeys.indexOf(key);
        const element = pagesElement;
        if (index < 0 || element === null || typeof element.scrollTo !== "function") {
            return;
        }
        element.scrollTo({ left: index * element.clientWidth, behavior: "smooth" });
    }

    function handlePagesScroll(event: Event): void {
        const element = event.currentTarget as HTMLElement;
        if (element.clientWidth <= 0) {
            return;
        }
        const index = Math.round(element.scrollLeft / element.clientWidth);
        const key = pageKeys[index];
        if (key !== undefined) {
            activePage = key;
        }
    }

    function pageLabel(key: string): string {
        if (key === "meeting") {
            return t("meetingColumnTitle", "会议");
        }
        const definition = STATUS_DEFS.find((item) => item.status === key);
        return definition === undefined ? key : t(definition.labelKey);
    }

    function pageCount(key: string): number {
        if (key === "meeting") {
            return meetingCount;
        }
        const group = statusGroups.find((item) => item.status === key);
        return group?.tasks.length ?? 0;
    }
</script>

{#snippet mobileTaskCard(card: Task, recent: boolean)}
    <TaskCard
        task={card}
        mobile
        recentDone={recent}
        completionLabel={card.status === "done" ? completionLabel(card, todayDate) : ""}
        justDone={justDoneIds.includes(card.id)}
        {onOpenDetail}
        {onToggleDone}
        {onLongPress}
    />
{/snippet}

{#snippet mobileRecentDone(group: StatusGroup)}
    <section class="mobile-recent-done" data-testid="mobile-recent-done-group">
        <button
            class="mobile-recent-done-label mobile-recent-done-header"
            type="button"
            data-testid="mobile-recent-done-label"
            aria-expanded={recentDoneOpen}
            onclick={() => (recentDoneOpen = !recentDoneOpen)}
        >
            <svg
                class="mobile-recent-done-chevron"
                class:is-open={recentDoneOpen}
                width="12"
                height="12"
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
            <span class="mobile-recent-done-title">{t("recentDoneHeading")}</span>
            <span class="mobile-recent-done-range">{t("recentDoneRange")}</span>
            <span class="mobile-recent-done-count" data-testid="mobile-recent-done-count"
                >{group.recent.length}</span
            >
        </button>
        {#if recentDoneOpen}
            {#each group.recent as card (card.id)}
                {@render mobileTaskCard(card, true)}
            {/each}
        {/if}
    </section>
{/snippet}

<div class="mobile-kanban" data-testid="mobile-kanban" data-layout={layout}>
    <header class="mobile-kanban-header">
        <button
            class="mobile-kanban-icon-button"
            type="button"
            data-testid="mobile-back"
            aria-label={t("mobileBack", "返回")}
            onclick={onClose}
        >
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <path
                    d="M12.5 4L6.5 10l6 6"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                />
            </svg>
        </button>
        <div class="mobile-kanban-heading">
            <div class="mobile-kanban-title">{t("kanbanTitle")}</div>
            <div class="mobile-kanban-subtitle" data-testid="mobile-kanban-subtitle">
                {t("mobileAllTasks", "全部任务")}
            </div>
        </div>
        <button
            class="mobile-kanban-icon-button"
            type="button"
            data-testid="mobile-layout-toggle"
            aria-label={t("mobileLayoutSwitch", "切换版式")}
            aria-pressed={layout !== "grouped"}
            onclick={toggleLayout}
        >
            {#if layout === "grouped"}
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                    <rect x="3" y="3" width="14" height="3.5" rx="1" fill="currentColor" />
                    <rect x="3" y="8.5" width="14" height="3.5" rx="1" fill="currentColor" opacity="0.7" />
                    <rect x="3" y="14" width="14" height="3.5" rx="1" fill="currentColor" opacity="0.4" />
                </svg>
            {:else if layout === "paged"}
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                    <rect x="3" y="4" width="6" height="12" rx="1" fill="currentColor" />
                    <rect x="11" y="4" width="6" height="12" rx="1" fill="currentColor" opacity="0.4" />
                </svg>
            {:else}
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                    <path
                        d="M6 3v14"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.6"
                        stroke-linecap="round"
                    />
                    <circle cx="6" cy="6" r="1.8" fill="currentColor" />
                    <circle cx="6" cy="12" r="1.8" fill="currentColor" opacity="0.7" />
                    <rect x="10" y="4.6" width="7" height="2.8" rx="1" fill="currentColor" opacity="0.8" />
                    <rect x="10" y="10.6" width="7" height="2.8" rx="1" fill="currentColor" opacity="0.5" />
                </svg>
            {/if}
        </button>
        {#if showUnlockNow}
            <button
                class="mobile-lock-now mobile-unlock-now"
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
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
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
                class="mobile-lock-now"
                type="button"
                data-testid="privacy-lock-now"
                onclick={onLockNow}
            >
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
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
            <UpdateNoticeButton state={updateState} onUpdate={onUpdatePlugin} mobile />
        {/if}
        <button
            class="mobile-kanban-icon-button"
            type="button"
            data-testid="mobile-settings"
            aria-label={t("openSettings")}
            onclick={onOpenSettings}
        >
            <svg
                width="20"
                height="20"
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
    </header>

    <div class="mobile-kanban-body">
        {#if !notebookConfigured}
            <div class="mobile-notebook-banner">
                <span>{t("notebookNotConfigured")}</span>
                <button
                    class="mobile-kanban-action"
                    type="button"
                    data-testid="mobile-open-settings"
                    onclick={onOpenSettings}
                >{t("openSettings")}</button>
            </div>
        {:else if loading}
            <div class="mobile-board-status" data-testid="mobile-loading">{t("loading")}</div>
        {:else if error !== ""}
            <div class="mobile-board-status mobile-board-status--error" data-testid="mobile-error">
                <span>{t("loadFailed")}</span>
                <button
                    class="mobile-kanban-action"
                    type="button"
                    data-testid="mobile-retry"
                    onclick={onRefresh}
                >{t("retry")}</button>
            </div>
        {:else}
            {#if layout === "grouped"}
                {#if calendarVisible}
                    <section class="mobile-group" data-testid="mobile-group-meeting">
                        <header class="mobile-group-header">
                            <span class="mobile-group-title">
                                {t("meetingColumnTitle", "会议")}
                                <span class="mobile-group-count">{meetingCount}</span>
                            </span>
                            <button
                                class="mobile-history-entry"
                                type="button"
                                data-testid="mobile-history-entry"
                                aria-label={t("meetingHistoryEntry", "历史会议")}
                                onclick={onOpenHistory}
                            >
                                <HistoryIcon />
                                <span>{t("meetingHistoryEntry", "历史会议")}</span>
                            </button>
                        </header>
                        <MeetingSyncBar
                            syncing={calendarSyncing}
                            failedAccountIds={calendarFailedAccountIds}
                            accountCount={calendarAccountCount}
                            lastSyncAt={calendarLastSyncAt}
                            {onSyncNow}
                            {onFixAccounts}
                        />
                        <div class="mobile-group-body">
                            {#if calendarPending.length > 0}
                                <section
                                    class="meeting-pending-history"
                                    data-testid="meeting-pending-history"
                                >
                                    <div class="meeting-pending-history-heading">
                                        {tf("meetingPendingHistory", {
                                            count: calendarPending.length
                                        })}
                                    </div>
                                    {#each calendarPending as entry (entry.blockId)}
                                        <MeetingPendingRow {entry} onOpen={onOpenMeeting} />
                                    {/each}
                                </section>
                            {/if}
                            {#each meetingSplit.today as meeting (meeting.blockId)}
                                <MeetingCard
                                    {meeting}
                                    current={current}
                                    accountNames={calendarAccountNames}
                                    calendarNames={calendarCalendarNames}
                                    failed={calendarFailedAccountIds.includes(
                                        meeting.event.accountId
                                    )}
                                    {onOpenMeeting}
                                />
                            {/each}
                            {#each meetingFuture as group (group.date)}
                                <section
                                    class="mobile-meeting-future"
                                    data-testid="mobile-meeting-future-{group.date}"
                                >
                                    <div class="mobile-meeting-future-heading">
                                        <span>{meetingDayLabel(group.date, todayDate)}</span>
                                        <span class="mobile-meeting-future-count">
                                            {group.meetings.length}
                                        </span>
                                    </div>
                                    {#each group.meetings as meeting (meeting.blockId)}
                                        <MeetingCard
                                            {meeting}
                                            current={current}
                                            accountNames={calendarAccountNames}
                                            calendarNames={calendarCalendarNames}
                                            failed={calendarFailedAccountIds.includes(
                                                meeting.event.accountId
                                            )}
                                            {onOpenMeeting}
                                        />
                                    {/each}
                                </section>
                            {/each}
                            {#if meetingCount === 0 && calendarPending.length === 0}
                                <div class="mobile-group-empty">{t("meetingEmpty", "今天没有会议")}</div>
                            {/if}
                        </div>
                    </section>
                {/if}

                {#snippet statusGroup(group: StatusGroup)}
                    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                    <section
                        class="mobile-group"
                        role="group"
                        data-testid="mobile-group-{group.status}"
                        onkeydown={group.status === "cancelled"
                            ? handleCancelledKeydown
                            : undefined}
                    >
                        <header class="mobile-group-header">
                            {#if group.status === "cancelled"}
                                <button
                                    class="mobile-group-title mobile-cancelled-toggle"
                                    type="button"
                                    data-testid="mobile-cancelled-collapse"
                                    aria-expanded="true"
                                    aria-label={t("cancelledTasksAria", "已取消任务")}
                                    bind:this={cancelledHeaderEl}
                                    onclick={() => void collapseCancelled()}
                                >
                                    {t(group.labelKey)}
                                    <span class="mobile-group-count">{group.tasks.length}</span>
                                </button>
                            {:else}
                                <span class="mobile-group-title">
                                    {t(group.labelKey)}
                                    <span class="mobile-group-count">{group.tasks.length}</span>
                                </span>
                                {#if group.status === "todo" || group.status === "doing"}
                                    <ColumnViewMenu
                                        mode={group.viewMode}
                                        onChange={(mode) =>
                                            setColumnViewMode(
                                                group.status === "todo" ? "todo" : "doing",
                                                mode
                                            )}
                                    />
                                {/if}
                            {/if}
                        </header>
                        <div class="mobile-group-body">
                            {#if group.recent.length > 0}
                                {@render mobileRecentDone(group)}
                            {/if}
                            {#if group.viewMode !== "flat"}
                                {#each group.viewGroups as viewGroup (groupKey(viewGroup))}
                                    {@const key = groupKey(viewGroup)}
                                    <section
                                        class="mobile-task-group"
                                        data-testid="mobile-task-group-{group.status}-{key}"
                                        data-group={key}
                                    >
                                        <div
                                            class="mobile-task-group-header"
                                            class:priority-0={viewGroup.kind === "priority" &&
                                                viewGroup.priority === "0"}
                                            class:priority-1={viewGroup.kind === "priority" &&
                                                viewGroup.priority === "1"}
                                            class:priority-2={viewGroup.kind === "priority" &&
                                                viewGroup.priority === "2"}
                                            data-testid="mobile-task-group-header-{group.status}-{key}"
                                            data-group={key}
                                        >
                                            <span class="mobile-task-group-name"
                                                >{groupLabel(viewGroup)}</span
                                            >
                                            <span
                                                class="mobile-task-group-count"
                                                data-testid="mobile-task-group-count-{group.status}-{key}"
                                                >{viewGroup.tasks.length}</span
                                            >
                                        </div>
                                        {#each viewGroup.tasks as card (card.id)}
                                            {@render mobileTaskCard(card, false)}
                                        {/each}
                                    </section>
                                {/each}
                            {:else if group.months.length > 1}
                                {#each group.months as monthGroup (monthGroup.month)}
                                    <div
                                        class="mobile-month-label"
                                        data-testid="mobile-month-{group.status}-{monthGroup.month}"
                                    >
                                        {formatMonthLabel(monthGroup.month)}
                                    </div>
                                    {#each monthGroup.tasks as card (card.id)}
                                        {@render mobileTaskCard(card, false)}
                                    {/each}
                                {/each}
                            {:else}
                                {#each group.rest as card (card.id)}
                                    {@render mobileTaskCard(card, false)}
                                {/each}
                            {/if}
                            {#if group.tasks.length === 0}
                                <div class="mobile-group-empty">{t("noTasks")}</div>
                            {/if}
                        </div>
                    </section>
                {/snippet}

                {#each statusGroups as group (group.status)}
                    {#if group.status === "cancelled"}
                        {#if cancelledExpanded}
                            {@render statusGroup(group)}
                        {:else if group.tasks.length > 0}
                            <button
                                class="mobile-cancelled-row"
                                type="button"
                                data-testid="mobile-cancelled-row"
                                aria-expanded="false"
                                aria-label={t("cancelledTasksAria", "已取消任务")}
                                bind:this={cancelledRowEl}
                                onclick={() => void expandCancelled()}
                            >
                                <span aria-hidden="true">🗑</span>
                                <span>{tf("cancelledStripCount", {
                                    count: group.tasks.length
                                })}</span>
                            </button>
                        {/if}
                    {:else}
                        {@render statusGroup(group)}
                    {/if}
                {/each}
            {:else if layout === "paged"}
                <div class="mobile-pills" data-testid="mobile-pills">
                    {#each pageKeys as key (key)}
                        <button
                            class="mobile-pill"
                            class:is-active={activePage === key}
                            type="button"
                            data-testid="mobile-pill-{key}"
                            onclick={() => selectPage(key)}
                        >
                            {pageLabel(key)}
                            <span class="mobile-pill-count">{pageCount(key)}</span>
                        </button>
                    {/each}
                </div>
                <div
                    class="mobile-pages"
                    bind:this={pagesElement}
                    onscroll={handlePagesScroll}
                >
                    {#each pageKeys as key (key)}
                        <section class="mobile-page" data-testid="mobile-page-{key}">
                            {#if key === "meeting"}
                                <div class="mobile-page-toolbar">
                                    <span class="mobile-page-toolbar-title"
                                        >{t("meetingColumnTitle", "会议")}</span
                                    >
                                    <button
                                        class="mobile-history-entry"
                                        type="button"
                                        data-testid="mobile-history-entry"
                                        aria-label={t("meetingHistoryEntry", "历史会议")}
                                        onclick={onOpenHistory}
                                    >
                                        <HistoryIcon />
                                        <span>{t("meetingHistoryEntry", "历史会议")}</span>
                                    </button>
                                </div>
                                <MeetingSyncBar
                                    syncing={calendarSyncing}
                                    failedAccountIds={calendarFailedAccountIds}
                                    accountCount={calendarAccountCount}
                                    lastSyncAt={calendarLastSyncAt}
                                    {onSyncNow}
                                    {onFixAccounts}
                                />
                                {#if calendarPending.length > 0}
                                    <section
                                        class="meeting-pending-history"
                                        data-testid="meeting-pending-history"
                                    >
                                        <div class="meeting-pending-history-heading">
                                            {tf("meetingPendingHistory", {
                                                count: calendarPending.length
                                            })}
                                        </div>
                                        {#each calendarPending as entry (entry.blockId)}
                                            <MeetingPendingRow {entry} onOpen={onOpenMeeting} />
                                        {/each}
                                    </section>
                                {/if}
                                <div class="mobile-page-section-title">{t("filterToday", "今天")}</div>
                                {#each meetingSplit.today as meeting (meeting.blockId)}
                                    <MeetingCard
                                        {meeting}
                                        current={current}
                                        accountNames={calendarAccountNames}
                                        calendarNames={calendarCalendarNames}
                                        failed={calendarFailedAccountIds.includes(
                                            meeting.event.accountId
                                        )}
                                        {onOpenMeeting}
                                    />
                                {/each}
                                {#each meetingFuture as group (group.date)}
                                    <section
                                        class="mobile-meeting-future"
                                        data-testid="mobile-meeting-future-{group.date}"
                                    >
                                        <div class="mobile-meeting-future-heading">
                                            <span>{meetingDayLabel(group.date, todayDate)}</span>
                                            <span class="mobile-meeting-future-count">
                                                {group.meetings.length}
                                            </span>
                                        </div>
                                        {#each group.meetings as meeting (meeting.blockId)}
                                            <MeetingCard
                                                {meeting}
                                                current={current}
                                                accountNames={calendarAccountNames}
                                                calendarNames={calendarCalendarNames}
                                                failed={calendarFailedAccountIds.includes(
                                                    meeting.event.accountId
                                                )}
                                                {onOpenMeeting}
                                            />
                                        {/each}
                                    </section>
                                {/each}
                                {#if meetingCount === 0}
                                    <div class="mobile-group-empty">
                                        {t("meetingEmpty", "今天没有会议")}
                                    </div>
                                {/if}
                            {:else}
                                {@const group = statusGroups.find((item) => item.status === key)}
                                {#if group !== undefined}
                                    {#if group.status === "todo" || group.status === "doing"}
                                        <div
                                            class="mobile-page-toolbar"
                                            data-testid="mobile-page-toolbar-{group.status}"
                                        >
                                            <span class="mobile-page-toolbar-title"
                                                >{t(group.labelKey)}</span
                                            >
                                            <ColumnViewMenu
                                                mode={group.viewMode}
                                                onChange={(mode) =>
                                                    setColumnViewMode(
                                                        group.status === "todo" ? "todo" : "doing",
                                                        mode
                                                    )}
                                            />
                                        </div>
                                    {/if}
                                    {#if group.recent.length > 0}
                                        {@render mobileRecentDone(group)}
                                    {/if}
                                    {#if group.viewMode !== "flat"}
                                        {#each group.viewGroups as viewGroup (groupKey(viewGroup))}
                                            {@const groupKeyValue = groupKey(viewGroup)}
                                            <section
                                                class="mobile-task-group"
                                                data-testid="mobile-task-group-{group.status}-{groupKeyValue}"
                                                data-group={groupKeyValue}
                                            >
                                                <div
                                                    class="mobile-task-group-header"
                                                    class:priority-0={viewGroup.kind ===
                                                        "priority" &&
                                                        viewGroup.priority === "0"}
                                                    class:priority-1={viewGroup.kind ===
                                                        "priority" &&
                                                        viewGroup.priority === "1"}
                                                    class:priority-2={viewGroup.kind ===
                                                        "priority" &&
                                                        viewGroup.priority === "2"}
                                                    data-testid="mobile-task-group-header-{group.status}-{groupKeyValue}"
                                                    data-group={groupKeyValue}
                                                >
                                                    <span class="mobile-task-group-name"
                                                        >{groupLabel(viewGroup)}</span
                                                    >
                                                    <span
                                                        class="mobile-task-group-count"
                                                        data-testid="mobile-task-group-count-{group.status}-{groupKeyValue}"
                                                        >{viewGroup.tasks.length}</span
                                                    >
                                                </div>
                                                {#each viewGroup.tasks as card (card.id)}
                                                    {@render mobileTaskCard(card, false)}
                                                {/each}
                                            </section>
                                        {/each}
                                    {:else if group.months.length > 1}
                                        {#each group.months as monthGroup (monthGroup.month)}
                                            <div
                                                class="mobile-month-label"
                                                data-testid="mobile-month-{group.status}-{monthGroup.month}"
                                            >
                                                {formatMonthLabel(monthGroup.month)}
                                            </div>
                                            {#each monthGroup.tasks as card (card.id)}
                                                {@render mobileTaskCard(card, false)}
                                            {/each}
                                        {/each}
                                    {:else}
                                        {#each group.rest as card (card.id)}
                                            {@render mobileTaskCard(card, false)}
                                        {/each}
                                    {/if}
                                    {#if group.tasks.length === 0}
                                        <div class="mobile-group-empty">{t("noTasks")}</div>
                                    {/if}
                                {/if}
                            {/if}
                        </section>
                    {/each}
                </div>
            {:else}
                <MobileTimeline
                    tasks={visibleTasks}
                    {meetings}
                    {calendarVisible}
                    {onOpenDetail}
                    {onOpenMeeting}
                    {onOpenHistory}
                    {onToggleDone}
                    {onLongPress}
                    now={current}
                />
            {/if}
        {/if}
    </div>

    <button
        class="mobile-fab"
        type="button"
        data-testid="mobile-fab"
        aria-label={t("newTask")}
        onclick={onCreate}
    >＋</button>
</div>

<style>
    .mobile-lock-now {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 4px 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 12px;
        background: transparent;
        color: inherit;
        font-size: 11px;
        white-space: nowrap;
        cursor: pointer;
    }

    .mobile-lock-now:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .mobile-kanban {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #1f2328);
    }

    .mobile-kanban-header {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: calc(6px + env(safe-area-inset-top)) 8px 6px;
        border-bottom: 1px solid var(--b3-border-color, #e5e7eb);
    }

    .mobile-kanban-icon-button {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: inherit;
    }

    .mobile-kanban-heading {
        flex: 1;
        min-width: 0;
        padding: 0 4px;
    }

    .mobile-kanban-title {
        font-size: 16px;
        font-weight: 600;
        line-height: 1.25;
    }

    .mobile-kanban-subtitle {
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .mobile-kanban-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 8px 12px calc(88px + env(safe-area-inset-bottom));
    }

    .mobile-board-status {
        margin: 12px 0;
        padding: 10px 12px;
        border-radius: 8px;
        background: var(--b3-theme-surface, #f2f3f5);
        font-size: 13px;
    }

    .mobile-board-status--error {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        background: #fdecea;
        color: #a4262c;
    }

    .mobile-notebook-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin: 8px 0;
        padding: 10px 12px;
        border: 1px solid #e0b252;
        border-radius: 8px;
        background: #fff6dd;
        color: #6b5200;
        font-size: 13px;
    }

    .mobile-kanban-action {
        min-height: 36px;
        padding: 0 12px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font: inherit;
        font-size: 12px;
    }

    .mobile-group {
        margin-bottom: 14px;
    }

    .mobile-cancelled-row {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        margin-bottom: 14px;
        padding: 10px 12px;
        border: 1px dashed var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: var(--b3-theme-surface, #f2f3f5);
        color: var(--b3-theme-on-surface-light, #6b7280);
        font: inherit;
        font-size: 13px;
        text-align: left;
    }

    .mobile-cancelled-toggle {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 0;
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
    }

    .mobile-group-header {
        position: sticky;
        top: 0;
        z-index: 1;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 2px;
        background: var(--b3-theme-background, #fff);
    }

    .mobile-group-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 14px;
        font-weight: 600;
    }

    .mobile-group-count {
        font-size: 12px;
        font-weight: 400;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .mobile-group-body {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .mobile-history-entry {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        box-sizing: border-box;
        min-height: 28px;
        padding: 4px 10px 4px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 6px;
        background: transparent;
        color: var(--b3-theme-on-surface, #5f6368);
        cursor: pointer;
        font: inherit;
        font-size: 12px;
        line-height: 18px;
        font-weight: 500;
        white-space: nowrap;
    }

    .mobile-history-entry:hover {
        background: var(--b3-list-hover, rgb(0 0 0 / 5%));
        color: var(--b3-theme-on-background, #1f2328);
    }

    .mobile-history-entry:active {
        background: var(--b3-list-hover, rgb(0 0 0 / 9%));
    }

    .mobile-history-entry:focus-visible {
        outline: 2px solid var(--b3-theme-primary);
        outline-offset: 1px;
    }

    .mobile-group-empty {
        padding: 10px 2px;
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-pending-history {
        margin-bottom: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--b3-border-color, #e5e7eb);
    }

    .mobile-meeting-future {
        margin-top: 10px;
    }

    .mobile-meeting-future-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 2px 2px 4px;
        font-size: 0.75rem;
        font-weight: 600;
        color: var(--b3-theme-on-background, #1f2328);
    }

    .mobile-meeting-future-count {
        font-weight: 400;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-pending-history-heading {
        padding: 2px 8px 4px;
        font-size: 12px;
        font-weight: 600;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .mobile-recent-done {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-bottom: 8px;
    }

    .mobile-recent-done-label {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .mobile-recent-done-header {
        width: 100%;
        padding: 4px 0;
        border: none;
        background: transparent;
        font-family: inherit;
        text-align: left;
        cursor: pointer;
    }

    .mobile-recent-done-chevron {
        flex: 0 0 auto;
        transition: transform 0.16s ease;
    }

    .mobile-recent-done-chevron.is-open {
        transform: rotate(90deg);
    }

    .mobile-recent-done-range {
        padding: 0 5px;
        border-radius: 8px;
        background: color-mix(in srgb, var(--daily-todo-accent) 14%, transparent);
        color: var(--daily-todo-accent);
        font-size: 10px;
        font-weight: 600;
        line-height: 16px;
    }

    .mobile-recent-done-count {
        margin-left: auto;
        min-width: 20px;
        padding: 0 6px;
        border-radius: 10px;
        background: var(--b3-theme-surface, #f2f3f5);
        font-size: 11px;
        font-weight: 500;
        line-height: 18px;
        text-align: center;
    }

    .mobile-month-label {
        padding: 4px 2px 0;
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .mobile-pills {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding-bottom: 8px;
    }

    .mobile-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex: 0 0 auto;
        min-height: 36px;
        padding: 0 12px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 18px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 13px;
    }

    .mobile-pill.is-active {
        border-color: var(--daily-todo-accent, #409eba);
        color: var(--daily-todo-accent, #409eba);
    }

    .mobile-pill-count {
        font-size: 11px;
        opacity: 0.8;
    }

    .mobile-pages {
        display: flex;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        overscroll-behavior-x: contain;
    }

    .mobile-page {
        flex: 0 0 100%;
        min-width: 0;
        scroll-snap-align: start;
        padding-right: 2px;
        box-sizing: border-box;
    }

    .mobile-page-section-title {
        padding: 6px 2px;
        font-size: 12px;
        font-weight: 600;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .mobile-page-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 2px;
    }

    .mobile-page-toolbar-title {
        font-size: 14px;
        font-weight: 600;
        color: var(--b3-theme-on-background, #1f2328);
    }

    .mobile-task-group {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .mobile-task-group-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 2px 0;
        color: var(--b3-theme-on-background, #1f2328);
        font-size: 12px;
        font-weight: 600;
    }

    .mobile-task-group-count {
        min-width: 18px;
        padding: 0 5px;
        border-radius: 9px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 11px;
        font-weight: 500;
        text-align: center;
    }

    .mobile-fab {
        position: absolute;
        right: 16px;
        bottom: calc(16px + env(safe-area-inset-bottom));
        display: flex;
        align-items: center;
        justify-content: center;
        width: 52px;
        height: 52px;
        border: 0;
        border-radius: 50%;
        background: var(--daily-todo-accent, #409eba);
        color: #fff;
        font-size: 24px;
        line-height: 1;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.24);
    }
</style>
