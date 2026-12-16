<script lang="ts">
    import { t } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingCardStatus } from "@/stores/calendarStore";

    let {
        meeting,
        current,
        onOpen,
        compact = false
    }: {
        meeting: StoredMeeting;
        current: Date;
        onOpen(blockId: string): void;
        compact?: boolean;
    } = $props();

    const cancelled = $derived(meetingCardStatus(meeting, current) === "cancelled");
    const pending = $derived(meetingCardStatus(meeting, current) === "pending");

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
</script>

<button
    class="timeline-meeting-item"
    class:is-compact={compact}
    class:is-cancelled={cancelled}
    type="button"
    data-testid="timeline-meeting-{meeting.blockId}"
    onclick={() => onOpen(meeting.blockId)}
>
    <span class="tm-icon" aria-hidden="true">📅</span>
    <span class="tm-time">{timeOf(meeting)}</span>
    <span class="tm-body">
        <span class="tm-title">{titleOf(meeting)}</span>
        {#if meeting.event.location !== ""}
            <span class="tm-location">{meeting.event.location}</span>
        {/if}
    </span>
    {#if pending}
        <span class="tm-pending">{t("meetingPending", "待补结论")}</span>
    {/if}
</button>

<style>
    .timeline-meeting-item {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        box-sizing: border-box;
        width: 100%;
        padding: 6px 8px;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-left: 3px solid var(--daily-todo-accent, #409eba);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
    }

    .timeline-meeting-item:hover {
        border-color: var(--daily-todo-accent, #409eba);
    }

    .timeline-meeting-item.is-compact {
        padding: 4px 6px;
        font-size: 0.95em;
    }

    .timeline-meeting-item.is-cancelled {
        opacity: 0.6;
        text-decoration: line-through;
    }

    .tm-icon {
        flex: 0 0 auto;
        font-size: 0.9em;
    }

    .tm-time {
        flex: 0 0 auto;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.75rem;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .tm-body {
        display: flex;
        flex: 1;
        flex-direction: column;
        min-width: 0;
    }

    .tm-title {
        overflow: hidden;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tm-location {
        overflow: hidden;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.72rem;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tm-pending {
        flex: 0 0 auto;
        align-self: center;
        padding: 0 4px;
        border-radius: 3px;
        background: color-mix(in srgb, #e8a33d 16%, transparent);
        color: #b45309;
        font-size: 0.7rem;
        white-space: nowrap;
    }
</style>
