<script lang="ts">
    import { onDestroy, onMount } from "svelte";
    import { formatPriorityLabel, t, tf } from "@/i18n";
    import { formatMmDd, isOverdueRange, todayStr } from "@/model/dates";
    import { imageAssetUrl } from "@/model/images";
    import { extractMarkdownImages, markdownToPreviewText } from "@/model/markdownText";
    import { isTaskLocked, maskTitle, privacySession } from "@/model/privacy";
    import { reminderUnseen } from "@/model/reminders";
    import { settingsStore } from "@/model/settings";
    import type { Task } from "@/model/tasks";
    import { nowStore } from "@/stores/nowStore";
    import { createLongPressController } from "@/ui/mobile/longPress";

    let {
        task,
        mobile = false,
        recentDone = false,
        completionLabel = "",
        justDone = false,
        onOpenDetail,
        onToggleDone,
        onLongPress
    }: {
        task: Task;
        /** Enables the touch affordances; desktop keeps the delegated board behavior. */
        mobile?: boolean;
        /** The card sits in the done column's recent-done area. */
        recentDone?: boolean;
        /** Localized completion info shown on done cards (empty when unknown). */
        completionLabel?: string;
        /** Briefly highlights a card that just entered the done column. */
        justDone?: boolean;
        onOpenDetail?(taskId: string): void;
        onToggleDone?(taskId: string, done: boolean): void;
        onLongPress?(taskId: string): void;
    } = $props();

    let pressing = $state(false);

    // The mobile card owns its tap and long-press because the desktop board's
    // delegated click/drag handlers are not mounted on the mobile surface.
    const longPress = createLongPressController({
        onTrigger: () => onLongPress?.(task.id),
        onPressChange: (value) => {
            pressing = value;
        }
    });

    function handlePointerDown(event: PointerEvent): void {
        if (!(event.target instanceof Element)) {
            return;
        }
        // The completion circle keeps its own tap; buttons elsewhere in the
        // card keep their behavior too.
        if (event.target.closest("button") !== null) {
            return;
        }
        longPress.pointerDown({ clientX: event.clientX, clientY: event.clientY });
    }

    function handlePointerMove(event: PointerEvent): void {
        longPress.pointerMove({ clientX: event.clientX, clientY: event.clientY });
    }

    function handleClick(): void {
        if (longPress.consumeClickSuppression()) {
            return;
        }
        onOpenDetail?.(task.id);
    }

    function toggleDone(event: MouseEvent): void {
        event.stopPropagation();
        onToggleDone?.(task.id, task.status !== "done");
    }

    // A scroll gesture is not a press: cancel it so the sheet does not open
    // while the list moves under the finger.
    const cancelPressOnScroll = (): void => longPress.cancel();

    onMount(() => {
        if (!mobile) {
            return;
        }
        window.addEventListener("scroll", cancelPressOnScroll, true);
    });

    onDestroy(() => {
        if (!mobile) {
            return;
        }
        window.removeEventListener("scroll", cancelPressOnScroll, true);
        longPress.cancel();
    });

    // The card preview shows the description as plain text with Markdown
    // syntax stripped, plus up to three body images; the full timeline stays
    // in the detail drawer.
    const descriptionText = $derived(markdownToPreviewText(task.description));
    const descriptionImages = $derived(extractMarkdownImages(task.description));
    let missingAssets = $state<Set<string>>(new Set());

    function markImageMissing(asset: string): void {
        missingAssets = new Set(missingAssets).add(asset);
    }

    // `today` is captured once per mounted card; the board refreshes often
    // enough that a stale day across midnight is not a concern here.
    const today = todayStr();

    const overdue = $derived(
        (task.status === "todo" || task.status === "doing") &&
            isOverdueRange(task.start, task.end, today)
    );
    const dateText = $derived(
        task.end === ""
            ? formatMmDd(task.start)
            : `${formatMmDd(task.start)} → ${formatMmDd(task.end)}`
    );
    const priorityText = $derived(
        formatPriorityLabel(task.priority, $settingsStore.priorityLabels[task.priority])
    );
    // Private tasks (spec 1.6.0 §6.1 / §6.2): a locked task shows only the skeleton — priority
    // bar, lock icon, masked title and dates; an unlocked private task shows the normal card plus
    // a small unlocked badge.
    const privacyLocked = $derived(
        isTaskLocked(task, $settingsStore.privacyEnabled, $privacySession.unlocked)
    );
    const privacyUnlocked = $derived(
        $settingsStore.privacyEnabled && task.private === true && $privacySession.unlocked
    );
    const displayTitle = $derived(privacyLocked ? maskTitle(task.title) : task.title);
    const reminderDue = $derived(
        !privacyLocked &&
            $settingsStore.reminderEnabled &&
            reminderUnseen(task, $nowStore, $settingsStore.reminderIconSince)
    );
</script>

