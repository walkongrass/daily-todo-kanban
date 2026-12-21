<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import { t, tf } from "@/i18n";
    import {
        changePrivacyPassword,
        clearPrivacyFailures,
        notePrivacyFailure,
        privacyCooldownRemaining,
        setPrivacyPassword,
        validatePrivacyPassword
    } from "@/model/privacy";

    let {
        mode,
        onDone
    }: {
        /** "set" = first-time password (spec §4.2); "change" = current + new + confirm (§4.4). */
        mode: "set" | "change";
        onDone(result: "ok" | "cancel"): void;
    } = $props();

    let current = $state("");
    let next = $state("");
    let confirm = $state("");
    let error = $state("");
    let busy = $state(false);
    let now = $state(Date.now());
    let finished = false;

    let currentEl = $state<HTMLInputElement | undefined>(undefined);
    let nextEl = $state<HTMLInputElement | undefined>(undefined);

    const title = $derived(mode === "change" ? t("privacyChangePassword") : t("privacySetPasswordTitle"));
    const cooldownSeconds = $derived(Math.ceil(privacyCooldownRemaining(now) / 1000));
    const inCooldown = $derived(cooldownSeconds > 0);
    const submitDisabled = $derived(busy || inCooldown);

    let ticker: ReturnType<typeof setInterval> | null = null;

    function finish(result: "ok" | "cancel"): void {
        if (finished) {
            return;
        }
        finished = true;
        onDone(result);
    }

    function onWindowKeydown(event: KeyboardEvent): void {
        if (event.key !== "Escape") {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        finish("cancel");
    }

    onMount(() => {
        window.addEventListener("keydown", onWindowKeydown, true);
        ticker = setInterval(() => {
            now = Date.now();
        }, 500);
        void tick().then(() => (mode === "change" ? currentEl : nextEl)?.focus());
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
        if (busy || inCooldown) {
            return;
        }
        error = "";
        const rule = validatePrivacyPassword(next, confirm);
        if (rule !== null) {
            error = t(rule === "tooShort" ? "privacyPasswordTooShort" : "privacyPasswordMismatch");
            return;
        }
        busy = true;
        try {
            if (mode === "set") {
                await setPrivacyPassword(next);
                finish("ok");
                return;
            }
            const changed = await changePrivacyPassword(current, next);
            if (changed) {
                clearPrivacyFailures();
                finish("ok");
                return;
            }
            notePrivacyFailure();
            now = Date.now();
            current = "";
            error = t("privacyWrongCurrent");
            void tick().then(() => currentEl?.focus());
        } catch (err) {
            console.error("[daily-todo] privacy password save failed", err);
            error = String(err);
        } finally {
            busy = false;
        }
    }

    function onBackdrop(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            finish("cancel");
        }
    }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="privacy-dialog-backdrop" data-testid="privacy-password-backdrop" onclick={onBackdrop}>
    <div
        class="privacy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-password-title"
        data-testid="privacy-password-dialog"
        data-mode={mode}
    >
        <form class="privacy-form" onsubmit={(event) => void submit(event)}>
        <h2 class="privacy-dialog-title" id="privacy-password-title">{title}</h2>
        {#if mode === "change"}
            <label class="privacy-field">
                <span>{t("privacyCurrentPassword")}</span>
                <input
                    class="privacy-input"
                    data-testid="privacy-current-password"
                    type="password"
                    autocomplete="current-password"
                    maxlength="64"
                    bind:value={current}
                    bind:this={currentEl}
                />
            </label>
        {/if}
        <label class="privacy-field">
            <span>{t("privacyNewPassword")}</span>
            <input
                class="privacy-input"
                data-testid="privacy-new-password"
                type="password"
                autocomplete="new-password"
                maxlength="64"
                bind:value={next}
                bind:this={nextEl}
                oninput={() => (error = "")}
            />
        </label>
        <label class="privacy-field">
            <span>{t("privacyConfirmPassword")}</span>
            <input
                class="privacy-input"
                data-testid="privacy-confirm-password"
                type="password"
                autocomplete="new-password"
                maxlength="64"
                bind:value={confirm}
                oninput={() => (error = "")}
            />
        </label>
        <p class="privacy-dialog-hint">{t("privacyPasswordHint")}</p>
        {#if inCooldown}
            <p class="privacy-dialog-error" role="alert" data-testid="privacy-password-cooldown">
                {tf("privacyCooldown", { s: cooldownSeconds })}
            </p>
        {:else if error !== ""}
            <p class="privacy-dialog-error" role="alert" data-testid="privacy-password-error">{error}</p>
        {/if}
        <div class="privacy-dialog-actions">
            <button
                type="button"
                class="privacy-btn"
                data-testid="privacy-password-cancel"
                onclick={() => finish("cancel")}>{t("cancel")}</button
            >
            <button
                type="submit"
                class="privacy-btn privacy-btn-primary"
                data-testid="privacy-password-submit"
                disabled={submitDisabled}
                >{mode === "change" ? t("privacyChangePassword") : t("privacySetPasswordTitle")}</button
            >
        </div>
        </form>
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
        margin: 0;
        font-size: 16px;
        font-weight: 600;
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

    .privacy-dialog-hint {
        margin: 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 12px;
        line-height: 1.6;
    }

    .privacy-dialog-error {
        margin: 0;
        color: #c0392b;
        font-size: 12px;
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
</style>
