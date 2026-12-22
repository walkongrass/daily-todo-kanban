/**
 * Modal services for the private-task flows (spec 1.6.0 §4 / §7): one standalone component
 * mounted on `document.body` per request, shared by the plugin entry (`index.ts`, settings
 * panel / strip) and the kanban tab (`KanbanTab.svelte`), which have no common parent DOM.
 */
import { mount, unmount } from "svelte";
import { t } from "@/i18n";
import {
    readSystemVerifyBindingState,
    unlockPrivacySession,
    type SystemVerifyBindingState
} from "@/model/privacy";
import PrivacyPasswordDialog from "@/ui/PrivacyPasswordDialog.svelte";
import PrivacyPromptDialog from "@/ui/PrivacyPromptDialog.svelte";
import PrivacyUnlockDialog from "@/ui/PrivacyUnlockDialog.svelte";
import {
    checkSystemVerifyAvailability,
    systemVerifyUiState,
    verifyWithSystem,
    type SystemVerifyAvailability,
    type SystemVerifySnapshot
} from "@/ui/systemVerify";

// Svelte 5 `mount` accepts the compiled component; the structural type keeps this module free
// of Svelte internals.
type DialogComponent = Parameters<typeof mount>[0];

function openDialog<Result, Props extends Record<string, unknown>>(
    component: DialogComponent,
    props: Props
): Promise<Result> {
    return new Promise<Result>((resolve) => {
        const host = document.createElement("div");
        host.className = "privacy-dialog-host";
        document.body.appendChild(host);
        let instance: ReturnType<typeof mount> | null = null;
        let finished = false;
        const finish = (result: Result): void => {
            if (finished) {
                return;
            }
            finished = true;
            try {
                if (instance !== null) {
                    void unmount(instance);
                }
            } catch {
                // The dialog is already being torn down.
            }
            host.remove();
            resolve(result);
        };
        instance = mount(component, {
            target: host,
            props: { ...props, onDone: finish }
        });
    });
}

let unlockActive: Promise<boolean> | null = null;

/**
 * Opens the unlock modal (spec §7.2). Single instance: a second request while the dialog is open
 * joins the same promise. Resolves true once the session is unlocked, false on cancel/Esc/backdrop
 * or after a password reset. `snapshot` (optional) carries an availability + binding result the
 * caller already has, so the dialog renders its system-verification button / stale hint without
 * checking again (spec 1.7.0 §23.4.2).
 */
export function requestUnlock(snapshot?: SystemVerifySnapshot): Promise<boolean> {
    if (unlockActive !== null) {
        return unlockActive;
    }
    const props: Record<string, unknown> = snapshot !== undefined ? { snapshot } : {};
    const promise = openDialog<boolean, Record<string, unknown>>(
        PrivacyUnlockDialog as unknown as DialogComponent,
        props
    );
    unlockActive = promise;
    void promise.then(() => {
        if (unlockActive === promise) {
            unlockActive = null;
        }
    });
    return promise;
}

let toolbarUnlockActive: Promise<boolean> | null = null;

/**
 * 工具栏「🔒 解锁」 one-tap (spec 1.7.0 §23.6.3 / AC-50): when a binding is active and the OS
 * verifier is available, prompt it first and unlock on success without any password dialog
 * (single-flight; the button is also disabled while this promise is pending). Cancelled /
 * unavailable / error / not enabled / no binding → the regular unlock dialog, reusing the
 * availability result just obtained. Whenever the dialog is already open this joins it.
 */
export function requestUnlockFromToolbar(): Promise<boolean> {
    if (toolbarUnlockActive !== null) {
        return toolbarUnlockActive;
    }
    const run = (async (): Promise<boolean> => {
        let availability: SystemVerifyAvailability = "unsupported";
        let binding: SystemVerifyBindingState = "none";
        try {
            availability = await checkSystemVerifyAvailability();
            binding = await readSystemVerifyBindingState();
        } catch {
            // Any check failure falls straight through to the password dialog.
        }
        const snapshot: SystemVerifySnapshot = { availability, binding };
        if (!systemVerifyUiState(availability, binding).toolbarDirect) {
            return requestUnlock(snapshot);
        }
        const result = await verifyWithSystem(t("privacyUnlockTitle"));
        if (result.status === "ok") {
            unlockPrivacySession();
            return true;
        }
        let dialogSnapshot = snapshot;
        if (result.status === "unavailable") {
            // The verifier went away between the check and the prompt: refresh before opening
            // the dialog so it can show the stale hint instead of a dead button.
            try {
                availability = await checkSystemVerifyAvailability();
                dialogSnapshot = { availability, binding };
            } catch {
                // Keep the previous snapshot.
            }
        }
        return requestUnlock(dialogSnapshot);
    })();
    toolbarUnlockActive = run;
    void run.then(() => {
        if (toolbarUnlockActive === run) {
            toolbarUnlockActive = null;
        }
    });
    return run;
}

/** First-time unlock password setup (spec §4.2). Resolves true when privacy.json was written. */
export async function requestSetPrivacyPassword(): Promise<boolean> {
    const result = await openDialog<"ok" | "cancel", Record<string, unknown>>(
        PrivacyPasswordDialog as unknown as DialogComponent,
        { mode: "set" }
    );
    return result === "ok";
}

/** Change the privacy password (spec §4.4). Resolves true when it was changed. */
export async function requestChangePrivacyPassword(): Promise<boolean> {
    const result = await openDialog<"ok" | "cancel", Record<string, unknown>>(
        PrivacyPasswordDialog as unknown as DialogComponent,
        { mode: "change" }
    );
    return result === "ok";
}

/** After setting the password for the first time: ask whether to enable system verification. */
export function confirmBiometricPrompt(): Promise<boolean> {
    return openDialog<boolean, Record<string, unknown>>(PrivacyPromptDialog as unknown as DialogComponent, {
        title: t("privacyBiometricPromptTitle"),
        body: t("privacyBiometricPromptBody"),
        confirmLabel: t("privacyBiometricEnable"),
        cancelLabel: t("privacyBiometricLater")
    });
}

/** Turning the master switch off while private tasks exist (spec §4.3): confirm dialog. */
export function confirmDisablePrivacy(): Promise<boolean> {
    return openDialog<boolean, Record<string, unknown>>(PrivacyPromptDialog as unknown as DialogComponent, {
        title: t("privacyDisableTitle"),
        body: t("privacyDisableConfirm"),
        confirmLabel: t("privacyDisableTitle"),
        cancelLabel: t("cancel")
    });
}
