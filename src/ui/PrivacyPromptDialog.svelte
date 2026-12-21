<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";

    let {
        title,
        body,
        confirmLabel,
        cancelLabel,
        onDone
    }: {
        title: string;
        body: string;
        confirmLabel: string;
        cancelLabel: string;
        onDone(ok: boolean): void;
    } = $props();

    let confirmEl = $state<HTMLButtonElement | undefined>(undefined);
    let finished = false;

    function finish(ok: boolean): void {
        if (finished) {
            return;
        }
        finished = true;
        onDone(ok);
    }

    function onWindowKeydown(event: KeyboardEvent): void {
        if (event.key !== "Escape") {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        finish(false);
    }

    onMount(() => {
        window.addEventListener("keydown", onWindowKeydown, true);
        void tick().then(() => confirmEl?.focus());
    });

    onDestroy(() => {
        window.removeEventListener("keydown", onWindowKeydown, true);
    });

    function onBackdrop(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            finish(false);
        }
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="privacy-dialog-backdrop" data-testid="privacy-prompt-backdrop" onclick={onBackdrop}>
    <div
        class="privacy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-prompt-title"
        data-testid="privacy-prompt-dialog"
    >
        <h2 class="privacy-dialog-title" id="privacy-prompt-title">{title}</h2>
        <p class="privacy-dialog-body">{body}</p>
        <div class="privacy-dialog-actions">
            <button
                type="button"
                class="privacy-btn"
                data-testid="privacy-prompt-cancel"
                onclick={() => finish(false)}>{cancelLabel}</button
            >
            <button
                type="button"
                class="privacy-btn privacy-btn-primary"
                data-testid="privacy-prompt-confirm"
                bind:this={confirmEl}
                onclick={() => finish(true)}>{confirmLabel}</button
            >
        </div>
    </div>
</div>

<style>
    .privacy-dialog-backdrop {
        position: fixed;
        inset: 0;
        z-index: 90;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgb(0 0 0 / 35%);
    }

    .privacy-dialog {
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-sizing: border-box;
        width: min(420px, calc(100vw - 32px));
        max-height: calc(100vh - 32px);
        padding: 20px;
        overflow-y: auto;
        border-radius: 8px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #1f2328);
        box-shadow: 0 8px 32px rgb(0 0 0 / 25%);
    }

    .privacy-dialog-title {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
    }

    .privacy-dialog-body {
        margin: 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 13px;
        line-height: 1.7;
        white-space: pre-wrap;
    }

    .privacy-dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 6px;
    }

    .privacy-btn {
        padding: 5px 14px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        cursor: pointer;
    }

    .privacy-btn:hover {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .privacy-btn-primary {
        border-color: var(--daily-todo-accent, #409eba);
        background: var(--daily-todo-accent, #409eba);
        color: #fff;
    }

    .privacy-btn-primary:hover {
        background: color-mix(in srgb, var(--daily-todo-accent, #409eba) 85%, #000);
    }
</style>
