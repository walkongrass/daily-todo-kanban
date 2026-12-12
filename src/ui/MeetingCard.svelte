<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingCardStatus, meetingStatusKey } from "@/stores/calendarStore";

    let {
        meeting,
        current,
        accountNames,
        calendarNames,
        failed = false,
        onOpenMeeting
    }: {
        meeting: StoredMeeting;
        current: Date;
        accountNames: Record<string, string>;
        calendarNames: Record<string, string>;
        failed?: boolean;
        onOpenMeeting(blockId: string): void;
    } = $props();

    function titleOf(meeting: StoredMeeting): string {
        return meeting.event.title.trim() === ""
            ? t("meetingUntitled", "（无标题会议）")
            : meeting.event.title;
    }

    function timeOf(meeting: StoredMeeting): string {
        if (meeting.event.allDay) {
            return t("meetingAllDay", "全天");
        }
        return `${meeting.event.start.slice(11)}–${meeting.event.end.slice(11)}`;
    }

    function sourceOf(meeting: StoredMeeting): string {
        const parts = [
            accountNames[meeting.event.accountId] ?? "",
            calendarNames[meeting.event.calendarHref] ?? ""
        ].filter((part) => part !== "");
        return parts.join(" · ");
    }

    const cancelled = $derived(meetingCardStatus(meeting, current) === "cancelled");
</script>

<button
    class="meeting-card"
    class:is-cancelled={cancelled}
    data-testid="meeting-card-{meeting.blockId}"
    type="button"
    onclick={() => onOpenMeeting(meeting.blockId)}
>
    <div class="meeting-card-time">{timeOf(meeting)}</div>
    <div class="meeting-card-title">{titleOf(meeting)}</div>
    <div class="meeting-card-meta">
        <span class="meeting-status-chip">
            {t(meetingStatusKey(meeting, current))}
        </span>
        {#if meeting.event.rrule !== ""}
            <span class="meeting-recurring">{t("meetingRecurring", "循环")}</span>
        {/if}
        {#if meeting.event.attendees.length > 0}
            <span class="meeting-attendees">
                {tf("meetingAttendeesCount", {
                    count: meeting.event.attendees.length
                })}
            </span>
        {/if}
    </div>
    {#if meeting.event.location !== ""}
        <div class="meeting-card-location">{meeting.event.location}</div>
    {/if}
    {#if sourceOf(meeting) !== ""}
        <div class="meeting-card-source">{sourceOf(meeting)}</div>
    {/if}
    {#if meeting.reschedulePending}
        <div class="meeting-flag" data-testid="meeting-rescheduled">
            {t("meetingRescheduled", "已改期")}
        </div>
    {/if}
    {#if failed}
        <div class="meeting-flag" data-testid="meeting-stale">
            {t("meetingSyncLastData", "上次同步的数据")}
        </div>
    {/if}
</button>

<style>
    .meeting-card {
        width: 100%;
        text-align: left;
        font: inherit;
        color: inherit;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        padding: 8px;
        margin-bottom: 8px;
        cursor: pointer;
        background: var(--b3-theme-background, #fff);
    }

    .meeting-card.is-cancelled {
        opacity: 0.6;
        text-decoration: line-through;
    }

    .meeting-card-time {
        font-size: 0.75rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-card-title {
        font-weight: 600;
        margin: 2px 0;
    }

    .meeting-card-meta {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 0.72rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-card-location,
    .meeting-card-source {
        font-size: 0.72rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-flag {
        margin-top: 4px;
        font-size: 0.7rem;
        color: var(--b3-theme-warning, #b45309);
    }
</style>
