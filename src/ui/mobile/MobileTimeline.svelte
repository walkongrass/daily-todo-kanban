<script lang="ts">
    import { formatMonthDayLabel, t } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingDayLabel } from "@/model/calendar/meetingDays";
    import { localDateTime } from "@/model/calendar/ical";
    import { addDays, type DateStr } from "@/model/dates";
    import type { Task } from "@/model/tasks";
    import { buildTimelineDays } from "@/model/timeline";
    import { nowStore } from "@/stores/nowStore";
    import TaskCard from "@/ui/TaskCard.svelte";
    import TimelineMeetingItem from "@/ui/TimelineMeetingItem.svelte";

    let {
        tasks,
        meetings,
        calendarVisible,
        onOpenDetail = () => undefined,
        onOpenMeeting = () => undefined,
        onToggleDone = () => undefined,
        onLongPress = () => undefined,
        now
    }: {
        tasks: Task[];
        meetings: StoredMeeting[];
        calendarVisible: boolean;
        onOpenDetail?(taskId: string): void;
        onOpenMeeting?(blockId: string): void;
        onToggleDone?(taskId: string, done: boolean): void;
        onLongPress?(taskId: string): void;
        now?: Date;
    } = $props();

    const current = $derived(now ?? $nowStore);
    const todayDate = $derived(localDateTime(current).date);
    const visibleMeetings = $derived(calendarVisible ? meetings : []);
    const days = $derived(buildTimelineDays(tasks, visibleMeetings));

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
</style>
