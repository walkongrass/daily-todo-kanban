/**
 * WebAuthn platform-verifier helpers for the private-task unlock (spec 1.6.0 §7.2 / §4.7).
 *
 * The plugin runs in SiYuan's desktop webview at `https://127.0.0.1:<port>`. When a platform
 * authenticator is available (Windows Hello / Touch ID) and a credential was registered, the
 * unlock dialog offers "verify with the system" in addition to the password. Any failure,
 * rejection (e.g. an rpId the system refuses) or missing API makes the callers fall back to the
 * password — the helpers never throw.
 */
import type { PrivacyWebAuthnCredential } from "@/model/privacy";

/** Relying party id: the current host (`127.0.0.1` on SiYuan desktop). */
function rpId(): string {
    return typeof location !== "undefined" && location.hostname ? location.hostname : "127.0.0.1";
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(new ArrayBuffer(length));
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
}

/**
 * True when the platform exposes a user-verifying platform authenticator
 * (Windows Hello / Touch ID). Non-secure contexts and hosts without the API report false.
 */
export async function platformAuthenticatorAvailable(): Promise<boolean> {
    try {
        if (typeof PublicKeyCredential === "undefined") {
            return false;
        }
        const check = PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
        if (typeof check !== "function") {
            return false;
        }
        return (await check.call(PublicKeyCredential)) === true;
    } catch {
        return false;
    }
}

/** Label key for the system-verification button on this platform. */
export function biometricLabelKey(): "privacyUseHello" | "privacyUseTouchId" {
    const platform = typeof navigator !== "undefined" ? `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}` : "";
    return /mac|iphone|ipad|ipod/i.test(platform) ? "privacyUseTouchId" : "privacyUseHello";
}

/**
 * Registers a platform credential (`navigator.credentials.create`, `authenticatorAttachment:
 * "platform"`, `userVerification: "required"`). Returns null on cancel / failure / missing API
 * (the caller simply keeps the password-only flow).
 */
export async function createPlatformCredential(): Promise<PrivacyWebAuthnCredential | null> {
    try {
        if (typeof navigator === "undefined" || !navigator.credentials || typeof PublicKeyCredential === "undefined") {
            return null;
        }
        const rp = rpId();
        const credential = (await navigator.credentials.create({
            publicKey: {
                challenge: randomBytes(32),
                rp: { id: rp, name: "Daily Todo Kanban" },
                user: {
                    id: randomBytes(16),
                    name: "daily-todo-kanban",
                    displayName: "Daily Todo Kanban"
                },
                pubKeyCredParams: [
                    { type: "public-key", alg: -7 },
                    { type: "public-key", alg: -257 }
                ],
                authenticatorSelection: {
                    authenticatorAttachment: "platform",
                    userVerification: "required",
                    residentKey: "preferred"
                },
                timeout: 60_000,
                attestation: "none"
            }
        })) as PublicKeyCredential | null;
        if (credential === null) {
            return null;
        }
        const response = credential.response as AuthenticatorAttestationResponse;
        const publicKey =
            typeof response.getPublicKey === "function" ? response.getPublicKey() : null;
        return {
            credentialId: toBase64Url(new Uint8Array(credential.rawId)),
            publicKey: publicKey !== null ? toBase64Url(new Uint8Array(publicKey)) : "",
            rpId: rp,
            createdAt: new Date().toISOString()
        };
    } catch {
        return null;
    }
}

export type PlatformVerification =
    | { status: "ok" }
    /** The user cancelled or the system prompt was dismissed (NotAllowedError). */
    | { status: "cancelled" }
    /** The credential is unknown on this device / rpId rejected / API missing. */
    | { status: "stale" };

/**
 * Asks the platform authenticator to verify the user for the stored credential. On success the
 * session is unlocked by the caller; NotAllowedError maps to "cancelled" (prompt cancelled or
 * timed out); anything else (unknown credential, rejected rpId, missing API) maps to "stale".
 */
export async function verifyWithPlatformCredential(
    credential: PrivacyWebAuthnCredential
): Promise<PlatformVerification> {
    if (typeof navigator === "undefined" || !navigator.credentials || typeof PublicKeyCredential === "undefined") {
        return { status: "stale" };
    }
    try {
        const assertion = await navigator.credentials.get({
            publicKey: {
                challenge: randomBytes(32),
                rpId: credential.rpId !== "" ? credential.rpId : rpId(),
                allowCredentials: [
                    { type: "public-key", id: fromBase64Url(credential.credentialId) }
                ],
                userVerification: "required",
                timeout: 60_000
            }
        });
        return assertion !== null ? { status: "ok" } : { status: "cancelled" };
    } catch (error) {
        const name = error !== null && typeof error === "object" ? (error as { name?: unknown }).name : undefined;
        return name === "NotAllowedError" ? { status: "cancelled" } : { status: "stale" };
    }
}
