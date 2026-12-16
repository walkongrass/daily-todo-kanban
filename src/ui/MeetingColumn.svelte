<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { PendingMeeting } from "@/model/calendar/apply";
    import { localDateTime } from "@/model/calendar/ical";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingDayLabel, splitMeetingDays } from "@/model/calendar/meetingDays";
    import { meetingCardStatus } from "@/stores/calendarStore";
    import { nowStore } from "@/stores/nowStore";
    import HistoryIcon from "@/ui/HistoryIcon.svelte";
    import MeetingCard from "@/ui/MeetingCard.svelte";
    import MeetingPendingRow from "@/ui/MeetingPendingRow.svelte";
    import MeetingSyncBar from "@/ui/MeetingSyncBar.svelte";

    let {
        visible,
        meetings,
        pending,
        syncing,
        failedAccountIds,
        accountCount,
        lastSyncAt,
        accountNames,
        calendarNames,
        search,
        onOpenMeeting,
        onOpenHistory = () => undefined,
        onSyncNow,
        onFixAccounts,
        forwardDays = 0,
        now
    }: {
        visible: boolean;
        meetings: StoredMeeting[];
        pending: PendingMeeting[];
        syncing: boolean;
        failedAccountIds: string[];
        accountCount: number;
        lastSyncAt: string;
        accountNames: Record<string, string>;
        calendarNames: Record<string, string>;
        search: string;
        onOpenMeeting(blockId: string): void;
        onOpenHistory?(): void;
        onSyncNow(): void;
        onFixAccounts(): void;
        forwardDays?: number;
        now?: Date;
    } = $props();

    // Live clock unless a caller pins one (tests); a board left open across a
    // meeting's start/end must update its statuses.
    const current = $derived(now ?? $nowStore);
    const todayDate = $derived(localDateTime(current).date);
    const sorted = $derived(
        [...meetings].sort((left, right) => left.event.start.localeCompare(right.event.start))
    );
    const split = $derived(splitMeetingDays(sorted, todayDate));

    function matchesSearch(meeting: StoredMeeting, needle: string): boolean {
        return (
            meeting.event.title.toLowerCase().includes(needle) ||
            meeting.event.location.toLowerCase().includes(needle)
        );
    }

    const needle = $derived(search.trim().toLowerCase());
    const visibleToday = $derived(
        needle === ""
            ? split.today
            : split.today.filter((meeting) => matchesSearch(meeting, needle))
    );
    const visibleFuture = $derived(
        forwardDays > 0
            ? split.future
                  .map((group) => ({
                      date: group.date,
                      meetings:
                          needle === ""
                              ? group.meetings
                              : group.meetings.filter((meeting) =>
                                    matchesSearch(meeting, needle)
                                )
                  }))
                  .filter((group) => group.meetings.length > 0)
            : []
    );
    const futureCount = $derived(
        forwardDays > 0
            ? split.future.reduce((count, group) => count + group.meetings.length, 0)
            : 0
    );

    const todayPending = $derived(
        split.today.filter((meeting) => meetingCardStatus(meeting, current) === "pending")
    );
</script>

{#if visible}
    <aside class="kanban-column meeting-column" data-testid="meeting-column">
        <header class="kanban-column-header meeting-column-header">
            <span class="kanban-column-title">
                {t("meetingColumnTitle", "会议")}
                {split.today.length + futureCount}
            </span>
            <button
                class="meeting-history-entry"
                type="button"
                data-testid="meeting-history-entry"
                aria-label={t("meetingHistoryEntry", "历史会议")}
                onclick={onOpenHistory}
            >
                <HistoryIcon />
                <span>{t("meetingHistoryEntry", "历史会议")}</span>
            </button>
            <span class="meeting-column-subtitle">
                {forwardDays > 0
                    ? tf("meetingColumnSubtitleFuture", { count: forwardDays })
                    : t("meetingColumnSubtitle", "今日 · 按时间 · 不计入任务统计")}
            </span>
            {#if todayPending.length > 0}
                <div class="meeting-column-actions">
                    <button
                        class="meeting-pending-entry"
                        type="button"
                        data-testid="meeting-pending-entry"
                        onclick={() => onOpenMeeting(todayPending[0].blockId)}
                    >
                        {tf("meetingPendingEntry", { count: todayPending.length })}
                    </button>
                </div>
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
            {#if pending.length > 0}
                <section class="meeting-pending-history" data-testid="meeting-pending-history">
                    <div class="meeting-pending-history-heading">
                        {tf("meetingPendingHistory", { count: pending.length })}
                    </div>
                    {#each pending as entry (entry.blockId)}
                        <MeetingPendingRow {entry} onOpen={onOpenMeeting} />
                    {/each}
                </section>
            {/if}
            {#each visibleToday as meeting (meeting.blockId)}
                <MeetingCard
                    {meeting}
                    {current}
                    {accountNames}
                    {calendarNames}
                    failed={failedAccountIds.includes(meeting.event.accountId)}
                    {onOpenMeeting}
                />
            {/each}
            {#each visibleFuture as group (group.date)}
                <section class="meeting-future-group" data-testid="meeting-future-{group.date}">
                    <div class="meeting-future-heading">
                        <span>{meetingDayLabel(group.date, todayDate)}</span>
                        <span class="meeting-future-count">{group.meetings.length}</span>
                    </div>
                    {#each group.meetings as meeting (meeting.blockId)}
                        <MeetingCard
                            {meeting}
                            {current}
                            {accountNames}
                            {calendarNames}
                            failed={failedAccountIds.includes(meeting.event.accountId)}
                            {onOpenMeeting}
                        />
                    {/each}
                </section>
            {/each}
            {#if visibleToday.length === 0 && visibleFuture.length === 0 && pending.length === 0}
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

    .meeting-column-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
    }

    .meeting-pending-entry {
        border: none;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        cursor: pointer;
        padding: 0;
        font-size: 0.78rem;
    }

    .meeting-history-entry {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: auto;
        padding: 2px 8px 2px 6px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: transparent;
        color: var(--b3-theme-on-surface, #5f6368);
        font: inherit;
        font-size: 12px;
        line-height: 18px;
        font-weight: 400;
        cursor: pointer;
        white-space: nowrap;
        transition:
            background 0.12s ease,
            color 0.12s ease,
            border-color 0.12s ease;
    }

    .meeting-history-entry:hover {
        background: var(--b3-list-hover, rgb(0 0 0 / 5%));
        color: var(--b3-theme-on-background, #1f2328);
    }

    .meeting-history-entry:active {
        background: var(--b3-list-hover, rgb(0 0 0 / 9%));
    }

    .meeting-history-entry:focus-visible {
        outline: 2px solid var(--b3-theme-primary);
        outline-offset: 1px;
    }

    .meeting-pending-history {
        margin-bottom: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--b3-border-color, #e5e7eb);
    }

    .meeting-pending-history-heading {
        padding: 2px 8px 4px;
        font-size: 0.75rem;
        font-weight: 600;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-future-group {
        margin-top: 10px;
    }

    .meeting-future-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 2px 2px 4px;
        font-size: 0.75rem;
        font-weight: 600;
        color: var(--b3-theme-on-background, #1f2328);
    }

    .meeting-future-count {
        font-weight: 400;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }
</style>
