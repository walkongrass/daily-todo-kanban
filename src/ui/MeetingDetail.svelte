<script lang="ts">
    import { onDestroy } from "svelte";
    import { confirm, showMessage } from "siyuan";
    import { t, tf } from "@/i18n";
    import type { StoredMeeting } from "@/model/calendar/meetings";
    import { meetingCardStatus, meetingStatusKey } from "@/stores/calendarStore";
    import { nowStore } from "@/stores/nowStore";
    import MarkdownEditor from "@/ui/MarkdownEditor.svelte";

    let {
        open,
        meeting,
        now = new Date(),
        conclusion = "",
        sourceLabel = "",
        onClose,
        onSaveConclusion,
        onAddAction,
        onConvertAction,
        onToggleActionTask,
        onOpenSource,
        onDirtyChange = () => undefined,
        mobile = false
    }: {
        open: boolean;
        meeting: StoredMeeting | null;
        now?: Date;
        conclusion?: string;
        sourceLabel?: string;
        onClose(): void;
        /** Saves the conclusion and resolves to the normalized read-back, when provided. */
        onSaveConclusion(
            blockId: string,
            markdown: string
        ): Promise<string | void> | string | void;
        onAddAction(blockId: string, text: string): void | Promise<void>;
        onConvertAction(blockId: string, itemId: string): void | Promise<void>;
        onToggleActionTask?(itemId: string, done: boolean): void | Promise<void>;
        onOpenSource(blockId: string): void;
        /** Reports whether the conclusion draft differs from the saved baseline. */
        onDirtyChange?(dirty: boolean): void;
        /** Full-screen page on the mobile frontend. */
        mobile?: boolean;
    } = $props();

    let draft = $state("");
    let baseline = $state("");
    let actionText = $state("");
    let attendeesOpen = $state(false);
    let loadedFor = $state("");
    let saving = $state(false);
    let savedFlash = $state(false);
    let savedTimer: ReturnType<typeof setTimeout> | null = null;

    function clearSavedTimer(): void {
        if (savedTimer !== null) {
            clearTimeout(savedTimer);
            savedTimer = null;
        }
    }

    onDestroy(clearSavedTimer);

    $effect(() => {
        if (open && meeting !== null) {
            if (loadedFor !== meeting.blockId) {
                loadedFor = meeting.blockId;
                draft = conclusion;
                baseline = conclusion;
                actionText = "";
                attendeesOpen = false;
                saving = false;
                savedFlash = false;
                clearSavedTimer();
            }
        } else if (!open) {
            loadedFor = "";
            savedFlash = false;
            clearSavedTimer();
        }
    });

    // Live clock unless a caller pins one (tests).
    const current = $derived(now ?? $nowStore);
    const status = $derived(meeting === null ? "pending" : meetingCardStatus(meeting, current));
    const dirty = $derived(open && meeting !== null && draft !== baseline);
    const title = $derived(
        meeting === null || meeting.event.title.trim() === ""
            ? t("meetingUntitled", "（无标题会议）")
            : meeting.event.title
    );
    const timeText = $derived.by(() => {
        if (meeting === null) {
            return "";
        }
        if (meeting.event.allDay) {
            return t("meetingAllDay", "全天");
        }
        return `${meeting.event.start.slice(11)}–${meeting.event.end.slice(11)}`;
    });

    $effect(() => {
        onDirtyChange(dirty);
    });

    function submitConclusion(): void {
        if (meeting === null || saving) {
            return;
        }
        void saveConclusionNow(meeting.blockId);
    }

    async function saveConclusionNow(blockId: string): Promise<void> {
        saving = true;
        savedFlash = false;
        clearSavedTimer();
        try {
            const readback = await onSaveConclusion(blockId, draft);
            if (!open || meeting === null || meeting.blockId !== blockId) {
                return;
            }
            if (typeof readback === "string") {
                // The read-back is the kernel-normalized markdown; it becomes
                // both the shown draft and the new unsaved baseline.
                draft = readback;
                baseline = readback;
            } else {
                baseline = draft;
            }
            savedFlash = true;
            savedTimer = setTimeout(() => {
                savedFlash = false;
                savedTimer = null;
            }, 2000);
        } catch {
            showMessage(t("meetingSaveFailed", "保存失败，请重试。"), 5000, "error");
        } finally {
            saving = false;
        }
    }

    function requestClose(): void {
        if (!dirty) {
            onClose();
            return;
        }
        confirm(
            t("meetingDiscardTitle", "放弃未保存的修改？"),
            t("meetingDiscardMessage", "结论有未保存的修改，关闭后将丢失。"),
            () => {
                draft = baseline;
                onClose();
            }
        );
    }

    function submitAction(): void {
        if (meeting === null || actionText.trim() === "") {
            return;
        }
        void onAddAction(meeting.blockId, actionText.trim());
        actionText = "";
    }
