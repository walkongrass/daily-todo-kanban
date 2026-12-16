<script lang="ts">
    import { t, tf } from "@/i18n";
    import type { PluginUpdateState } from "@/model/pluginUpdate";

    let {
        state,
        onUpdate,
        mobile = false
    }: {
        state: PluginUpdateState;
        onUpdate: () => void;
        mobile?: boolean;
    } = $props();

    const visible = $derived(
        state.phase === "available" ||
            state.phase === "updating" ||
            state.phase === "updated" ||
            state.phase === "failed"
    );
    const busy = $derived(state.phase === "updating" || state.phase === "updated");

    const label = $derived(
        state.phase === "available"
            ? tf("updateAvailable", { version: state.latestVersion })
            : state.phase === "updating"
              ? t("updateUpdating", "更新中…")
              : state.phase === "updated"
                ? t("updateUpdated", "已更新")
                : state.phase === "failed"
                  ? t("updateRetry", "重试更新")
                  : ""
    );

    const description = $derived(
        state.phase === "available"
            ? tf("updateAvailableAria", { version: state.latestVersion })
            : state.phase === "updating"
              ? t("updateUpdating", "更新中…")
              : state.phase === "updated"
                ? t("updateUpdated", "已更新")
                : state.phase === "failed"
                  ? tf("updateFailedAria", { message: state.error })
                  : ""
    );
</script>

{#if visible}
    <button
        class="update-notice-button"
        class:is-mobile={mobile}
        class:is-failed={state.phase === "failed"}
        data-testid="plugin-update-notice"
        type="button"
        aria-label={description}
        title={description}
        disabled={busy}
        onclick={() => {
            if (!busy) {
                onUpdate();
            }
        }}
    >
        {#if state.phase === "updating"}
            <span class="update-notice-spinner" aria-hidden="true"></span>
        {/if}
        <span class="update-notice-label">{label}</span>
    </button>
{/if}

<style>
    .update-notice-button {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 28px;
        padding: 0 8px;
        border: 1px solid var(--daily-todo-accent, #409eba);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: var(--daily-todo-accent, #409eba);
        font-size: 12px;
        white-space: nowrap;
        cursor: pointer;
    }

    .update-notice-button:hover:not(:disabled) {
        background: var(--b3-list-hover, rgba(0, 0, 0, 0.06));
    }

    .update-notice-button:focus-visible {
        outline: 2px solid var(--b3-theme-primary, #3b82f6);
        outline-offset: 1px;
    }

    .update-notice-button:disabled {
        cursor: default;
        opacity: 0.65;
    }

    .update-notice-button.is-failed {
        border-color: #e5534b;
        color: #e5534b;
    }

    .update-notice-button.is-mobile {
        height: 28px;
        padding: 0 10px;
        border-radius: 14px;
    }

    .update-notice-spinner {
        width: 10px;
        height: 10px;
        box-sizing: border-box;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: update-notice-spin 0.8s linear infinite;
    }

    @keyframes update-notice-spin {
        to {
            transform: rotate(360deg);
        }
    }
</style>
