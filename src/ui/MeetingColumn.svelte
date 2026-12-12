<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingCardStatus } from "@/stores/calendarStore";
    import { nowStore } from "@/stores/nowStore";
    import MeetingCard from "@/ui/MeetingCard.svelte";
    import MeetingSyncBar from "@/ui/MeetingSyncBar.svelte";

    let {
        visible,
        meetings,
        pendingCount,
        syncing,
        failedAccountIds,
        accountCount,
        lastSyncAt,
        accountNames,
        calendarNames,
        search,
        onOpenMeeting,
        onSyncNow,
        onFixAccounts,
        now = new Date()
    }: {
        visible: boolean;
        meetings: StoredMeeting[];
        pendingCount: number;
        syncing: boolean;
        failedAccountIds: string[];
        accountCount: number;
        lastSyncAt: string;
        accountNames: Record<string, string>;
        calendarNames: Record<string, string>;
        search: string;
        onOpenMeeting(blockId: string): void;
        onSyncNow(): void;
        onFixAccounts(): void;
        now?: Date;
    } = $props();

    // Live clock unless a caller pins one (tests); a board left open across a
    // meeting's start/end must update its statuses.
    const current = $derived(now ?? $nowStore);
    const sorted = $derived(
        [...meetings].sort((left, right) => left.event.start.localeCompare(right.event.start))
    );

    const needle = $derived(search.trim().toLowerCase());
    const visibleMeetings = $derived(
        needle === ""
            ? sorted
            : sorted.filter(
                  (meeting) =>
                      meeting.event.title.toLowerCase().includes(needle) ||
                      meeting.event.location.toLowerCase().includes(needle)
              )
    );

    const todayPending = $derived(
        sorted.filter((meeting) => meetingCardStatus(meeting, current) === "pending")
    );
</script>

{#if visible}
    <aside class="kanban-column meeting-column" data-testid="meeting-column">
        <header class="kanban-column-header meeting-column-header">
            <span class="kanban-column-title">
                {t("meetingColumnTitle", "会议")}
                {meetings.length}
            </span>
            <span class="meeting-column-subtitle">
                {t("meetingColumnSubtitle", "今日 · 按时间 · 不计入任务统计")}
            </span>
            {#if todayPending.length > 0}
                <button
                    class="meeting-pending-entry"
                    type="button"
                    data-testid="meeting-pending-entry"
                    onclick={() => onOpenMeeting(todayPending[0].blockId)}
                >
                    {tf("meetingPendingEntry", { count: todayPending.length })}
                </button>
            {/if}
        </header>

        <MeetingSyncBar
            {syncing}
            {failedAccountIds}
            {accountCount}
            {lastSyncAt}
            {onSyncNow}
            {onFixAccounts}
        />

        <div class="kanban-column-body meeting-column-body">
            {#each visibleMeetings as meeting (meeting.blockId)}
                <MeetingCard
                    {meeting}
                    {current}
                    {accountNames}
                    {calendarNames}
                    failed={failedAccountIds.includes(meeting.event.accountId)}
                    {onOpenMeeting}
                />
            {/each}
            {#if visibleMeetings.length === 0}
                <div class="kanban-column-empty" data-testid="meeting-empty">
                    {t("meetingEmpty", "今天没有会议")}
                </div>
            {/if}
        </div>
    </aside>
{/if}

<style>
    .meeting-column {
        min-width: 220px;
    }

    .meeting-column-header {
        flex-wrap: wrap;
        gap: 4px;
    }

    .meeting-column-subtitle {
        width: 100%;
        font-size: 0.75rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-pending-entry {
        border: none;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        cursor: pointer;
        padding: 0;
        font-size: 0.78rem;
    }
</style>
