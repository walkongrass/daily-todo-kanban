/**
 * Modal services for the private-task flows (spec 1.6.0 §4 / §7): one standalone component
 * mounted on `document.body` per request, shared by the plugin entry (`index.ts`, settings
 * panel / strip) and the kanban tab (`KanbanTab.svelte`), which have no common parent DOM.
 */
import { mount, unmount } from "svelte";
import { t } from "@/i18n";
import PrivacyPasswordDialog from "@/ui/PrivacyPasswordDialog.svelte";
import PrivacyPromptDialog from "@/ui/PrivacyPromptDialog.svelte";
import PrivacyUnlockDialog from "@/ui/PrivacyUnlockDialog.svelte";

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
 * or after a password reset.
 */
export function requestUnlock(): Promise<boolean> {
    if (unlockActive !== null) {
        return unlockActive;
    }
    const promise = openDialog<boolean, Record<string, unknown>>(PrivacyUnlockDialog as unknown as DialogComponent, {});
    unlockActive = promise;
    void promise.then(() => {
        if (unlockActive === promise) {
            unlockActive = null;
        }
    });
    return promise;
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
