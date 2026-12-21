/**
 * Private tasks (spec 1.6.0 §3–§8): credential storage (`privacy.json`), the in-memory
 * unlock session with password-failure cooldown, and the display-side masking helpers.
 *
 * This is an interface-layer lock (plan A): task data is never encrypted — a locked
 * task's title / description are masked only in the views, logs are not loaded, and
 * exports / reminders are redacted. See §9 of the spec for the boundaries.
 *
 * All state here is in memory, except `privacy.json` which stores the PBKDF2 hash
 * (and optional WebAuthn credential) through the plugin's petal storage.
 */
import { get, writable } from "svelte/store";
import { batchSetBlockAttrs } from "@/api";
import type { PluginLike } from "@/model/settings";
import { saveSettings, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import { scheduleRefresh, taskState } from "@/stores/taskStore";

/** Plugin data file holding the privacy credential (spec §3.1). */
export const PRIVACY_FILE = "privacy.json";
/** PBKDF2-HMAC-SHA256 iteration count for new password records (spec §3.1 / §4.6). */
export const PRIVACY_PBKDF2_ITERATIONS = 600000;
/** Random salt length in bytes. */
export const PRIVACY_SALT_BYTES = 16;
/** Derived hash length in bytes (SHA-256). */
export const PRIVACY_HASH_BYTES = 32;
/** Minimum / maximum password length in Unicode code points (spec §4.2). */
export const PRIVACY_MIN_PASSWORD_LENGTH = 6;
export const PRIVACY_MAX_PASSWORD_LENGTH = 64;
/** Consecutive wrong passwords before the 30-second cooldown (spec §4.6). */
export const PRIVACY_MAX_FAILURES = 5;
export const PRIVACY_COOLDOWN_MS = 30_000;
/** Full-width asterisk used for title masking (spec §6.1). */
export const PRIVACY_MASK_CHAR = "＊";

// ---- Credential record ----

/** WebAuthn platform-authenticator credential (Windows Hello / Touch ID, spec §3.1). */
export interface PrivacyWebAuthnCredential {
    /** base64url credential id. */
    credentialId: string;
    /** base64url COSE public key. */
    publicKey: string;
    rpId: string;
    /** ISO timestamp. */
    createdAt: string;
}

/** Shape of `privacy.json` (spec §3.1). */
export interface PrivacyCredentialRecord {
    v: 1;
    algo: "PBKDF2-SHA256";
    iterations: number;
    /** base64 of the random salt bytes. */
    salt: string;
    /** base64 of the derived hash bytes. */
    hash: string;
    webauthn?: PrivacyWebAuthnCredential;
    /** ISO timestamp of the last write. */
    updatedAt: string;
}

export interface PrivacyPluginLike extends PluginLike {
    removeData?(name: string): Promise<any>;
}

let privacyStore: PrivacyPluginLike | null = null;

/** Registers the plugin instance used to read / write `privacy.json` (called once at startup). */
export function configurePrivacyStore(plugin: PrivacyPluginLike | null): void {
    privacyStore = plugin;
}

function requireStore(): PrivacyPluginLike {
    if (privacyStore === null) {
        throw new Error("Privacy store is not configured; call configurePrivacyStore() first");
    }
    return privacyStore;
}

// ---- base64 helpers ----

function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> | null {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
        return null;
    }
    try {
        const binary = atob(text);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index);
        }
        return bytes;
    } catch {
        return null;
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeWebAuthnCredential(raw: unknown): PrivacyWebAuthnCredential | null {
    if (!isPlainObject(raw)) {
        return null;
    }
    const { credentialId, publicKey, rpId, createdAt } = raw;
    if (
        typeof credentialId !== "string" ||
        credentialId === "" ||
        typeof publicKey !== "string" ||
        publicKey === "" ||
        typeof rpId !== "string" ||
        rpId === "" ||
        typeof createdAt !== "string"
    ) {
        return null;
    }
    return { credentialId, publicKey, rpId, createdAt };
}

/**
 * Validates parsed `privacy.json` data. Returns null for anything that is not a complete
 * v1 PBKDF2-SHA256 record with a 16-byte salt and a 32-byte hash; invalid optional
 * `webauthn` data is dropped (password unlock still works).
 */
export function normalizePrivacyRecord(raw: unknown): PrivacyCredentialRecord | null {
    if (!isPlainObject(raw)) {
        return null;
    }
    if (raw.v !== 1 || raw.algo !== "PBKDF2-SHA256") {
        return null;
    }
    const iterations = raw.iterations;
    if (typeof iterations !== "number" || !Number.isInteger(iterations) || iterations < 1) {
        return null;
    }
    if (typeof raw.salt !== "string" || typeof raw.hash !== "string") {
        return null;
    }
    const salt = base64ToBytes(raw.salt);
    const hash = base64ToBytes(raw.hash);
    if (salt === null || salt.length !== PRIVACY_SALT_BYTES) {
        return null;
    }
    if (hash === null || hash.length !== PRIVACY_HASH_BYTES) {
        return null;
    }
    const record: PrivacyCredentialRecord = {
        v: 1,
        algo: "PBKDF2-SHA256",
        iterations,
        salt: raw.salt,
        hash: raw.hash,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : ""
    };
    const webauthn = normalizeWebAuthnCredential(raw.webauthn);
    if (webauthn !== null) {
        record.webauthn = webauthn;
    }
    return record;
}

// ---- Password hashing (WebCrypto PBKDF2-SHA256) ----

function subtleCrypto(): SubtleCrypto {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
        throw new Error("WebCrypto is not available");
    }
    return subtle;
}

