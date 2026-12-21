<script lang="ts">
    import { tick } from "svelte";
    import {
        formatMonthLabel,
        formatMonthShortLabel,
        formatPriorityLabel,
        t,
        tf
    } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { formatMmDd, type DateStr } from "@/model/dates";
    import { isTaskLocked, maskTitle, privacySession } from "@/model/privacy";
    import { reminderUnseen } from "@/model/reminders";
    import { settingsStore } from "@/model/settings";
    import type { Task, TaskFilter, TaskStatus } from "@/model/tasks";
    import { nowStore } from "@/stores/nowStore";
    import {
        buildTimelineDays,
        buildTimelineRows,
        buildTimelineSpine,
        groupTasksByYear,
        TIMELINE_SCROLL_PADDING_X,
        timelineFitPerRow,
        type TimelineDayGroup,
        type TimelineRowLayout,
        type TimelineSpine
    } from "@/model/timeline";
    import TimelineDayPopover from "@/ui/TimelineDayPopover.svelte";
    import TimelineMeetingItem from "@/ui/TimelineMeetingItem.svelte";

    let {
        tasks,
        filter,
        onOpenDetail,
        meetings = [],
        onOpenMeeting = () => undefined
    }: {
        tasks: Task[];
        filter: TaskFilter;
        onOpenDetail(taskId: string): void;
        meetings?: StoredMeeting[];
        onOpenMeeting?(blockId: string): void;
    } = $props();

    let period = $state("all");

    const periodTasks = $derived(
        period === "all" ? tasks : tasks.filter((task) => task.start.startsWith(period))
    );
    const periodMeetings = $derived(
        period === "all"
            ? meetings
            : meetings.filter((meeting) => meeting.event.date.startsWith(period))
    );
    const ensureDate = $derived(
        period === "all" || filter.today.startsWith(period) ? filter.today : undefined
    );
    const days = $derived(buildTimelineDays(periodTasks, periodMeetings, ensureDate));
    let viewportWidth = $state<number | null>(null);
    const fitPerRow = $derived(timelineFitPerRow(viewportWidth));
    const rows = $derived(buildTimelineRows(days, fitPerRow));
    const itemCount = $derived(periodTasks.length + periodMeetings.length);
    const years = $derived(
        groupTasksByYear([
            ...tasks,
            ...meetings.map((meeting) => ({ start: meeting.event.date as DateStr }))
        ])
    );
    const periodLabel = $derived(
        period === "all"
            ? t("filterAll")
            : /^\d{4}$/.test(period)
              ? tf("timelineYear", { year: period })
              : formatMonthLabel(period)
    );

    let canvasEl = $state<HTMLElement>();
    let spine = $state<TimelineSpine | null>(null);
    let spineWidth = $state(0);
    let spineHeight = $state(0);

    function measureSpine(): void {
        if (!canvasEl) {
            return;
        }
        const rect = canvasEl.getBoundingClientRect();
        const scrollTop = canvasEl.scrollTop;
        const layouts: TimelineRowLayout[] = [
            ...canvasEl.querySelectorAll<HTMLElement>(".timeline-row")
        ]
            .map((rowEl, rowIndex) => ({
                ltr: rowIndex % 2 === 0,
                dots: [...rowEl.querySelectorAll<HTMLElement>(".node-dot")].map((dotEl) => {
                    const dotRect = dotEl.getBoundingClientRect();
                    return {
                        x: dotRect.left - rect.left + dotRect.width / 2,
                        y: dotRect.top - rect.top + scrollTop + dotRect.height / 2,
                        date:
                            dotEl.closest<HTMLElement>(".timeline-node")?.dataset.date ?? ""
                    };
                })
            }))
            .filter((row) => row.dots.length > 0);
        spineWidth = canvasEl.clientWidth;
        spineHeight = canvasEl.scrollHeight;
        spine = buildTimelineSpine(layouts, spineWidth);
    }

    $effect(() => {
        void rows;
        measureSpine();
    });

    function measureViewport(): void {
        if (!canvasEl) {
            viewportWidth = null;
            return;
        }
        const width = canvasEl.clientWidth;
        // clientWidth is 0 before layout or while the board is hidden; that
        // is "unknown", not "zero width". A visible but cramped canvas
        // (clientWidth ≤ padding) is a real measurement and yields 0.
        viewportWidth =
            width > 0 ? Math.max(0, Math.round(width - TIMELINE_SCROLL_PADDING_X * 2)) : null;
    }

    $effect(() => {
        const onResize = () => {
            measureViewport();
            measureSpine();
        };
        onResize();
        window.addEventListener("resize", onResize);
        const observer =
            typeof ResizeObserver !== "undefined" && canvasEl
                ? new ResizeObserver(onResize)
                : null;
        if (canvasEl && observer) {
            observer.observe(canvasEl);
        }
        return () => {
            window.removeEventListener("resize", onResize);
            observer?.disconnect();
        };
    });

    let openDay = $state<TimelineDayGroup | null>(null);
    let triggerEl = $state<HTMLElement | null>(null);
    let anchor = $state({ left: 0, top: 0, bottom: 0 });

    function openDayFromElement(element: HTMLElement, group: TimelineDayGroup): void {
        const rect = element.getBoundingClientRect();
        triggerEl = element;
        anchor = {
            left: rect.left + rect.width / 2,
            top: rect.top,
            bottom: rect.bottom
        };
        openDay = group;
    }

    function closeDay(): void {
        openDay = null;
        const element = triggerEl;
        triggerEl = null;
        element?.focus({ preventScroll: true });
    }

    function openDayCard(event: MouseEvent, group: TimelineDayGroup): void {
        openDayFromElement(event.currentTarget as HTMLElement, group);
    }

    function handleDayKeydown(event: KeyboardEvent, group: TimelineDayGroup): void {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openDayFromElement(event.currentTarget as HTMLElement, group);
        }
    }

    function setPeriod(next: string): void {
        period = next;
        openDay = null;
        triggerEl = null;
    }

    async function jumpToToday(): Promise<void> {
        if (!(period === "all" || filter.today.startsWith(period))) {
            period = filter.today.slice(0, 7);
        }
        await tick();
        const node = canvasEl?.querySelector(".timeline-node.is-today");
        if (node instanceof HTMLElement) {
            try {
                node.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
            } catch {
                // jsdom does not implement scrollIntoView.
            }
            const card = node.querySelector(".node-card");
            if (card instanceof HTMLElement) {
                card.classList.add("is-flash");
                setTimeout(() => card.classList.remove("is-flash"), 900);
            }
        }
    }

    function statusLabel(status: TaskStatus): string {
        return t(`column${status[0].toUpperCase()}${status.slice(1)}`);
    }

    function dayLabel(group: TimelineDayGroup): string {
        const mmdd = formatMmDd(group.date).replace("-", "/");
        return group.date === filter.today ? `${t("filterToday")} · ${mmdd}` : mmdd;
    }

    function openSingle(task: Task): void {
        onOpenDetail(task.id);
    }

    function handleTaskKeydown(event: KeyboardEvent, task: Task): void {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openSingle(task);
        }
    }
    // Private tasks (spec 1.6.0 §6.1 / §6.2): a locked timeline node shows the masked title,
    // lock icon, priority pill, status label and reminder bell — no progress text or bar.
    const privacyEnabled = $derived($settingsStore.privacyEnabled);
    const privacyUnlocked = $derived($privacySession.unlocked);
    function nodeLocked(task: Task | undefined): boolean {
        return task !== undefined && isTaskLocked(task, privacyEnabled, privacyUnlocked);
    }
    function titleText(task: Task): string {
        return isTaskLocked(task, privacyEnabled, privacyUnlocked) ? maskTitle(task.title) : task.title;
    }

