<script lang="ts">
    import { untrack } from "svelte";
    import { t, tf } from "@/i18n";
    import type { CalendarConfig } from "@/model/calendar/config";
    import {
        HISTORY_PAGE_SIZE,
        filterHistoryMeetings,
        groupHistoryByDate,
        historyDayLabel,
        historyStatusKey,
        loadHistoryMeetings,
        readHistoryStatuses,
        type HistoryMeeting
    } from "@/model/calendar/history";
    import { localDateTime } from "@/model/calendar/ical";
    import { nowStore } from "@/stores/nowStore";

    let {
        open,
        mobile = false,
        notebook,
        calendar,
        detailOpen = false,
        conclusionUpdates = {},
        now,
        onClose,
        onOpenMeeting
    }: {
        open: boolean;
        /** Full-screen page on the mobile frontend. */
        mobile?: boolean;
        /** Daily-note notebook whose diary index is queried on open. */
        notebook: string;
        /** Current calendar configuration for the visibility filter. */
        calendar: CalendarConfig;
        /** A meeting detail is open on top; keep the panel and ignore its own dismiss keys. */
        detailOpen?: boolean;
        /** Conclusion state saved from the detail, keyed by block id; applied immediately. */
        conclusionUpdates?: Record<string, boolean>;
        now?: Date;
        onClose(): void;
        onOpenMeeting(blockId: string): void;
    } = $props();

    type Phase = "idle" | "loading" | "ready" | "error";

    let phase = $state<Phase>("idle");
    let entries = $state<HistoryMeeting[]>([]);
    let statuses = $state<Record<string, boolean>>({});
    let query = $state("");
    let limit = $state(HISTORY_PAGE_SIZE);
    let statusError = $state(false);
    let searchInput = $state<HTMLInputElement | null>(null);

    // Not reactive: a generation token invalidates in-flight loads after close
    // (results are discarded, never kept); inFlight keeps one read per meeting.
    let generation = 0;
    const inFlight = new Set<string>();

    // Live clock unless pinned (tests): history covers dates before today.
    const today = $derived(localDateTime(now ?? $nowStore).date);
    const filtered = $derived(filterHistoryMeetings(entries, query));
    const visible = $derived(filtered.slice(0, limit));
    const groups = $derived(groupHistoryByDate(visible));
    const remaining = $derived(filtered.length - visible.length);
    const trimmedQuery = $derived(query.trim());
    const subtitle = $derived(
        trimmedQuery !== ""
            ? tf("meetingHistorySubtitleSearch", {
                  query: trimmedQuery,
                  count: filtered.length,
                  total: entries.length
              })
            : tf("meetingHistorySubtitle", { count: entries.length, size: HISTORY_PAGE_SIZE })
    );

    /** Cancelled/removed meetings show their calendar badge without a page read. */
    function determined(entry: HistoryMeeting): boolean {
        return entry.event.status === "cancelled" || entry.event.status === "removed";
    }

    function statusOf(entry: HistoryMeeting): boolean | undefined {
        const override = conclusionUpdates[entry.blockId];
        if (override !== undefined) {
            return override;
        }
        return statuses[entry.blockId];
    }

    function needsStatusRead(entry: HistoryMeeting): boolean {
        return (
            !determined(entry) &&
            conclusionUpdates[entry.blockId] === undefined &&
            statuses[entry.blockId] === undefined &&
            !inFlight.has(entry.blockId)
        );
    }

    /**
     * Reads the conclusion state only for the entries currently visible
     * (search results included, capped at the loaded page). Entries already
     * read or overridden by a save are skipped.
     */
    async function ensureStatuses(): Promise<void> {
        const mine = generation;
        const target = filterHistoryMeetings(entries, query).slice(0, limit);
        const ids = target
            .filter((entry) => needsStatusRead(entry))
            .map((entry) => entry.blockId);
        if (ids.length === 0) {
            statusError = false;
            return;
        }
        for (const id of ids) {
            inFlight.add(id);
        }
        statusError = false;
        try {
            const read = await readHistoryStatuses(ids);
            if (mine !== generation) {
                return;
            }
            statuses = { ...statuses, ...read };
        } catch {
            if (mine === generation) {
                statusError = true;
            }
        } finally {
            // A newer generation cleared the set already; only a read that
            // still belongs to the open panel may release its ids.
            if (mine === generation) {
                for (const id of ids) {
                    inFlight.delete(id);
                }
            }
        }
    }

    async function startLoad(): Promise<void> {
        const mine = ++generation;
        inFlight.clear();
        phase = "loading";
        entries = [];
        statuses = {};
        query = "";
        limit = HISTORY_PAGE_SIZE;
        statusError = false;
        try {
            const index = await loadHistoryMeetings(notebook, calendar, today);
            if (mine !== generation) {
                return;
            }
            entries = index;
            phase = "ready";
            void ensureStatuses();
        } catch {
            if (mine !== generation) {
                return;
            }
            phase = "error";
        }
    }

    /** Drops the index and results so nothing stays resident after close. */
    function discard(): void {
        generation += 1;
        inFlight.clear();
        phase = "idle";
        entries = [];
        statuses = {};
        query = "";
        limit = HISTORY_PAGE_SIZE;
        statusError = false;
    }

    $effect(() => {
        // Keyed off the phase so re-running the effect (any prop update)
        // never restarts a load that is already in flight or finished.
        if (open) {
            if (phase === "idle") {
                untrack(() => {
                    void startLoad();
                });
            }
        } else if (phase !== "idle") {
            untrack(() => {
                discard();
            });
        }
    });

    $effect(() => {
        if (open && !mobile && !detailOpen) {
            untrack(() => searchInput?.focus());
        }
    });

    function handleSearchInput(event: Event): void {
        query = (event.currentTarget as HTMLInputElement).value;
        limit = HISTORY_PAGE_SIZE;
        void ensureStatuses();
    }

    function handleClear(): void {
        query = "";
        limit = HISTORY_PAGE_SIZE;
        statusError = false;
        void ensureStatuses();
        searchInput?.focus();
    }

    function handleLoadMore(): void {
        limit += HISTORY_PAGE_SIZE;
        void ensureStatuses();
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape" && open && !detailOpen) {
            onClose();
        }
    }

    function titleOf(entry: HistoryMeeting): string {
        return entry.event.title.trim() === ""
            ? t("meetingUntitled", "（无标题会议）")
            : entry.event.title;
    }

    function timeOf(entry: HistoryMeeting): string {
        if (entry.event.allDay) {
            return t("meetingAllDay", "全天");
        }
        return `${entry.event.start.slice(11)}–${entry.event.end.slice(11)}`;
    }

    function badgeKind(entry: HistoryMeeting, hasConclusion: boolean): string {
        switch (historyStatusKey(entry, hasConclusion)) {
            case "meetingRemoved":
                return "removed";
            case "meetingCancelled":
                return "cancelled";
            case "meetingRecorded":
                return "recorded";
            default:
                return "pending";
        }
    }

    /** Badge copy reuses the existing meeting status wording. */
    function statusLabel(entry: HistoryMeeting, hasConclusion: boolean): string {
        switch (historyStatusKey(entry, hasConclusion)) {
            case "meetingRemoved":
                return t("meetingRemoved", "已从日历移除");
            case "meetingCancelled":
                return t("meetingCancelled", "已取消");
            case "meetingRecorded":
                return t("meetingRecorded", "已记录结论");
            default:
                return t("meetingPending", "待补结论");
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
        class="meeting-history-backdrop"
        class:is-mobile={mobile}
        data-testid="meeting-history-backdrop"
        onclick={(event) => {
            if (event.target === event.currentTarget && !detailOpen) {
                onClose();
            }
        }}
    >
        <div
            class="meeting-history-panel"
            class:is-mobile={mobile}
            role="dialog"
            aria-modal="true"
            aria-label={t("meetingHistoryTitle", "历史会议")}
            data-testid="meeting-history-panel"
        >
            <header class="meeting-history-header">
                <div class="meeting-history-heading">
                    <h2 class="meeting-history-title">{t("meetingHistoryTitle", "历史会议")}</h2>
                    {#if phase === "ready"}
                        <div class="meeting-history-sub" data-testid="meeting-history-sub">
                            {subtitle}
                        </div>
                    {/if}
                </div>
                <button
                    class="meeting-history-close"
                    type="button"
                    data-testid="meeting-history-close"
                    aria-label={t("close", "关闭")}
                    onclick={onClose}>{t("close", "关闭")}</button
                >
            </header>

            <div class="meeting-history-searchrow">
                <input
                    class="meeting-history-search"
                    type="search"
                    data-testid="meeting-history-search"
                    placeholder={t("meetingHistorySearchPlaceholder", "搜索会议标题…")}
                    aria-label={t("meetingHistorySearchPlaceholder", "搜索会议标题…")}
                    autocomplete="off"
                    bind:this={searchInput}
                    value={query}
                    oninput={handleSearchInput}
                />
                {#if query !== ""}
                    <button
                        class="meeting-history-clear"
                        type="button"
                        data-testid="meeting-history-clear"
                        onclick={handleClear}>{t("meetingHistoryClear", "清空")}</button
                    >
                {/if}
            </div>

            <div class="meeting-history-list" data-testid="meeting-history-list">
                {#if phase === "loading"}
                    <div class="meeting-history-empty" data-testid="meeting-history-loading">
                        {t("loading", "加载中…")}
                    </div>
                {:else if phase === "error"}
                    <div class="meeting-history-empty" data-testid="meeting-history-error">
                        <span>{t("loadFailed", "加载失败")}</span>
                        <button
                            class="meeting-history-link"
                            type="button"
                            data-testid="meeting-history-retry"
                            onclick={() => void startLoad()}>{t("retry", "重试")}</button
                        >
                    </div>
                {:else if visible.length === 0}
                    <div class="meeting-history-empty" data-testid="meeting-history-empty">
                        {trimmedQuery !== ""
                            ? t("meetingHistoryNoMatch", "没有找到匹配的会议")
                            : t("meetingHistoryEmpty", "还没有历史会议")}
                    </div>
                {:else}
                    {#each groups as group (group.date)}
                        <div class="meeting-history-day" data-testid="meeting-history-day">
                            <span class="meeting-history-day-label"
                                >{historyDayLabel(group.date, today)}</span
                            >
                            <span class="meeting-history-day-count"
                                >{tf("meetingHistoryDayCount", { count: group.items.length })}</span
                            >
                        </div>
                        {#each group.items as entry (entry.blockId)}
                            {@const known = statusOf(entry)}
                            {@const muted = determined(entry)}
                            <button
                                class="meeting-history-row"
                                class:is-muted={muted}
                                type="button"
                                data-testid="meeting-history-item-{entry.blockId}"
                                onclick={() => onOpenMeeting(entry.blockId)}
                            >
                                <span class="meeting-history-row-time">{timeOf(entry)}</span>
                                <span class="meeting-history-row-title">{titleOf(entry)}</span>
                                {#if muted || known !== undefined}
                                    <span
                                        class="meeting-history-badge is-{badgeKind(
                                            entry,
                                            known === true
                                        )}"
                                        data-testid="meeting-history-badge-{entry.blockId}"
                                        >{statusLabel(entry, known === true)}</span
                                    >
                                {:else}
                                    <span
                                        class="meeting-history-badge is-loading"
                                        data-testid="meeting-history-badge-{entry.blockId}"
                                        >…</span
                                    >
                                {/if}
                            </button>
                        {/each}
                    {/each}
                    {#if statusError}
                        <div
                            class="meeting-history-status-error"
                            data-testid="meeting-history-status-error"
                        >
                            <span>{t("loadFailed", "加载失败")}</span>
                            <button
                                class="meeting-history-link"
                                type="button"
                                data-testid="meeting-history-status-retry"
                                onclick={() => void ensureStatuses()}>{t("retry", "重试")}</button
                            >
                        </div>
                    {/if}
                {/if}
            </div>

            {#if phase === "ready" && remaining > 0}
                <div class="meeting-history-foot">
                    <button
                        class="meeting-history-load-more"
                        type="button"
                        data-testid="meeting-history-load-more"
                        onclick={handleLoadMore}
                    >
                        {tf("meetingHistoryLoadMore", { count: remaining })}
                    </button>
                </div>
            {/if}
        </div>
    </div>
{/if}

<style>
    .meeting-history-backdrop {
        position: fixed;
        inset: 0;
        /* Below the meeting detail drawer (30) so closing the detail returns
           to the still-open history list underneath. */
        z-index: 25;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgb(0 0 0 / 35%);
    }

    .meeting-history-backdrop.is-mobile {
        padding: 0;
        background: var(--b3-theme-background, #fff);
    }

    .meeting-history-panel {
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        width: min(560px, 100%);
        max-height: min(680px, calc(100vh - 100px));
        overflow: hidden;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 10px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #1f2328);
        box-shadow: 0 18px 48px rgb(0 0 0 / 24%);
    }

    .meeting-history-panel.is-mobile {
        box-sizing: border-box;
        width: 100%;
        max-width: none;
        height: 100%;
        max-height: none;
        border: 0;
        border-radius: 0;
        box-shadow: none;
        padding-top: env(safe-area-inset-top);
        padding-bottom: env(safe-area-inset-bottom);
    }

    .meeting-history-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 16px 8px;
    }

    .meeting-history-heading {
        min-width: 0;
    }

    .meeting-history-title {
        margin: 0;
        font-size: 1rem;
        font-weight: 600;
    }

    .meeting-history-sub {
        margin-top: 2px;
        font-size: 0.72rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-history-close,
    .meeting-history-link,
    .meeting-history-clear {
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
    }

    .meeting-history-close {
        flex: none;
        padding: 2px 8px;
        border-radius: 4px;
        font-size: 12px;
    }

    .meeting-history-close:hover {
        background: var(--b3-theme-surface-lighter, rgba(0, 0, 0, 0.04));
    }

    .meeting-history-link,
    .meeting-history-clear {
        color: var(--b3-theme-primary, #3b82f6);
        font-size: 0.78rem;
        padding: 0 4px;
    }

    .meeting-history-searchrow {
        display: flex;
        gap: 8px;
        align-items: center;
        padding: 4px 16px 10px;
        border-bottom: 1px solid var(--b3-border-color, #e5e7eb);
    }

    .meeting-history-search {
        flex: 1 1 auto;
        min-width: 0;
        height: 32px;
        box-sizing: border-box;
        padding: 0 10px;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font: inherit;
        font-size: 0.82rem;
    }

    .meeting-history-search:focus {
        outline: none;
        border-color: var(--b3-theme-primary, #3b82f6);
    }

    .meeting-history-list {
        flex: 1 1 auto;
        min-height: 120px;
        overflow-y: auto;
        padding: 4px 8px 8px;
    }

    .meeting-history-day {
        display: flex;
        align-items: baseline;
        gap: 8px;
        padding: 10px 8px 4px;
        font-size: 0.75rem;
        font-weight: 600;
        color: var(--b3-theme-on-background, #1f2328);
    }

    .meeting-history-day-count {
        margin-left: auto;
        font-weight: 400;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-history-row {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        padding: 8px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 0.85rem;
        text-align: left;
        cursor: pointer;
    }

    .meeting-history-row:hover {
        background: var(--b3-theme-surface-lighter, rgba(0, 0, 0, 0.04));
    }

    .meeting-history-row-time {
        flex: none;
        font-size: 0.78rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-variant-numeric: tabular-nums;
    }

    .meeting-history-row-title {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .meeting-history-row.is-muted .meeting-history-row-title {
        color: var(--b3-theme-on-surface-light, #6b7280);
        text-decoration: line-through;
    }

    .meeting-history-badge {
        flex: none;
        display: inline-block;
        padding: 0 6px;
        border: 1px solid transparent;
        border-radius: 8px;
        font-size: 0.68rem;
        line-height: 16px;
    }

    .meeting-history-badge.is-pending {
        color: var(--b3-theme-warning, #b45309);
        background: color-mix(in srgb, var(--b3-theme-warning, #b45309) 12%, transparent);
        border-color: color-mix(in srgb, var(--b3-theme-warning, #b45309) 30%, transparent);
    }

    .meeting-history-badge.is-recorded {
        color: var(--b3-font-color6, #2f7d4f);
        background: color-mix(in srgb, var(--b3-font-color6, #2f7d4f) 12%, transparent);
        border-color: color-mix(in srgb, var(--b3-font-color6, #2f7d4f) 30%, transparent);
    }

    .meeting-history-badge.is-cancelled,
    .meeting-history-badge.is-removed,
    .meeting-history-badge.is-loading {
        color: var(--b3-theme-on-surface-light, #6b7280);
        background: var(--b3-theme-surface, #f2f3f5);
        border-color: var(--b3-border-color, #e5e7eb);
    }

    .meeting-history-empty,
    .meeting-history-status-error {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 34px 16px;
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.8rem;
        text-align: center;
    }

    .meeting-history-status-error {
        padding: 12px 16px;
    }

    .meeting-history-foot {
        display: flex;
        justify-content: center;
        padding: 8px 16px 14px;
    }

    .meeting-history-load-more {
        width: 100%;
        height: 34px;
        border: 1px dashed var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        background: var(--b3-theme-surface-lighter, rgba(0, 0, 0, 0.03));
        color: inherit;
        font: inherit;
        font-size: 0.8rem;
        cursor: pointer;
    }

    .meeting-history-load-more:hover {
        border-color: var(--b3-theme-primary, #3b82f6);
    }
</style>