/** Derives the PBKDF2-SHA256 hash (32 bytes) for `password` and `salt`. */
export async function derivePrivacyHash(
    password: string,
    salt: Uint8Array<ArrayBuffer>,
    iterations: number = PRIVACY_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
    const subtle = subtleCrypto();
    const key = await subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const bits = await subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations },
        key,
        PRIVACY_HASH_BYTES * 8
    );
    return new Uint8Array(bits);
}

/** Compares two byte arrays without an early exit (same length is required). */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length) {
        return false;
    }
    let diff = 0;
    for (let index = 0; index < left.length; index += 1) {
        diff |= left[index] ^ right[index];
    }
    return diff === 0;
}

export interface CreatePrivacyRecordOptions {
    iterations?: number;
    now?: Date;
}

/** Creates a fresh password record: random 16-byte salt + PBKDF2-SHA256 hash (base64). */
export async function createPrivacyRecord(
    password: string,
    options: CreatePrivacyRecordOptions = {}
): Promise<PrivacyCredentialRecord> {
    const iterations = options.iterations ?? PRIVACY_PBKDF2_ITERATIONS;
    const salt = new Uint8Array(PRIVACY_SALT_BYTES);
    globalThis.crypto.getRandomValues(salt);
    const hash = await derivePrivacyHash(password, salt, iterations);
    return {
        v: 1,
        algo: "PBKDF2-SHA256",
        iterations,
        salt: bytesToBase64(salt),
        hash: bytesToBase64(hash),
        updatedAt: (options.now ?? new Date()).toISOString()
    };
}

/** Re-derives the hash from the record's salt / iterations and compares it in constant time. */
export async function verifyPrivacyRecord(
    record: PrivacyCredentialRecord,
    password: string
): Promise<boolean> {
    const salt = base64ToBytes(record.salt);
    const expected = base64ToBytes(record.hash);
    if (salt === null || expected === null) {
        return false;
    }
    const actual = await derivePrivacyHash(password, salt, record.iterations);
    return constantTimeEqual(actual, expected);
}

/** Password rule for a new password (spec §4.2): ≥ 6 and ≤ 64 code points, not all whitespace. */
export function validatePrivacyPassword(
    password: string,
    confirm: string
): "tooShort" | "mismatch" | null {
    const length = Array.from(password).length;
    if (
        length < PRIVACY_MIN_PASSWORD_LENGTH ||
        length > PRIVACY_MAX_PASSWORD_LENGTH ||
        password.trim() === ""
    ) {
        return "tooShort";
    }
    if (password !== confirm) {
        return "mismatch";
    }
    return null;
}

// ---- privacy.json persistence ----

/** Reads `privacy.json` through the configured store; null when missing or invalid. */
export async function readPrivacyRecord(): Promise<PrivacyCredentialRecord | null> {
    const raw = await requireStore().loadData(PRIVACY_FILE);
    return normalizePrivacyRecord(raw);
}

/** Replaces `privacy.json` with `record`. */
export async function writePrivacyRecord(record: PrivacyCredentialRecord): Promise<void> {
    await requireStore().saveData(PRIVACY_FILE, record);
}

/** Deletes `privacy.json` (password and WebAuthn credential). */
export async function removePrivacyRecord(): Promise<void> {
    const store = requireStore();
    if (typeof store.removeData === "function") {
        await store.removeData(PRIVACY_FILE);
    } else {
        await store.saveData(PRIVACY_FILE, "");
    }
}