</script>

<div class="timeline-view" data-testid="timeline-view">
    <div class="timeline-toolbar">
        <div class="timeline-toolbar-left">
            <span class="timeline-filter" data-testid="timeline-filter">{periodLabel}</span>
            <span class="timeline-order">{t("timelineRecentFirst")}</span>
            <div class="timeline-stats" data-testid="timeline-stats">
                <span>{tf("timelineItemCount", { count: itemCount })}</span>
                <span>{tf("timelineDayCount", { count: days.length })}</span>
                <span>{tf("timelineRowCount", { count: rows.length })}</span>
            </div>
            <button
                class="today-button"
                type="button"
                data-testid="timeline-today-button"
                onclick={() => void jumpToToday()}
            >
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <circle
                        cx="6"
                        cy="6"
                        r="4.4"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.2"
                    />
                    <circle cx="6" cy="6" r="1.5" fill="currentColor" />
                </svg>
                {t("filterToday")}
            </button>
        </div>
        <div class="timeline-legend">
            <span class="legend-item"><i class="legend-dot status-todo"></i>{t("columnTodo")}</span>
            <span class="legend-item"><i class="legend-dot status-doing"></i>{t("columnDoing")}</span>
            <span class="legend-item"><i class="legend-dot status-done"></i>{t("columnDone")}</span>
            <span class="legend-item"><i class="legend-dot status-cancelled"></i>{t("columnCancelled")}</span>
            <span class="legend-item"><i class="legend-dot is-today"></i>{t("filterToday")}</span>
        </div>
    </div>

    <div class="timeline-layout">
        <main class="timeline-canvas">
            <div class="timeline-scroll" bind:this={canvasEl}>
            <svg
                class="timeline-spine"
                viewBox={`0 0 ${spineWidth} ${spineHeight}`}
                width={spineWidth}
                height={spineHeight}
                aria-hidden="true"
            >
                {#if spine}
                    <defs>
                        <marker
                            id="timeline-spine-arrow"
                            viewBox="0 0 8 8"
                            refX="6.5"
                            refY="4"
                            markerWidth="5"
                            markerHeight="5"
                            orient="auto"
                        >
                            <path class="spine-arrowhead" d="M0 0 L8 4 L0 8 Z"></path>
                        </marker>
                    </defs>
                    <path class="spine-glow" d={spine.path}></path>
                    <path class="spine-line" d={spine.path}></path>
                    <path
                        class="spine-line spine-future-arrow"
                        d={spine.futureArrowPath}
                        marker-end="url(#timeline-spine-arrow)"
                    ></path>
                    <circle
                        class="spine-terminal"
                        cx={spine.terminal.x}
                        cy={spine.terminal.y}
                        r="3.5"
                    ></circle>
                    {#each spine.yearNodes as node (node.atStart ? "start" : node.year)}
                        <g class="spine-year">
                            <circle
                                class="spine-year-ring"
                                cx={node.x}
                                cy={node.y}
                                r="7.5"
                            ></circle>
                            <text
                                class="spine-year-label"
                                x={node.labelX}
                                y={node.y - 12}
                                text-anchor="middle"
                            >{tf("timelineYear", { year: node.year })}</text>
                        </g>
                    {/each}
                {/if}
            </svg>
            {#each rows as row, rowIndex (rowIndex)}
                <section class="timeline-row" class:is-rtl={!row.ltr}>
                    <div class="timeline-row-inner">
                        {#each row.days as group (group.date)}
                            {@const top = group.tasks[0]}
                            {@const total = group.tasks.length + group.meetings.length}
                            {@const singleMeeting =
                                total === 1 && group.meetings.length === 1
                                    ? group.meetings[0]
                                    : null}
                            {@const isToday = group.date === filter.today}
                            {@const isEmptyToday = total === 0}
                            {@const isStack = total > 1}
                            {@const dotStatus = top === undefined ? "meeting" : top.status}
                            {@const dotClass = isEmptyToday ? "is-empty-today" : `status-${dotStatus}`}
                            {@const preview = [
                                ...group.meetings.map((entry) => ({
                                    kind: "meeting" as const,
                                    key: `m:${entry.blockId}`,
                                    entry
                                })),
                                ...group.tasks.map((entry) => ({
                                    kind: "task" as const,
                                    key: `t:${entry.id}`,
                                    entry
                                }))
                            ]}
                            <div
                                class="timeline-node"
                                class:is-today={isToday}
                                class:is-empty-today={isEmptyToday}
                                class:is-stack={isStack}
                                data-date={group.date}
                            >
                                <span class="node-date" class:is-today={isToday}>
                                    {dayLabel(group)}
                                </span>
                                <span class="node-dot-wrap">
                                    <span
                                        class="node-dot {dotClass}"
                                        class:is-stack={isStack}
                                        class:is-today={isToday}
                                    ></span>
                                </span>
                                <span class="node-stem"></span>
                                {#if isEmptyToday}
                                    <div
                                        class="node-card is-empty-today"
                                        data-testid="timeline-today-empty"
                                    >
                                        {t("timelineTodayEmpty", "今天暂无任务")}
                                    </div>
                                {:else if isStack}
                                    <div
                                        class="node-card day-card"
                                        role="button"
                                        tabindex="0"
                                        data-testid="timeline-day-{group.date}"
                                        aria-haspopup="dialog"
                                        aria-expanded={openDay?.date === group.date}
                                        aria-controls={openDay?.date === group.date
                                            ? "timeline-day-popover"
                                            : undefined}
                                        aria-label={tf("timelineOpenDay", {
                                            date: dayLabel(group),
                                            count: total
                                        })}
                                        onclick={(event) => openDayCard(event, group)}
                                        onkeydown={(event) => handleDayKeydown(event, group)}
                                    >
                                        <span class="day-card-head">
                                            <span class="day-card-count">
                                                {tf("timelineSameDay", { count: total })}
                                            </span>
                                            <span class="day-card-hint">
                                                {t("timelineExpand")}
                                                <span aria-hidden="true">›</span>
                                            </span>
                                        </span>
                                        <ul class="day-title-list">
                                            {#each preview.slice(0, 3) as item (item.key)}
                                                <li>
                                                    {#if item.kind === "meeting"}
                                                        <span class="day-title-icon" aria-hidden="true">📅</span>
                                                        <span
                                                            class="day-title-text"
                                                            title={item.entry.event.title}
                                                        >
                                                            {item.entry.event.title}
                                                        </span>
                                                        <span class="day-title-time">
                                                            {item.entry.event.allDay
                                                                ? t("meetingAllDay", "全天")
                                                                : item.entry.event.start.slice(11)}
                                                        </span>
                                                    {:else}
                                                        <span
                                                            class="day-title-dot status-{item.entry.status}"
                                                        ></span>
                                                        <span
                                                            class="day-title-text"
                                                            title={titleText(item.entry)}
                                                        >
                                                            {titleText(item.entry)}
                                                        </span>
                                                        <span
                                                            class="day-title-prio prio-{item.entry.priority}"
                                                        >
                                                            {formatPriorityLabel(
                                                                item.entry.priority,
                                                                $settingsStore.priorityLabels[
                                                                    item.entry.priority
                                                                ],
                                                                `P${item.entry.priority}`
                                                            )}
                                                        </span>
                                                    {/if}
                                                </li>
                                            {/each}
                                            {#if preview.length > 3}
                                                <li class="day-title-more">
                                                    {tf("timelineMore", {
                                                        count: preview.length - 3
                                                    })}
                                                </li>
                                            {/if}
                                        </ul>
                                    </div>
                                {:else if singleMeeting !== null}
                                    <div class="node-card meeting-node-card">
                                        <TimelineMeetingItem
                                            meeting={singleMeeting}
                                            current={$nowStore}
                                            onOpen={onOpenMeeting}
                                        />
                                    </div>
                                {:else if top !== undefined}
                                    <div
                                        class="node-card status-{top.status} prio-{top.priority}"
                                        role="button"
                                        tabindex="0"
                                        data-testid="timeline-task-{top.id}"
                                        onclick={() => openSingle(top)}
                                        onkeydown={(event) => handleTaskKeydown(event, top)}
                                    >
                                        <div class="card-head">
                                            <span class="card-title" title={titleText(top)}>{titleText(top)}</span>
                                            {#if nodeLocked(top)}
                                                <span
                                                    class="card-lock"
                                                    data-testid="timeline-lock-{top.id}"
                                                    role="img"
                                                    aria-label={t("privacyLockedAria")}
                                                    title={t("privacyLockedAria")}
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
                                                </span>
                                            {/if}
                                            {#if !nodeLocked(top) && $settingsStore.reminderEnabled && reminderUnseen(top, $nowStore, $settingsStore.reminderIconSince)}
                                                <span
                                                    class="card-reminder"
                                                    data-testid="timeline-reminder-{top.id}"
                                                    role="img"
                                                    title={t("reminderDueIcon")}
                                                    aria-label={t("reminderDueIcon")}
                                                >
                                                    <svg
                                                        width="11"
                                                        height="11"
                                                        viewBox="0 0 16 16"
                                                        aria-hidden="true"
                                                    >
                                                        <path
                                                            d="M8 1.5A4.5 4.5 0 0 0 3.5 6v2.3L2.2 11h11.6l-1.3-2.7V6A4.5 4.5 0 0 0 8 1.5Z"
                                                            fill="none"
                                                            stroke="currentColor"
                                                            stroke-width="1.5"
                                                            stroke-linejoin="round"
                                                        />
                                                        <path
                                                            d="M6.3 13a1.8 1.8 0 0 0 3.4 0"
                                                            fill="none"
                                                            stroke="currentColor"
                                                            stroke-width="1.5"
                                                            stroke-linecap="round"
                                                        />
                                                    </svg>
                                                </span>
                                            {/if}
                                            <span class="prio-pill">
                                                {formatPriorityLabel(
                                                    top.priority,
                                                    $settingsStore.priorityLabels[top.priority],
                                                    `P${top.priority}`
                                                )}
                                            </span>
                                        </div>
                                        <div class="card-foot">
                                            <span class="status-label">{statusLabel(top.status)}</span>
                                            {#if !nodeLocked(top)}
                                                <span class="progress-text">
                                                    {top.status === "doing" ||
                                                    top.status === "done" ||
                                                    top.progress > 0
                                                        ? `${top.progress}%`
                                                        : ""}
                                                </span>
                                            {/if}
                                        </div>
                                        {#if !nodeLocked(top) &&
                                        (top.status === "doing" ||
                                            top.status === "done" ||
                                            top.progress > 0)}
                                            <span class="card-progress">
                                                <span
                                                    class="card-progress-fill"
                                                    style="width: {top.progress}%"
                                                ></span>
                                            </span>
                                        {/if}
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>
                </section>
            {/each}
            {#if days.length === 0}
                <div class="timeline-empty">{t("timelineEmpty")}</div>
            {/if}
            </div>
        </main>
        <aside class="year-rail" aria-label={t("timelineIndex")}>
            <div class="rail-head">
                <span>{t("timelineIndex")}</span>
                <span class="rail-total">{tf("timelineItemCount", { count: tasks.length + meetings.length })}</span>
            </div>
            <div class="rail-body">
                <div class="rail-tree">
                    <button
                        class="rail-item all"
                        type="button"
                        data-testid="rail-all"
                        aria-pressed={period === "all"}
                        class:is-active={period === "all"}
                        onclick={() => setPeriod("all")}
                    >
                        <span class="rail-node"></span>
                        <span class="rail-label">{t("filterAll")}</span>
                        <span class="rail-count">{tasks.length + meetings.length}</span>
                    </button>
                    {#each years as group (group.year)}
                        <div
                            class="rail-group"
                            class:is-ancestor={period.startsWith(group.year)}
                        >
                            <button
                                class="rail-item year"
                                type="button"
                                data-testid="rail-year-{group.year}"
                                aria-pressed={period === group.year}
                                class:is-active={period === group.year}
                                onclick={() => setPeriod(group.year)}
                            >
                                <span class="rail-node"></span>
                                <span class="rail-label">
                                    {tf("timelineYear", { year: group.year })}
                                </span>
                                <span class="rail-count">{group.count}</span>
                            </button>
                            {#each group.months as month (month.month)}
                                {@const key = `${group.year}-${month.month}`}
                                <button
                                    class="rail-item month"
                                    type="button"
                                    data-testid="rail-month-{key}"
                                    aria-pressed={period === key}
                                    class:is-active={period === key}
                                    onclick={() => setPeriod(key)}
                                >
                                    <span class="rail-node"></span>
                                    <span class="rail-label">{formatMonthShortLabel(key)}</span>
                                    {#if key === filter.today.slice(0, 7)}
                                        <span class="rail-month-chip">{t("monthCurrent")}</span>
                                    {/if}
                                    <span class="rail-count">{month.count}</span>
                                </button>
                            {/each}
                        </div>
                    {/each}
                </div>
            </div>
        </aside>
    </div>

    {#if openDay}
        <TimelineDayPopover
            group={openDay}
            today={filter.today}
            {anchor}
            onClose={closeDay}
            onOpenTask={(taskId) => {
                openDay = null;
                triggerEl = null;
                onOpenDetail(taskId);
            }}
            onOpenMeeting={(blockId) => {
                openDay = null;
                triggerEl = null;
                onOpenMeeting(blockId);
            }}
        />
    {/if}
</div>

<style>
    .card-lock {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .timeline-view {
        --timeline-thread: var(--daily-todo-accent, #409eba);
        --timeline-thread-strong: color-mix(
            in srgb,
            var(--daily-todo-accent, #409eba) 75%,
            var(--b3-theme-on-background, #1f2328)
        );
        --timeline-thread-soft: color-mix(
            in srgb,
            var(--daily-todo-accent, #409eba) 10%,
            transparent
        );
        --timeline-page: var(--b3-theme-background, #fff);
        --timeline-canvas: var(--b3-theme-surface, #f2f3f5);
        --timeline-card: var(--b3-theme-background, #fff);
        --timeline-ink: var(--b3-theme-on-background, #1f2328);
        --timeline-muted: var(--b3-theme-on-surface, #6b7280);
        --timeline-faint: color-mix(in srgb, var(--timeline-muted) 70%, transparent);
        --timeline-hairline: var(--b3-border-color, #d7dae0);
        --timeline-today: #e5534b;
        --timeline-done: #4b876a;
        --timeline-cancelled: #8d9896;
        --timeline-todo: var(--b3-theme-on-surface, #8a8f98);
        --timeline-p0: #e5534b;
        --timeline-p1: #e8a33d;
        --timeline-p2: #6b8cae;
        display: flex;
        flex: 1;
        flex-direction: column;
        gap: 10px;
        min-height: 0;
        color: var(--timeline-ink);
        font-size: 12px;
    }

    /* ── Toolbar ─────────────────────────────────────────────── */

    .timeline-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-height: 28px;
    }

    .timeline-toolbar-left {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        min-width: 0;
    }

    .timeline-filter {
        display: inline-flex;
        align-items: center;
        height: 20px;
        padding: 0 8px;
        border-radius: 10px;
        background: color-mix(in srgb, var(--timeline-thread) 10%, transparent);
        color: var(--timeline-thread-strong);
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
    }

    .timeline-order {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: var(--timeline-faint);
        font-size: 11px;
        white-space: nowrap;
    }

    .timeline-stats {
        display: flex;
        align-items: center;
        gap: 12px;
        color: var(--timeline-faint);
        font-size: 11px;
        white-space: nowrap;
    }

    .today-button {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 24px;
        padding: 0 8px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: var(--timeline-muted);
        font: inherit;
        font-size: 11px;
        cursor: pointer;
    }

    .today-button:hover {
        background: var(--timeline-thread-soft);
        color: var(--timeline-thread-strong);
    }

    .today-button:focus-visible {
        outline: 2px solid var(--timeline-thread);
        outline-offset: 1px;
    }

    .today-button svg {
        color: var(--timeline-thread-strong);
    }

    .timeline-legend {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
        color: var(--timeline-muted);
        font-size: 11px;
    }

    .legend-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        white-space: nowrap;
    }

    .legend-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--timeline-todo);
    }

    .legend-dot.status-doing {
        background: var(--timeline-thread);
    }

    .legend-dot.status-done {
        background: var(--timeline-done);
    }

    .legend-dot.status-cancelled {
        background: var(--timeline-cancelled);
    }

    .legend-dot.is-today {
        background: var(--timeline-today);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--timeline-today) 16%, transparent);
    }

    /* ── Layout ──────────────────────────────────────────────── */

    .timeline-layout {
        display: flex;
        flex: 1;
        gap: 16px;
        min-height: 0;
    }

    .timeline-canvas {
        position: relative;
        display: flex;
        flex: 1;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        overflow: hidden;
        border: 1px solid var(--timeline-hairline);
        border-radius: 12px;
        background-color: var(--timeline-canvas);
        background-image: radial-gradient(
            color-mix(in srgb, var(--timeline-ink) 5%, transparent) 1px,
            transparent 1px
        );
        background-size: 22px 22px;
    }

    .timeline-scroll {
        position: relative;
        flex: 1;
        min-height: 0;
        padding: 10px 28px;
        overflow-y: auto;
        scrollbar-width: thin;
    }

    .timeline-empty {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--timeline-faint);
        font-size: 12px;
    }

    /* ── Spine ───────────────────────────────────────────────── */

    .timeline-spine {
        position: absolute;
        top: 0;
        left: 0;
        z-index: 1;
        overflow: visible;
        pointer-events: none;
    }

    .spine-glow {
        fill: none;
        stroke: var(--timeline-thread);
        stroke-width: 9;
        stroke-linecap: round;
        stroke-linejoin: round;
        opacity: 0.07;
    }

    .spine-line {
        fill: none;
        stroke: var(--timeline-thread);
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
        opacity: 0.75;
    }

    .spine-terminal {
        fill: var(--timeline-thread);
        opacity: 0.8;
    }

    .spine-arrowhead {
        fill: var(--timeline-thread);
        opacity: 0.85;
    }

    .spine-year-ring {
        fill: var(--timeline-canvas);
        stroke: var(--timeline-thread-strong);
        stroke-width: 2.5;
    }

    .spine-year-label {
        fill: var(--timeline-thread-strong);
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.08em;
        paint-order: stroke;
        stroke: var(--timeline-canvas);
        stroke-width: 3px;
    }

    /* ── Rows and day nodes ──────────────────────────────────── */

    .timeline-row {
        position: relative;
        z-index: 2;
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        min-height: 170px;
    }

    .timeline-row-inner {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 18px;
        width: 100%;
    }

    .timeline-row.is-rtl .timeline-row-inner {
        flex-direction: row-reverse;
    }

    .timeline-node {
        display: flex;
        flex: 1 1 0;
        flex-direction: column;
        align-items: center;
        min-width: 0;
        max-width: 244px;
    }

    .timeline-node.is-stack {
        padding-bottom: 12px;
    }

    .node-date {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 16px;
        color: var(--timeline-muted);
        font-size: 10px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.04em;
        white-space: nowrap;
    }

    .node-date.is-today {
        color: var(--timeline-today);
        font-weight: 700;
    }

    .node-date.is-today::before {
        content: "";
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--timeline-today);
    }

    .node-dot-wrap {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        height: 18px;
    }

    .node-dot {
        --dot-color: var(--timeline-todo);
        position: relative;
        z-index: 3;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--dot-color);
        box-shadow: 0 0 0 3px var(--timeline-canvas);
    }

    .node-dot.status-doing {
        --dot-color: var(--timeline-thread);
    }

    .node-dot.status-done {
        --dot-color: var(--timeline-done);
    }

    .node-dot.status-cancelled {
        --dot-color: var(--timeline-cancelled);
    }

    .node-dot.is-stack {
        width: 12px;
        height: 12px;
        border: 1.5px solid var(--dot-color);
        background: transparent;
    }

    .node-dot.is-stack::after {
        content: "";
        position: absolute;
        inset: 2.5px;
        border-radius: 50%;
        background: var(--dot-color);
    }

    .node-dot.is-today {
        --dot-color: var(--timeline-today);
        box-shadow:
            0 0 0 3px var(--timeline-canvas),
            0 0 0 5px color-mix(in srgb, var(--timeline-today) 16%, transparent);
    }

    .node-dot.is-today.is-empty-today {
        box-sizing: border-box;
        width: 10px;
        height: 10px;
        border: 2px solid var(--timeline-today);
        background: var(--timeline-canvas);
        --dot-color: var(--timeline-today);
        box-shadow:
            0 0 0 3px var(--timeline-canvas),
            0 0 0 5px color-mix(in srgb, var(--timeline-today) 16%, transparent);
    }

    .node-stem {
        width: 1px;
        height: 12px;
        background: var(--timeline-hairline);
    }

    /* ── Cards ───────────────────────────────────────────────── */

    .node-card {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 4px;
        box-sizing: border-box;
        width: 100%;
        /* Outer height matches the old content-box card (84 + 19 + 2). */
        height: 105px;
        padding: 9px 10px 10px;
        border: 1px solid var(--timeline-hairline);
        border-left: 3px solid var(--timeline-p2);
        border-radius: 6px;
        background: var(--timeline-card);
        box-shadow:
            0 1px 2px rgba(30, 43, 46, 0.05),
            0 10px 24px -18px rgba(30, 43, 46, 0.22);
        cursor: pointer;
        transition:
            transform 0.16s ease,
            box-shadow 0.16s ease;
    }

    .node-card.meeting-node-card {
        height: auto;
        padding: 0;
        border: none;
        background: transparent;
        box-shadow: none;
    }

    .node-card.meeting-node-card::before {
        display: none;
    }

    .node-dot.status-meeting {
        --dot-color: var(--timeline-thread);
    }

    .day-title-icon {
        flex: 0 0 auto;
        font-size: 10px;
    }

    .day-title-time {
        flex: 0 0 auto;
        color: var(--timeline-faint);
        font-size: 9px;
        font-variant-numeric: tabular-nums;
    }

    .node-card::before {
        content: "";
        position: absolute;
        top: -5px;
        left: 50%;
        z-index: 2;
        width: 7px;
        height: 7px;
        border: 1.5px solid var(--timeline-thread);
        border-radius: 50%;
        background: var(--timeline-card);
        box-shadow: 0 0 0 2px var(--timeline-canvas);
        transform: translateX(-50%);
        pointer-events: none;
    }

    .node-card:hover {
        transform: translateY(-1px);
        box-shadow:
            0 2px 4px rgba(30, 43, 46, 0.07),
            0 14px 30px -18px rgba(30, 43, 46, 0.28);
    }

    .node-card.is-empty-today {
        align-items: center;
        justify-content: center;
        height: auto;
        min-height: 56px;
        padding: 10px;
        border: 1px dashed var(--timeline-hairline);
        border-radius: 6px;
        background: color-mix(in srgb, var(--timeline-card) 45%, transparent);
        box-shadow: none;
        color: var(--timeline-muted);
        font-size: 12px;
        font-weight: 500;
        line-height: 1.5;
        text-align: center;
        cursor: default;
        transform: none;
        transition: none;
    }

    .node-card.is-empty-today::before {
        display: none;
    }

    .node-card.is-empty-today:hover {
        transform: none;
        box-shadow: none;
    }

    .node-card.prio-0 {
        border-left-color: var(--timeline-p0);
    }

    .node-card.prio-1 {
        border-left-color: var(--timeline-p1);
    }

    .node-card.prio-2 {
        border-left-color: var(--timeline-p2);
    }

    .node-card.status-doing {
        border-color: color-mix(in srgb, var(--timeline-thread) 35%, var(--timeline-hairline));
        background: color-mix(in srgb, var(--timeline-thread) 5%, var(--timeline-card));
    }

    .node-card.status-done {
        border-color: color-mix(in srgb, var(--timeline-done) 30%, var(--timeline-hairline));
        background: color-mix(in srgb, var(--timeline-done) 5%, var(--timeline-card));
    }

    .node-card.status-cancelled {
        border-style: dashed;
        border-left-style: solid;
        border-color: color-mix(in srgb, var(--timeline-cancelled) 40%, var(--timeline-hairline));
        background: color-mix(in srgb, var(--timeline-cancelled) 5%, var(--timeline-card));
    }

    .node-card.status-cancelled .card-title {
        color: var(--timeline-muted);
        text-decoration: line-through;
    }

    .card-head {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        min-width: 0;
    }

    .card-reminder {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        margin-top: 1px;
        border-radius: 50%;
        background: #fbf0e7;
        color: #c2703f;
    }

    .card-title {
        display: -webkit-box;
        flex: 1;
        overflow: hidden;
        font-size: 13px;
        font-weight: 600;
        line-height: 1.35;
        word-break: break-word;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
    }

    .prio-pill {
        flex: 0 0 auto;
        padding: 0 3px;
        border-radius: 3px;
        background: color-mix(in srgb, var(--timeline-p2) 13%, transparent);
        color: var(--timeline-p2);
        font-size: 9px;
        font-weight: 700;
        line-height: 14px;
    }

    .node-card.prio-0 .prio-pill {
        background: color-mix(in srgb, var(--timeline-p0) 13%, transparent);
        color: var(--timeline-p0);
    }

    .node-card.prio-1 .prio-pill {
        background: color-mix(in srgb, var(--timeline-p1) 15%, transparent);
        color: var(--timeline-p1);
    }

    .card-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: auto;
        color: var(--timeline-muted);
        font-size: 10px;
        white-space: nowrap;
    }

    .status-label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .status-label::before {
        content: "";
        flex: 0 0 auto;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--timeline-muted);
    }

    .node-card.status-doing .status-label::before {
        background: var(--timeline-thread);
    }

    .node-card.status-done .status-label::before {
        background: var(--timeline-done);
    }

    .node-card.status-cancelled .status-label::before {
        background: var(--timeline-cancelled);
    }

    .progress-text {
        color: var(--timeline-faint);
        font-variant-numeric: tabular-nums;
    }

    .card-progress {
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        height: 2px;
        background: color-mix(in srgb, var(--timeline-thread) 10%, transparent);
    }

    .card-progress-fill {
        display: block;
        height: 100%;
        background: var(--timeline-thread);
    }

    .node-card.status-done .card-progress {
        background: color-mix(in srgb, var(--timeline-done) 12%, transparent);
    }

    .node-card.status-done .card-progress-fill {
        background: var(--timeline-done);
    }

    /* ── Same-day card ───────────────────────────────────────── */

    .node-card.day-card {
        height: auto;
        /* Old content-box minimum outer height: 76 + 17 + 2. */
        min-height: 95px;
        padding: 8px 10px 9px;
        border-left: 3px solid var(--timeline-thread);
    }

    .day-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: var(--timeline-faint);
        font-size: 9px;
        line-height: 1.2;
    }

    .day-card-count {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: var(--timeline-thread-strong);
        font-weight: 600;
        white-space: nowrap;
    }

    .day-card-count::before {
        content: "";
        width: 7px;
        height: 7px;
        border: 1px solid var(--timeline-thread);
        border-radius: 1.5px;
        box-shadow: 2px -2px 0 -0.5px color-mix(in srgb, var(--timeline-thread) 50%, transparent);
    }

    .day-card-hint {
        color: var(--timeline-faint);
        font-size: 9px;
        white-space: nowrap;
    }

    .day-title-list {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        margin: 5px 0 0;
        padding: 0;
        list-style: none;
    }

    .day-title-list li {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        font-size: 11px;
        line-height: 1.35;
    }

    .day-title-dot {
        flex: 0 0 auto;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--timeline-todo);
    }

    .day-title-dot.status-doing {
        background: var(--timeline-thread);
    }

    .day-title-dot.status-done {
        background: var(--timeline-done);
    }

    .day-title-dot.status-cancelled {
        background: var(--timeline-cancelled);
    }

    .day-title-text {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        color: var(--timeline-ink);
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .day-title-prio {
        flex: 0 0 auto;
        padding: 0 2px;
        border-radius: 2px;
        background: color-mix(in srgb, var(--timeline-p2) 13%, transparent);
        color: var(--timeline-p2);
        font-size: 8px;
        font-weight: 700;
        line-height: 12px;
    }

    .day-title-prio.prio-0 {
        background: color-mix(in srgb, var(--timeline-p0) 13%, transparent);
        color: var(--timeline-p0);
    }

    .day-title-prio.prio-1 {
        background: color-mix(in srgb, var(--timeline-p1) 15%, transparent);
        color: var(--timeline-p1);
    }

    .day-title-more {
        color: var(--timeline-faint);
        font-size: 9.5px;
        padding-left: 10px;
    }

    .node-card.is-flash {
        outline: 2px solid var(--timeline-today);
        outline-offset: 2px;
    }

    /* ── Year rail ───────────────────────────────────────────── */

    .year-rail {
        display: flex;
        flex: 0 0 190px;
        flex-direction: column;
        min-height: 0;
        padding-left: 14px;
        border-left: 1px solid var(--timeline-hairline);
    }

    .rail-head {
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 1px 2px 10px;
        color: var(--timeline-muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
    }

    .rail-total {
        color: var(--timeline-faint);
        font-size: 10px;
        font-weight: 400;
        letter-spacing: 0;
        font-variant-numeric: tabular-nums;
    }

    .rail-body {
        flex: 1;
        min-height: 0;
        padding: 2px 0 12px;
        overflow-y: auto;
        scrollbar-width: thin;
    }

    .rail-tree {
        position: relative;
    }

    .rail-tree::before {
        content: "";
        position: absolute;
        top: 10px;
        bottom: 10px;
        left: 24px;
        width: 1px;
        background: linear-gradient(
            var(--timeline-thread),
            color-mix(in srgb, var(--timeline-thread) 50%, transparent) 78%,
            transparent
        );
        opacity: 0.4;
    }

    .rail-group {
        position: relative;
        padding: 2px 0;
    }

    .rail-item {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        height: 30px;
        padding: 0 4px 0 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--timeline-ink);
        font: inherit;
        text-align: left;
        cursor: pointer;
    }

    .rail-item:hover {
        background: var(--timeline-thread-soft);
    }

    .rail-item.is-active {
        background: var(--timeline-thread-soft);
        color: var(--timeline-thread-strong);
    }

    .rail-item:focus-visible {
        outline: 2px solid var(--timeline-thread);
        outline-offset: -2px;
    }

    .rail-node {
        position: relative;
        display: flex;
        flex: 0 0 48px;
        align-items: center;
        justify-content: center;
        height: 100%;
    }

    .rail-node::before {
        content: "";
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--timeline-cancelled);
        box-shadow: 0 0 0 3px var(--timeline-page);
    }

    .rail-item.year .rail-node::before,
    .rail-item.all .rail-node::before {
        width: 9px;
        height: 9px;
        border: 1.5px solid var(--timeline-p2);
        background: transparent;
    }

    .rail-item.is-active .rail-node::before {
        border-color: var(--timeline-thread);
        background: var(--timeline-thread);
        box-shadow:
            0 0 0 3px var(--timeline-page),
            0 0 0 5px var(--timeline-thread-soft);
    }

    .rail-label {
        flex: 1;
        overflow: hidden;
        font-size: 12px;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .rail-item.year .rail-label {
        font-weight: 600;
    }

    .rail-item.month {
        height: 27px;
    }

    .rail-item.month .rail-label {
        padding-left: 10px;
        color: var(--timeline-muted);
        font-size: 11.5px;
        font-weight: 400;
    }

    .rail-item.month.is-active .rail-label {
        color: var(--timeline-thread-strong);
    }

    .rail-group.is-ancestor .rail-item.year .rail-label {
        color: var(--timeline-thread-strong);
    }

    .rail-count {
        flex: 0 0 auto;
        color: var(--timeline-faint);
        font-size: 10px;
        font-variant-numeric: tabular-nums;
    }

    .rail-month-chip {
        flex: 0 0 auto;
        color: var(--timeline-today);
        font-size: 9px;
        font-weight: 700;
    }

    @media (max-width: 1100px) {
        .year-rail {
            flex-basis: 150px;
        }
    }
</style>
