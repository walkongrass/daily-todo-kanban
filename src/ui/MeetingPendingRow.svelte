<script lang="ts">
    import { t } from "@/i18n";
    import type { PendingMeeting } from "@/model/calendar/apply";
    import { formatMmDd } from "@/model/dates";

    let {
        entry,
        onOpen
    }: {
        entry: PendingMeeting;
        onOpen(blockId: string): void;
    } = $props();
</script>

<button
    class="meeting-pending-history-item"
    type="button"
    data-testid="meeting-pending-history-item"
    onclick={() => onOpen(entry.blockId)}
>
    <span class="meeting-pending-history-date">{formatMmDd(entry.date)}</span>
    <span class="meeting-pending-history-title"
        >{entry.title.trim() !== "" ? entry.title : t("meetingUntitled", "（无标题会议）")}</span
    >
</button>

<style>
    .meeting-pending-history-item {
        display: flex;
        gap: 6px;
        align-items: baseline;
        width: 100%;
        min-height: 34px;
        padding: 4px 8px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 0.82rem;
        text-align: left;
        cursor: pointer;
    }

    .meeting-pending-history-item:hover {
        background: var(--b3-theme-surface-lighter, rgba(0, 0, 0, 0.04));
    }

    .meeting-pending-history-date {
        flex: none;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-variant-numeric: tabular-nums;
    }

    .meeting-pending-history-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
</style>