/** Creates and persists a new password record (enabling private tasks for the first time). */
export async function setPrivacyPassword(
    password: string,
    options: CreatePrivacyRecordOptions = {}
): Promise<PrivacyCredentialRecord> {
    const record = await createPrivacyRecord(password, options);
    await writePrivacyRecord(record);
    return record;
}

/** True when `password` matches the stored record; false when it does not or no record exists. */
export async function verifyPrivacyPassword(password: string): Promise<boolean> {
    const record = await readPrivacyRecord();
    if (record === null) {
        return false;
    }
    return verifyPrivacyRecord(record, password);
}

/**
 * Changes the password after verifying `current`: false when the current password is wrong
 * (record untouched); otherwise writes a new salt / hash and keeps any WebAuthn credential
 * and the unlock session state.
 */
export async function changePrivacyPassword(
    current: string,
    next: string,
    options: CreatePrivacyRecordOptions = {}
): Promise<boolean> {
    const record = await readPrivacyRecord();
    if (record === null || !(await verifyPrivacyRecord(record, current))) {
        return false;
    }
    const updated = await createPrivacyRecord(next, options);
    if (record.webauthn !== undefined) {
        updated.webauthn = record.webauthn;
    }
    await writePrivacyRecord(updated);
    return true;
}

/** True when the stored record exists and carries a WebAuthn credential. */
export async function hasPrivacyWebAuthn(): Promise<boolean> {
    const record = await readPrivacyRecord();
    return record?.webauthn !== undefined;
}

/** Stores the WebAuthn credential on the existing record; false when no password record exists. */
export async function savePrivacyWebAuthn(
    credential: PrivacyWebAuthnCredential
): Promise<boolean> {
    const record = await readPrivacyRecord();
    if (record === null) {
        return false;
    }
    const next: PrivacyCredentialRecord = {
        ...record,
        webauthn: credential,
        updatedAt: new Date().toISOString()
    };
    await writePrivacyRecord(next);
    return true;
}

/** Removes the WebAuthn credential from the record (the password is kept). */
export async function removePrivacyWebAuthn(): Promise<boolean> {
    const record = await readPrivacyRecord();
    if (record === null || record.webauthn === undefined) {
        return false;
    }
    const { webauthn: _dropped, ...rest } = record;
    await writePrivacyRecord({ ...rest, updatedAt: new Date().toISOString() });
    return true;
}

/**
 * Forgets the password and every private mark (spec §4.5 reset): deletes `privacy.json`,
 * clears `custom-todo-private` on every task id in one batch call and locks + resets the
 * session. Task data is untouched. The caller persists `settings.privacyEnabled = false`.
 */
export async function resetPrivacy(taskIds: string[]): Promise<void> {
    await removePrivacyRecord();
    if (taskIds.length > 0) {
        await batchSetBlockAttrs(
            taskIds.map((id) => ({ id, attrs: { "custom-todo-private": null } }))
        );
    }
    resetPrivacySession();
}

/**
 * Full reset from the unlock dialog (spec §4.5): `resetPrivacy` plus the master switch persisted as
 * `privacyEnabled = false`, the `private` field dropped from the in-memory tasks right away and a
 * delayed refresh scheduled to reconcile with the SQL index (the attribute writes lag ~1.5–3 s).
 */
export async function resetPrivacyAndDisable(taskIds: string[]): Promise<void> {
    await resetPrivacy(taskIds);
    const store = requireStore();
    const next = { ...get(settingsStore), privacyEnabled: false };
    await saveSettings(store, next);
    settingsStore.set(next);
    taskState.update((state) => ({
        ...state,
        tasks: state.tasks.map((task) => {
            if (task.private !== true) {
                return task;
            }
            const { private: _dropped, ...rest } = task;
            return rest;
        })
    }));
    if (next.dailyNoteNotebook !== "") {
        scheduleRefresh(next.dailyNoteNotebook, 3500);
    }
}

// ---- Unlock session (in memory only; never persisted) ----

export interface PrivacySessionState {
    /** Session-wide unlock (spec §7.3); lost on panel unmount / reload / workspace switch. */
    unlocked: boolean;
    /** Consecutive password failures in the current streak (never persisted). */
    failures: number;
    /** Epoch ms until which password attempts are disabled after 5 failures; 0 when none. */
    cooldownUntil: number;
}

