<script lang="ts">
    import { formatMonthDayLabel, t } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingDayLabel } from "@/model/calendar/meetingDays";
    import { localDateTime } from "@/model/calendar/ical";
    import { addDays, type DateStr } from "@/model/dates";
    import type { Task } from "@/model/tasks";
    import { buildTimelineDays } from "@/model/timeline";
    import { nowStore } from "@/stores/nowStore";
    import HistoryIcon from "@/ui/HistoryIcon.svelte";
    import TaskCard from "@/ui/TaskCard.svelte";
    import TimelineMeetingItem from "@/ui/TimelineMeetingItem.svelte";

    let {
        tasks,
        meetings,
        calendarVisible,
        onOpenDetail = () => undefined,
        onOpenMeeting = () => undefined,
        onOpenHistory = () => undefined,
        onToggleDone = () => undefined,
        onLongPress = () => undefined,
        now
    }: {
        tasks: Task[];
        meetings: StoredMeeting[];
        calendarVisible: boolean;
        onOpenDetail?(taskId: string): void;
        onOpenMeeting?(blockId: string): void;
        onOpenHistory?(): void;
        onToggleDone?(taskId: string, done: boolean): void;
        onLongPress?(taskId: string): void;
        now?: Date;
    } = $props();

    const current = $derived(now ?? $nowStore);
    const todayDate = $derived(localDateTime(current).date);
    const visibleMeetings = $derived(calendarVisible ? meetings : []);
    const days = $derived(buildTimelineDays(tasks, visibleMeetings, todayDate));

    function dayLabel(date: DateStr): string {
        const label = formatMonthDayLabel(date);
        if (date === todayDate) {
            return `${t("filterToday", "今天")} · ${label}`;
        }
        return meetingDayLabel(date, todayDate);
    }

    function isTomorrow(date: DateStr): boolean {
        return date === addDays(todayDate as DateStr, 1);
    }
</script>

<div class="mobile-timeline" data-testid="mobile-timeline">
    {#if calendarVisible}
        <div class="mobile-timeline-history-row">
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
    {/if}
    {#if days.length === 0}
        <div class="mobile-timeline-empty">{t("timelineEmpty", "该时间段暂无任务")}</div>
    {:else}
        {#each days as group (group.date)}
            <section
                class="mobile-timeline-day"
                data-testid="mobile-timeline-day-{group.date}"
            >
                <header
                    class="mobile-timeline-day-head"
                    class:is-today={group.date === todayDate}
                    class:is-tomorrow={isTomorrow(group.date as DateStr)}
                >
                    {dayLabel(group.date as DateStr)}
                </header>
                {#if group.meetings.length === 0 && group.tasks.length === 0}
                    <div
                        class="mobile-timeline-today-empty"
                        data-testid="mobile-timeline-today-empty"
                    >
                        {t("timelineTodayEmpty", "今天暂无任务")}
                    </div>
                {:else}
                    {#each group.meetings as meeting (meeting.blockId)}
                        <TimelineMeetingItem
                            {meeting}
                            current={current}
                            onOpen={onOpenMeeting}
                        />
                    {/each}
                    {#each group.tasks as task (task.id)}
                        <TaskCard
                            {task}
                            mobile
                            {onOpenDetail}
                            {onToggleDone}
                            {onLongPress}
                        />
                    {/each}
                {/if}
            </section>
        {/each}
    {/if}
</div>

<style>
    .mobile-timeline {
        display: flex;
        flex: 1;
        flex-direction: column;
        gap: 14px;
        min-height: 0;
        padding: 8px 12px 24px;
        overflow-y: auto;
    }

    .mobile-timeline-history-row {
        display: flex;
        justify-content: flex-end;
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

    .mobile-timeline-day {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .mobile-timeline-day-head {
        position: sticky;
        top: 0;
        z-index: 1;
        padding: 4px 2px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.78rem;
        font-weight: 600;
    }

    .mobile-timeline-day-head.is-today {
        color: var(--daily-todo-accent, #409eba);
    }

    .mobile-timeline-empty {
        padding: 40px 0;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.85rem;
        text-align: center;
    }

    .mobile-timeline-today-empty {
        padding: 12px;
        border: 1px dashed var(--b3-border-color, #d7dae0);
        border-radius: 6px;
        background: transparent;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.85rem;
        line-height: 1.5;
        text-align: center;
        cursor: default;
    }
</style>
