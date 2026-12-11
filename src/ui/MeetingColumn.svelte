<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingCardStatus, meetingStatusKey } from "@/stores/calendarStore";
    import { nowStore } from "@/stores/nowStore";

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

    function isCancelled(meeting: StoredMeeting): boolean {
        return meetingCardStatus(meeting, current) === "cancelled";
    }

    function syncLabel(): string {
        if (failedAccountIds.length > 0) {
            return tf("meetingSyncFailed", { count: failedAccountIds.length });
        }
        return t("meetingSyncNormal", "日历同步正常");
    }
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

        <div class="meeting-sync-bar" data-testid="meeting-sync-bar">
            <span class="meeting-sync-text">
                {#if syncing}
                    {t("meetingSyncing", "同步中…")}
                {:else}
                    {syncLabel()}
                    {#if accountCount > 0}
                        · {tf("meetingAccountCount", { count: accountCount })}
                    {/if}
                    {#if lastSyncAt !== ""}
                        · {tf("meetingLastSync", { time: lastSyncAt.slice(11) })}
                    {/if}
                {/if}
            </span>
            {#if failedAccountIds.length > 0}
                <button
                    class="meeting-sync-fix"
                    type="button"
                    data-testid="meeting-fix-accounts"
                    onclick={onFixAccounts}
                >{t("meetingFixAccounts", "去修复")}</button>
            {/if}
            <button
                class="meeting-sync-now"
                type="button"
                data-testid="meeting-sync-now"
                disabled={syncing}
                onclick={onSyncNow}
            >{t("meetingSyncNow", "立即同步")}</button>
        </div>

        <div class="kanban-column-body meeting-column-body">
            {#each visibleMeetings as meeting (meeting.blockId)}
                <button
                    class="meeting-card"
                    class:is-cancelled={isCancelled(meeting)}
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
                    {#if failedAccountIds.includes(meeting.event.accountId)}
                        <div class="meeting-flag" data-testid="meeting-stale">
                            {t("meetingSyncLastData", "上次同步的数据")}
                        </div>
                    {/if}
                </button>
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

    .meeting-sync-bar {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 0.72rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
        padding: 4px 0;
    }

    .meeting-sync-now,
    .meeting-sync-fix {
        border: none;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        cursor: pointer;
        padding: 0;
        font-size: 0.72rem;
    }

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