export const privacySession = writable<PrivacySessionState>({
    unlocked: false,
    failures: 0,
    cooldownUntil: 0
});

/** Marks the whole session unlocked and clears the failure streak + cooldown. */
export function unlockPrivacySession(): void {
    privacySession.set({ unlocked: true, failures: 0, cooldownUntil: 0 });
}

/** Locks everything again immediately (the failure streak is kept for the session). */
export function lockPrivacySession(): void {
    privacySession.update((state) => ({ ...state, unlocked: false }));
}

/** Locks and clears the failure streak + cooldown (password reset, spec §4.5). */
export function resetPrivacySession(): void {
    privacySession.set({ unlocked: false, failures: 0, cooldownUntil: 0 });
}

/** Clears the failure streak + cooldown without touching the unlock flag (successful password change). */
export function clearPrivacyFailures(): void {
    privacySession.update((state) => ({ ...state, failures: 0, cooldownUntil: 0 }));
}

/**
 * Records one wrong password. The 5th consecutive failure starts a 30-second cooldown;
 * once a cooldown has expired the streak starts over.
 */
export function notePrivacyFailure(now: number = Date.now()): void {
    privacySession.update((state) => {
        let failures = state.failures;
        let cooldownUntil = state.cooldownUntil;
        if (cooldownUntil !== 0 && now >= cooldownUntil) {
            failures = 0;
            cooldownUntil = 0;
        }
        failures += 1;
        if (failures >= PRIVACY_MAX_FAILURES) {
            failures = 0;
            cooldownUntil = now + PRIVACY_COOLDOWN_MS;
        }
        return { ...state, failures, cooldownUntil };
    });
}

/** Milliseconds left on the unlock cooldown (0 when attempts are allowed). */
export function privacyCooldownRemaining(now: number = Date.now()): number {
    const state = get(privacySession);
    return state.cooldownUntil > now ? state.cooldownUntil - now : 0;
}

// ---- Locking and masking (spec §3.2 / §6.1 / §6.2) ----

/** `locked(task) = privacyEnabled && task.private === true && !unlocked`. */
export function isTaskLocked(task: Task, privacyEnabled: boolean, unlocked: boolean): boolean {
    return privacyEnabled && task.private === true && !unlocked;
}

/** Store-reading `locked(task)` used outside reactive component derivations. */
export function locked(task: Task): boolean {
    return isTaskLocked(task, get(settingsStore).privacyEnabled, get(privacySession).unlocked);
}

/**
 * Title masking (spec §6.1). Counts Unicode code points (`Array.from`):
 * n = 0 → ""; n = 1 → "＊"; n = 2 → "＊＊";
 * n = 3 → first 1 + "＊" + last 1; n = 4 → first 1 + "＊＊" + last 1;
 * n ≥ 5 → first 2 + "＊＊＊" + last 2 (the middle is always 3 asterisks, never the length).
 * Pure: the input is never modified. The mapping is not injective by design.
 */
export function maskTitle(title: string): string {
    const chars = Array.from(title);
    const n = chars.length;
    if (n === 0) {
        return "";
    }
    if (n === 1) {
        return PRIVACY_MASK_CHAR;
    }
    if (n === 2) {
        return PRIVACY_MASK_CHAR.repeat(2);
    }
    if (n === 3) {
        return chars[0] + PRIVACY_MASK_CHAR + chars[2];
    }
    if (n === 4) {
        return chars[0] + PRIVACY_MASK_CHAR.repeat(2) + chars[3];
    }
    return chars.slice(0, 2).join("") + PRIVACY_MASK_CHAR.repeat(3) + chars.slice(-2).join("");
}

/**
 * Masked view of one locked task: the title becomes `maskTitle(title)` and the description
 * becomes an empty string so the real text never enters component props / the DOM (§3.2).
 */
export function maskTask(task: Task): Task {
    return { ...task, title: maskTitle(task.title), description: "" };
}

/**
 * Display / search source: locked private tasks are replaced by their masked view when
 * `privacyEnabled && !unlocked`; every other task is passed through unchanged. Internal
 * title-based matching (just-done / undo) keeps using the original task list.
 */
export function maskLockedTasks(
    tasks: Task[],
    privacyEnabled: boolean = get(settingsStore).privacyEnabled,
    unlocked: boolean = get(privacySession).unlocked
): Task[] {
    if (!privacyEnabled || unlocked) {
        return tasks;
    }
    return tasks.map((task) => (isTaskLocked(task, privacyEnabled, unlocked) ? maskTask(task) : task));
}
