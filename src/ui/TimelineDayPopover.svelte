<script lang="ts">
    import { onMount } from "svelte";
    import { formatMonthDayLabel, formatPriorityLabel, t, tf } from "@/i18n";
    import type { DateStr } from "@/model/dates";
    import { settingsStore } from "@/model/settings";
    import type { TaskStatus } from "@/model/tasks";
    import type { TimelineDayGroup } from "@/model/timeline";
    import { nowStore } from "@/stores/nowStore";
    import TimelineMeetingItem from "@/ui/TimelineMeetingItem.svelte";

    let {
        group,
        today,
        anchor,
        onClose,
        onOpenTask,
        onOpenMeeting = () => undefined
    }: {
        group: TimelineDayGroup;
        today: DateStr;
        /** `left` is the horizontal anchor point (the trigger's center). */
        anchor: { left: number; top: number; bottom: number };
        onClose(): void;
        onOpenTask(taskId: string): void;
        onOpenMeeting?(blockId: string): void;
    } = $props();

    const PANEL_WIDTH = 304;
    const MARGIN = 12;
    const GAP = 14;

    let panelEl = $state<HTMLElement>();
    let closeButton = $state<HTMLButtonElement>();
    let left = $state(0);
    let top = $state(0);
    let placement = $state<"above" | "below">("below");
    let arrowX = $state(PANEL_WIDTH / 2);

    function position(): void {
        if (!panelEl) {
            return;
        }
        const rect = panelEl.getBoundingClientRect();
        const width = rect.width || PANEL_WIDTH;
        const height = rect.height || 260;
        const aboveTop = anchor.top - height - GAP;
        placement = aboveTop >= MARGIN ? "above" : "below";
        top =
            placement === "above"
                ? aboveTop
                : Math.min(anchor.bottom + GAP, window.innerHeight - height - MARGIN);
        left = Math.max(
            MARGIN,
            Math.min(anchor.left - width / 2, window.innerWidth - width - MARGIN)
        );
        arrowX = Math.max(20, Math.min(anchor.left - left, width - 20));
    }

    onMount(() => {
        position();
        closeButton?.focus({ preventScroll: true });
        const handleKeydown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                onClose();
            }
        };
        const handleResize = (): void => position();
        document.addEventListener("keydown", handleKeydown);
        window.addEventListener("resize", handleResize);
        return () => {
            document.removeEventListener("keydown", handleKeydown);
            window.removeEventListener("resize", handleResize);
        };
    });

    function statusLabel(status: TaskStatus): string {
        return t(`column${status[0].toUpperCase()}${status.slice(1)}`);
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
    class="stack-backdrop"
    data-testid="timeline-popover-backdrop"
    aria-hidden="true"
    onclick={() => onClose()}
></div>
<div
    class="stack-popover"
    class:is-above={placement === "above"}
    class:is-below={placement === "below"}
    id="timeline-day-popover"
    role="dialog"
    aria-modal="false"
    aria-labelledby="timeline-pop-day-date"
    style="left: {left}px; top: {top}px;"
    bind:this={panelEl}
>
    <header class="pop-head">
        <div>
            <div class="pop-date" id="timeline-pop-day-date">
                {#if group.date === today}
                    <span class="pop-today">{t("filterToday")}</span>
                {/if}
                {formatMonthDayLabel(group.date)}
            </div>
            <div class="pop-count">
                {tf("timelineItemCount", {
                    count: group.tasks.length + group.meetings.length
                })}
            </div>
        </div>
        <button
            class="pop-close"
            type="button"
            aria-label={t("timelineCloseDay")}
            onclick={() => onClose()}
            bind:this={closeButton}
        >×</button>
    </header>
    <div class="pop-list">
        {#each group.meetings as meeting (meeting.blockId)}
            <TimelineMeetingItem
                compact
                {meeting}
                current={$nowStore}
                onOpen={(blockId) => {
                    onClose();
                    onOpenMeeting(blockId);
                }}
            />
        {/each}
        {#each group.tasks as item (item.id)}
            <button class="pop-task" type="button" onclick={() => onOpenTask(item.id)}>
                <span class="pop-task-node status-{item.status}"></span>
                <span class="pop-task-body">
                    <span class="pop-task-title">{item.title}</span>
                    <span class="pop-task-meta">
                        <span class="pop-prio prio-{item.priority}">
                            {formatPriorityLabel(
                                item.priority,
                                $settingsStore.priorityLabels[item.priority],
                                `P${item.priority}`
                            )}
                        </span>
                        <span>{statusLabel(item.status)}</span>
                        {#if item.status === "doing" ||
                        item.status === "done" ||
                        item.progress > 0}
                            <span class="pop-progress">{item.progress}%</span>
                        {/if}
                    </span>
                </span>
            </button>
        {/each}
    </div>
    <span class="pop-arrow" style="left: {arrowX}px;" aria-hidden="true"></span>
</div>

<style>
    .stack-backdrop {
        position: fixed;
        inset: 0;
        z-index: 80;
        background: rgba(20, 35, 38, 0.14);
        animation: backdrop-in 0.16s ease both;
    }

    .stack-popover {
        --pop-ink: var(--b3-theme-on-background, #1f2328);
        --pop-muted: var(--b3-theme-on-surface, #6b7280);
        --pop-faint: color-mix(in srgb, var(--pop-muted) 70%, transparent);
        --pop-card: var(--b3-theme-background, #fff);
        --pop-hairline: var(--b3-border-color, #d7dae0);
        --pop-thread: var(--daily-todo-accent, #409eba);
        --pop-done: #4b876a;
        --pop-cancelled: #8d9896;
        --pop-today: #e5534b;
        --pop-p0: #e5534b;
        --pop-p1: #e8a33d;
        --pop-p2: #6b8cae;
        position: fixed;
        z-index: 90;
        display: flex;
        flex-direction: column;
        width: 304px;
        max-height: min(60vh, 430px);
        border: 1px solid var(--pop-hairline);
        border-radius: 10px;
        background: var(--pop-card);
        box-shadow:
            0 2px 8px rgba(0, 0, 0, 0.08),
            0 28px 70px -32px rgba(30, 43, 46, 0.38);
        color: var(--pop-ink);
        animation: pop-in 0.16s ease-out both;
    }

    .pop-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 14px 11px 16px;
        border-bottom: 1px solid var(--pop-hairline);
    }

    .pop-date {
        font-family: "Songti SC", "Noto Serif SC", "STSong", "SimSun", Georgia, serif;
        font-size: 18px;
        font-weight: 600;
        letter-spacing: 0.02em;
    }

    .pop-today {
        display: inline-block;
        margin-right: 6px;
        padding: 0 5px;
        border-radius: 5px;
        background: color-mix(in srgb, var(--pop-today) 12%, transparent);
        color: var(--pop-today);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
        font-size: 9px;
        font-weight: 700;
        line-height: 15px;
        vertical-align: 2px;
    }

    .pop-count {
        margin-top: 2px;
        color: var(--pop-faint);
        font-size: 10px;
    }

    .pop-close {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border: 0;
        border-radius: 50%;
        background: transparent;
        color: var(--pop-muted);
        font: inherit;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
    }

    .pop-close:hover {
        background: color-mix(in srgb, var(--pop-thread) 10%, transparent);
        color: var(--pop-ink);
    }

    .pop-close:focus-visible {
        outline: 2px solid var(--pop-thread);
        outline-offset: 1px;
    }

    .pop-list {
        position: relative;
        min-height: 0;
        padding: 8px 10px 12px;
        overflow-y: auto;
    }

    .pop-list::before {
        content: "";
        position: absolute;
        top: 18px;
        bottom: 20px;
        left: 27px;
        width: 1px;
        background: color-mix(in srgb, var(--pop-thread) 10%, transparent);
    }

    .pop-task {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: flex-start;
        gap: 10px;
        width: 100%;
        padding: 8px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
    }

    .pop-task:hover {
        background: color-mix(in srgb, var(--pop-thread) 10%, transparent);
    }

    .pop-task:focus-visible {
        outline: 2px solid var(--pop-thread);
        outline-offset: -2px;
    }

    .pop-task-node {
        display: flex;
        flex: 0 0 18px;
        align-items: center;
        justify-content: center;
        height: 18px;
    }

    .pop-task-node::before {
        content: "";
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--pop-muted);
        box-shadow: 0 0 0 3px var(--pop-card);
    }

    .pop-task-node.status-doing::before {
        background: var(--pop-thread);
    }

    .pop-task-node.status-done::before {
        background: var(--pop-done);
    }

    .pop-task-node.status-cancelled::before {
        background: var(--pop-cancelled);
    }

    .pop-task-body {
        flex: 1;
        min-width: 0;
    }

    .pop-task-title {
        font-size: 12px;
        font-weight: 600;
        line-height: 1.35;
    }

    .pop-task-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px;
        margin-top: 3px;
        color: var(--pop-muted);
        font-size: 10px;
    }

    .pop-prio {
        padding: 0 3px;
        border-radius: 3px;
        background: color-mix(in srgb, var(--pop-p2) 13%, transparent);
        color: var(--pop-p2);
        font-size: 9px;
        font-weight: 700;
        line-height: 14px;
    }

    .pop-prio.prio-0 {
        background: color-mix(in srgb, var(--pop-p0) 13%, transparent);
        color: var(--pop-p0);
    }

    .pop-prio.prio-1 {
        background: color-mix(in srgb, var(--pop-p1) 15%, transparent);
        color: var(--pop-p1);
    }

    .pop-progress {
        color: var(--pop-faint);
        font-variant-numeric: tabular-nums;
    }

    .pop-arrow {
        position: absolute;
        width: 12px;
        height: 12px;
        border: 1px solid var(--pop-hairline);
        background: var(--pop-card);
        box-shadow: 2px 2px 6px rgba(30, 43, 46, 0.06);
        transform: rotate(45deg);
    }

    .stack-popover.is-above .pop-arrow {
        bottom: -7px;
        border-top: 0;
        border-left: 0;
        transform: translateX(-50%) rotate(45deg);
    }

    .stack-popover.is-below .pop-arrow {
        top: -7px;
        border-right: 0;
        border-bottom: 0;
        transform: translateX(-50%) rotate(45deg);
    }

    @keyframes backdrop-in {
        from {
            opacity: 0;
        }
        to {
            opacity: 1;
        }
    }

    @keyframes pop-in {
        from {
            opacity: 0;
            transform: scale(0.985);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }
</style>
