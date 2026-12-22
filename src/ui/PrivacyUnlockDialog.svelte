<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import { get } from "svelte/store";
    import { showMessage } from "siyuan";
    import { t, tf } from "@/i18n";
    import {
        notePrivacyFailure,
        privacyCooldownRemaining,
        readSystemVerifyBindingState,
        resetPrivacyAndDisable,
        unlockPrivacySession,
        verifyPrivacyPassword
    } from "@/model/privacy";
    import { taskState } from "@/stores/taskStore";
    import {
        checkSystemVerifyAvailability,
        systemVerifyLabelKey,
        systemVerifyUiState,
        verifyWithSystem,
        type SystemVerifySnapshot
    } from "@/ui/systemVerify";

    let {
        onDone,
        snapshot = undefined
    }: {
        /** true = the session is unlocked; false = cancelled or reset. */
        onDone(ok: boolean): void;
        /** Availability + binding already checked by the toolbar one-tap flow (optional). */
        snapshot?: SystemVerifySnapshot;
    } = $props();

    let password = $state("");
    let error = $state("");
    let busy = $state(false);
    let now = $state(Date.now());
    let view = $state<"unlock" | "reset">("unlock");
    /** System verification: button visible (active binding + verifier available). */
    let bioAvailable = $state(false);
    /** System verification: show the stale hint (binding broken / verifier unavailable). */
    let bioStale = $state(false);
    let biometricBusy = $state(false);
    let finished = false;

    let inputEl = $state<HTMLInputElement | undefined>(undefined);
    let ticker: ReturnType<typeof setInterval> | null = null;

    const cooldownSeconds = $derived(Math.ceil(privacyCooldownRemaining(now) / 1000));
    const inCooldown = $derived(cooldownSeconds > 0);
    // Password submit is blocked while cooling down; system verification is not (spec §23.7.5).
    const submitDisabled = $derived(busy || biometricBusy || inCooldown);
    const bioDisabled = $derived(busy || biometricBusy);
    const biometricLabel = $derived(t(systemVerifyLabelKey()));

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
        ticker = setInterval(() => {
            now = Date.now();
        }, 500);
        void tick().then(() => inputEl?.focus());
        if (snapshot !== undefined) {
            const ui = systemVerifyUiState(snapshot.availability, snapshot.binding);
            bioAvailable = ui.unlockButton;
            bioStale = ui.staleHint;
            return;
        }
        void (async () => {
            try {
                const availability = await checkSystemVerifyAvailability();
                const binding = await readSystemVerifyBindingState();
                if (finished) {
                    return;
                }
                const ui = systemVerifyUiState(availability, binding);
                bioAvailable = ui.unlockButton;
                bioStale = ui.staleHint;
            } catch {
                // Any check failure leaves the password as the only way to unlock.
            }
        })();
    });

    onDestroy(() => {
        window.removeEventListener("keydown", onWindowKeydown, true);
        if (ticker !== null) {
            clearInterval(ticker);
            ticker = null;
        }
    });

    async function submit(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (busy || biometricBusy || inCooldown) {
            return;
        }
        error = "";
        if (password === "") {
            inputEl?.focus();
            return;
        }
        busy = true;
        try {
            const ok = await verifyPrivacyPassword(password);
            if (ok) {
                unlockPrivacySession();
                finished = true;
                onDone(true);
                return;
            }
            notePrivacyFailure();
            now = Date.now();
            password = "";
            error = t("privacyWrongPassword");
            void tick().then(() => inputEl?.focus());
        } catch (err) {
            console.error("[daily-todo] privacy unlock failed", err);
            error = String(err);
        } finally {
            busy = false;
        }
    }

    async function runBiometric(): Promise<void> {
        if (!bioAvailable || busy || biometricBusy || finished) {
            return;
        }
        error = "";
        biometricBusy = true;
        try {
            // Cancelled / unavailable / error never count as a password failure (spec §23.7.5).
            const result = await verifyWithSystem(t("privacyUnlockTitle"));
            if (result.status === "ok") {
                unlockPrivacySession();
                finished = true;
                onDone(true);
                return;
            }
            if (result.status === "cancelled") {
                error = t("privacyBiometricCancelled");
            } else if (result.status === "unavailable") {
                bioAvailable = false;
                bioStale = true;
            } else {
                error = result.message !== "" ? result.message : t("privacyBiometricCancelled");
            }
            void tick().then(() => inputEl?.focus());
        } finally {
            biometricBusy = false;
        }
    }

    async function confirmReset(): Promise<void> {
        if (busy) {
            return;
        }
        busy = true;
        try {
            const privateIds = get(taskState)
                .tasks.filter((task) => task.private === true)
                .map((task) => task.id);
            await resetPrivacyAndDisable(privateIds);
            showMessage(t("privacyResetDone"), 4000);
            finished = true;
            onDone(false);
        } catch (err) {
            console.error("[daily-todo] privacy reset failed", err);
            error = String(err);
            view = "unlock";
        } finally {
            busy = false;
        }
    }

    function onBackdrop(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            finish(false);
        }
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="privacy-dialog-backdrop" data-testid="privacy-unlock-backdrop" onclick={onBackdrop}>
    {#if view === "unlock"}
        <div
            class="privacy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="privacy-unlock-title"
            data-testid="privacy-unlock-dialog"
        >
            <form class="privacy-form" onsubmit={(event) => void submit(event)}>
            <h2 class="privacy-dialog-title" id="privacy-unlock-title">
                <span class="privacy-lock-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 16 16" focusable="false">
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
                {t("privacyUnlockTitle")}
            </h2>
            <label class="privacy-field">
                <span>{t("privacyUnlockTitle")}</span>
                <input
                    class="privacy-input"
                    data-testid="privacy-unlock-input"
                    type="password"
                    autocomplete="off"
                    maxlength="64"
                    bind:value={password}
                    bind:this={inputEl}
                    oninput={() => (error = "")}
                />
            </label>
            {#if inCooldown}
                <p class="privacy-dialog-error" role="alert" data-testid="privacy-unlock-cooldown">
                    {tf("privacyCooldown", { s: cooldownSeconds })}
                </p>
            {:else if error !== ""}
                <p class="privacy-dialog-error" role="alert" data-testid="privacy-unlock-error">{error}</p>
            {/if}
            <div class="privacy-dialog-actions">
                <button
                    type="button"
                    class="privacy-btn privacy-link"
                    data-testid="privacy-unlock-forgot"
                    onclick={() => {
                        error = "";
                        view = "reset";
                    }}>{t("privacyForgot")}</button
                >
                <span class="privacy-spacer"></span>
                <button
                    type="button"
                    class="privacy-btn"
                    data-testid="privacy-unlock-cancel"
                    onclick={() => finish(false)}>{t("cancel")}</button
                >
                <button
                    type="submit"
                    class="privacy-btn privacy-btn-primary"
                    data-testid="privacy-unlock-submit"
                    disabled={submitDisabled}>{t("privacyUnlock")}</button
                >
            </div>
            {#if bioAvailable}
                <button
                    type="button"
                    class="privacy-btn privacy-biometric"
                    data-testid="privacy-unlock-biometric"
                    disabled={bioDisabled}
                    onclick={() => void runBiometric()}
                >
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path
                            d="M8 1.5a4.5 4.5 0 0 0-4.5 4.5v1M8 1.5A4.5 4.5 0 0 1 12.5 6v1.2M5.2 9.5A2.8 2.8 0 0 1 8 6.7a2.8 2.8 0 0 1 2.8 2.8v1.3M8 9.2v2.6M10.8 12.2c.4 1 .6 1.6.6 2.3M5.2 11.4c0 1.6.4 2.6 1 3.1"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.4"
                            stroke-linecap="round"
                        />
                    </svg>
                    {biometricLabel}
                </button>
            {/if}
            {#if bioStale}
                <p class="privacy-dialog-hint" data-testid="privacy-unlock-stale">{t("privacyBiometricStale")}</p>
            {/if}
            </form>
        </div>
    {:else}
        <div
            class="privacy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="privacy-reset-title"
            data-testid="privacy-reset-dialog"
        >
            <h2 class="privacy-dialog-title" id="privacy-reset-title">{t("privacyResetTitle")}</h2>
            <p class="privacy-dialog-body">{t("privacyResetBody")}</p>
            <div class="privacy-dialog-actions">
                <button
                    type="button"
                    class="privacy-btn"
                    data-testid="privacy-reset-cancel"
                    onclick={() => {
                        error = "";
                        view = "unlock";
                        void tick().then(() => inputEl?.focus());
                    }}>{t("cancel")}</button
                >
                <button
                    type="button"
                    class="privacy-btn privacy-btn-danger"
                    data-testid="privacy-reset-confirm"
                    disabled={busy}
                    onclick={() => void confirmReset()}>{t("privacyReset")}</button
                >
            </div>
        </div>
    {/if}
</div>

<style>
    .privacy-dialog-backdrop {
        position: fixed;
        inset: 0;
        z-index: 95;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgb(0 0 0 / 35%);
    }

    .privacy-dialog {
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

    .privacy-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .privacy-dialog-title {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 0;
        font-size: 16px;
        font-weight: 600;
    }

    .privacy-lock-icon {
        display: inline-flex;
        color: var(--daily-todo-accent, #409eba);
    }

    .privacy-dialog-body {
        margin: 8px 0 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 13px;
        line-height: 1.7;
        white-space: pre-wrap;
    }

    .privacy-dialog > .privacy-dialog-actions {
        margin-top: 14px;
    }

    .privacy-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .privacy-input {
        box-sizing: border-box;
        width: 100%;
        padding: 6px 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font-size: 13px;
    }

    .privacy-dialog-error {
        margin: 0;
        color: #c0392b;
        font-size: 12px;
    }

    .privacy-dialog-hint {
        margin: 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
        line-height: 1.6;
    }

    .privacy-dialog-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 2px;
    }

    .privacy-dialog > .privacy-dialog-title {
        margin-bottom: 0;
    }

    .privacy-spacer {
        flex: 1;
    }

    .privacy-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 14px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        cursor: pointer;
        white-space: nowrap;
    }

    .privacy-btn:hover:not(:disabled) {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .privacy-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .privacy-btn-primary {
        border-color: var(--daily-todo-accent, #409eba);
        background: var(--daily-todo-accent, #409eba);
        color: #fff;
    }

    .privacy-btn-primary:hover:not(:disabled) {
        background: color-mix(in srgb, var(--daily-todo-accent, #409eba) 85%, #000);
    }

    .privacy-btn-danger {
        border-color: #c0392b;
        background: #c0392b;
        color: #fff;
    }

    .privacy-btn-danger:hover:not(:disabled) {
        background: #a93226;
    }

    .privacy-link {
        padding-left: 0;
        padding-right: 0;
        border-color: transparent;
        color: var(--daily-todo-accent, #409eba);
    }

    .privacy-biometric {
        justify-content: center;
    }
</style>
