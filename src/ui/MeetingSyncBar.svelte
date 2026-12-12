<script lang="ts">
    import { t, tf } from "@/i18n";

    let {
        syncing,
        failedAccountIds,
        accountCount,
        lastSyncAt,
        onSyncNow,
        onFixAccounts
    }: {
        syncing: boolean;
        failedAccountIds: string[];
        accountCount: number;
        lastSyncAt: string;
        onSyncNow(): void;
        onFixAccounts(): void;
    } = $props();

    function syncLabel(): string {
        if (failedAccountIds.length > 0) {
            return tf("meetingSyncFailed", { count: failedAccountIds.length });
        }
        return t("meetingSyncNormal", "日历同步正常");
    }
</script>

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

<style>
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
</style>