<!-- Mobile cards own their tap/long-press handlers; desktop keeps the
     delegated board interactions (same pattern as KanbanBoard). -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
    class="task-card priority-{task.priority}"
    class:is-mobile={mobile}
    class:is-pressing={pressing}
    class:is-just-done={justDone}
    data-testid="task-{task.id}"
    data-recent-done={recentDone ? "1" : undefined}
    draggable={mobile ? undefined : "true"}
    onclick={mobile ? handleClick : undefined}
    onpointerdown={mobile ? handlePointerDown : undefined}
    onpointermove={mobile ? handlePointerMove : undefined}
    onpointerup={mobile ? () => longPress.pointerUp() : undefined}
    onpointercancel={mobile ? () => longPress.pointerCancel() : undefined}
    onpointerleave={mobile ? () => longPress.pointerLeave() : undefined}
    oncontextmenu={mobile ? (event) => event.preventDefault() : undefined}
>
    <span class="task-card-priority-bar" aria-hidden="true"></span>
    {#if mobile}
        <button
            class="task-mobile-done"
            class:is-done={task.status === "done"}
            type="button"
            data-testid="card-done-{task.id}"
            aria-label={task.status === "done" ? t("mobileMarkUndone") : t("mobileMarkDone")}
            aria-pressed={task.status === "done"}
            onclick={toggleDone}
        >
            <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6" />
                {#if task.status === "done"}
                    <path
                        d="M6 10.5l2.5 2.5L14 7.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    />
                {/if}
            </svg>
        </button>
    {/if}
    <div class="task-card-content">
        <div class="task-card-heading">
            {#if !privacyLocked}
                <span class="task-card-priority-label">{priorityText}</span>
            {/if}
            <span class="task-card-title" title={displayTitle}>{displayTitle}</span>
            {#if privacyLocked}
                <span
                    class="task-card-lock"
                    data-testid="card-lock-{task.id}"
                    role="img"
                    aria-label={t("privacyLockedAria")}
                    title={t("privacyLockedAria")}
                >
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path
                            d="M4.5 7V5.5a3.5 3.5 0 0 1 7 0V7"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            stroke-linecap="round"
                        />
                        <rect
                            x="3"
                            y="7"
                            width="10"
                            height="7"
                            rx="1.6"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                        />
                    </svg>
                </span>
            {:else if privacyUnlocked}
                <span
                    class="task-card-unlocked"
                    data-testid="card-unlocked-{task.id}"
                    role="img"
                    aria-label={t("privacyUnlockedBadge")}
                    title={t("privacyUnlockedBadge")}
                >🔓</span>
            {/if}
            {#if justDone}
                <span class="task-card-just-done" data-testid="just-done-tag"
                    >{t("recentDoneJustNow")}</span
                >
            {/if}
            {#if reminderDue}
                <span
                    class="task-card-reminder"
                    data-testid="card-reminder-{task.id}"
                    role="img"
                    title={t("reminderDueIcon")}
                    aria-label={t("reminderDueIcon")}
                >
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                        <path
                            d="M8 1.5A4.5 4.5 0 0 0 3.5 6v2.3L2.2 11h11.6l-1.3-2.7V6A4.5 4.5 0 0 0 8 1.5Z"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linejoin="round"
                        />
                        <path
                            d="M6.3 13a1.8 1.8 0 0 0 3.4 0"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                        />
                    </svg>
                </span>
            {/if}
        </div>
        {#if !privacyLocked && descriptionText !== ""}
            <div class="task-card-description" data-testid="task-description-{task.id}">
                {descriptionText}
            </div>
        {/if}
        {#if !privacyLocked && descriptionImages.length > 0}
            <div class="task-card-images" data-testid="card-desc-images">
                {#each descriptionImages.slice(0, 3) as image, index (index)}
                    <span class="task-card-image" data-testid="card-desc-thumb">
                        {#if missingAssets.has(image.asset)}
                            <span
                                class="task-card-image-missing"
                                data-testid="card-desc-thumb-missing"
                                >{tf("imageMissing", { asset: image.asset })}</span
                            >
                        {:else}
                            <img
                                src={imageAssetUrl(image.asset)}
                                alt={image.alt}
                                onerror={() => markImageMissing(image.asset)}
                            />
                        {/if}
                    </span>
                {/each}
                {#if descriptionImages.length > 3}
                    <span class="task-card-image-more" data-testid="card-desc-thumb-more"
                        >+{descriptionImages.length - 3}</span
                    >
                {/if}
            </div>
        {/if}
        <div class="task-card-dates" class:overdue>{dateText}</div>
        {#if completionLabel !== ""}
            <div class="task-card-completion" data-testid="recent-done-label-{task.id}">
                {completionLabel}
            </div>
        {/if}
        {#if !privacyLocked}
            <div
                class="task-card-progress"
                data-testid="task-progress-{task.id}"
                role="progressbar"
                aria-label={t("progress", "进度")}
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={task.progress}
            >
                <span class="task-card-progress-track">
                    <span
                        class="task-card-progress-fill"
                        style="width: {task.progress}%"
                    ></span>
                </span>
                <span class="task-card-progress-value">{task.progress}%</span>
            </div>
            <div class="task-card-meta">
                <span class="task-card-logs">{task.logCount} {t("logs")}</span>
                <span class="task-card-source">{formatMmDd(task.docDate)}</span>
            </div>
        {/if}
    </div>
</div>