</script>

{#if open && meeting !== null}
    <aside class="meeting-detail" class:is-mobile={mobile} data-testid="meeting-detail" aria-label={title}>
        <header class="meeting-detail-header">
            <div>
                <h2 class="meeting-detail-title">{title}</h2>
                <div class="meeting-detail-sub">
                    {timeText} · {t(meetingStatusKey(meeting, current))}
                </div>
            </div>
            <button
                class="meeting-detail-close"
                type="button"
                data-testid="meeting-close"
                aria-label={t("close", "关闭")}
                onclick={requestClose}
            >{t("close", "关闭")}</button>
        </header>

        {#if meeting.event.status === "removed"}
            <p class="meeting-note" data-testid="meeting-removed-note">
                {t("meetingRemoved", "已从日历移除")}
            </p>
        {/if}
        {#if meeting.reschedulePending}
            <p class="meeting-note" data-testid="meeting-rescheduled-note">
                {t("meetingRescheduled", "已改期")}
            </p>
        {/if}

        <dl class="meeting-meta">
            <dt>{t("meetingTime", "时间")}</dt>
            <dd>{meeting.event.start} – {meeting.event.end}</dd>
            {#if meeting.event.location !== ""}
                <dt>{t("meetingLocation", "地点")}</dt>
                <dd>{meeting.event.location}</dd>
            {/if}
            {#if meeting.event.attendees.length > 0}
                <dt>{t("meetingAttendees", "参与人")}</dt>
                <dd>
                    <button
                        class="meeting-attendees-toggle"
                        type="button"
                        data-testid="meeting-attendees-toggle"
                        onclick={() => (attendeesOpen = !attendeesOpen)}
                    >
                        {tf("meetingAttendeesCount", { count: meeting.event.attendees.length })}
                    </button>
                    {#if attendeesOpen}
                        <ul class="meeting-attendees-list">
                            {#each meeting.event.attendees as attendee}
                                <li>{attendee}</li>
                            {/each}
                        </ul>
                    {/if}
                </dd>
            {/if}
            {#if sourceLabel !== ""}
                <dt>{t("meetingSource", "来源")}</dt>
                <dd>{sourceLabel}</dd>
            {/if}
        </dl>

        {#if status === "pending"}
            <p class="meeting-hint" data-testid="meeting-unrecorded">
                {t("meetingUnrecordedHint", "这场会议还没记录结论")}
            </p>
        {/if}

        <section class="meeting-section">
            <!-- Keyed by meeting: switching meetings resets mode, pending
                 uploads and the lightbox, matching the draft reload. -->
            {#key meeting.blockId}
                <MarkdownEditor
                    bind:value={draft}
                    heading={t("meetingConclusionHeading", "结论")}
                    testId="meeting-conclusion"
                    placeholder={t("meetingConclusionPlaceholder", "记录会议结论、决定…")}
                    imageSourceLabel={t("imageSourceConclusion", "结论")}
                    {mobile}
                />
            {/key}
            <div class="meeting-conclusion-foot">
                <button
                    class="kanban-button kanban-button-primary"
                    type="button"
                    data-testid="meeting-save-conclusion"
                    disabled={saving}
                    onclick={submitConclusion}
                >{saving
                    ? t("meetingSavingConclusion", "保存中…")
                    : t("meetingSaveConclusion", "保存结论")}</button>
                {#if dirty}
                    <span class="meeting-conclusion-dirty" data-testid="meeting-conclusion-dirty"
                        >{t("meetingConclusionDirty", "未保存")}</span
                    >
                {/if}
                {#if savedFlash}
                    <span
                        class="meeting-conclusion-saved"
                        role="status"
                        data-testid="meeting-conclusion-saved"
                        >{t("meetingConclusionSaved", "已保存")}</span
                    >
                {/if}
            </div>
        </section>

        <section class="meeting-section">
            <h3>{t("meetingActionsHeading", "行动项")}</h3>
            <ul class="meeting-actions">
                {#each meeting.actionItems as item (item.id)}
                    <li class="meeting-action" data-testid="meeting-action-{item.id}">
                        {#if item.taskId !== null}
                            <input
                                type="checkbox"
                                checked={item.done}
                                onchange={(event) =>
                                    onToggleActionTask?.(
                                        item.taskId as string,
                                        event.currentTarget.checked
                                    )}
                            />
                            <span>{item.text}</span>
                            <span class="meeting-action-converted">
                                {t("meetingConverted", "已转任务")}
                            </span>
                        {:else}
                            <span>{item.text}</span>
                            <button
                                class="meeting-action-convert"
                                type="button"
                                data-testid="meeting-convert-{item.id}"
                                onclick={() => onConvertAction(meeting.blockId, item.id)}
                            >{t("meetingConvertAction", "转为任务")}</button>
                        {/if}
                    </li>
                {/each}
            </ul>
            <div class="meeting-action-add">
                <input
                    class="b3-text-field"
                    type="text"
                    data-testid="meeting-action-input"
                    placeholder={t("meetingActionPlaceholder", "输入行动项…")}
                    bind:value={actionText}
                />
                <button
                    class="kanban-button"
                    type="button"
                    data-testid="meeting-add-action"
                    onclick={submitAction}
                >{t("meetingAddAction", "添加行动项")}</button>
            </div>
        </section>

        <footer class="meeting-detail-footer">
            <button
                class="kanban-button"
                type="button"
                data-testid="meeting-open-source"
                onclick={() => onOpenSource(meeting.blockId)}
            >{t("meetingOpenSource", "打开日记")}</button>
        </footer>
    </aside>
{/if}

<style>
    .meeting-detail.is-mobile {
        position: fixed;
        box-sizing: border-box;
        width: 100vw;
        max-width: 100vw;
        padding: calc(12px + env(safe-area-inset-top)) 16px
            calc(16px + env(safe-area-inset-bottom));
        border-left: 0;
        box-shadow: none;
    }

    .meeting-detail {
        /* Absolute against the plugin tab content, below SiYuan's tab bar
           (the tab element opts in via position: relative in registerTab). */
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(420px, 92vw);
        overflow: auto;
        background: var(--b3-theme-background, #fff);
        border-left: 1px solid var(--b3-border-color, #e5e7eb);
        box-shadow: -8px 0 24px rgb(0 0 0 / 12%);
        padding: 16px;
        z-index: 30;
    }

    .meeting-detail-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
    }

    .meeting-detail-title {
        margin: 0;
        font-size: 1.05rem;
    }

    .meeting-detail-sub {
        color: var(--b3-theme-on-surface-light, #6b7280);
        font-size: 0.8rem;
        margin-top: 2px;
    }

    .meeting-detail-close {
        padding: 2px 8px;
        border: none;
        border-radius: 4px;
        background: none;
        color: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .meeting-note,
    .meeting-hint {
        font-size: 0.8rem;
        color: var(--b3-theme-warning, #b45309);
        margin: 8px 0 0;
    }

    .meeting-meta {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: 4px 12px;
        font-size: 0.82rem;
        margin: 12px 0;
    }

    .meeting-meta dt {
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-meta dd {
        margin: 0;
    }

    .meeting-attendees-toggle,
    .meeting-action-convert {
        border: none;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        cursor: pointer;
        padding: 0;
        font-size: inherit;
    }

    .meeting-attendees-list {
        margin: 4px 0 0;
        padding-left: 18px;
    }

    .meeting-section {
        margin-top: 16px;
    }

    .meeting-section h3 {
        font-size: 0.9rem;
        margin: 0 0 6px;
    }

    .meeting-conclusion-foot {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 10px;
    }

    .meeting-conclusion-dirty {
        font-size: 12px;
        color: var(--b3-theme-warning, #b45309);
    }

    .meeting-conclusion-saved {
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .meeting-actions {
        margin: 0 0 8px;
        padding-left: 18px;
    }

    .meeting-action {
        margin: 4px 0;
    }

    .meeting-action-converted {
        font-size: 0.72rem;
        color: var(--b3-theme-on-surface-light, #6b7280);
        margin-left: 6px;
    }

    .meeting-action-add {
        display: flex;
        gap: 8px;
    }

    .meeting-detail-footer {
        margin-top: 16px;
    }
</style>
