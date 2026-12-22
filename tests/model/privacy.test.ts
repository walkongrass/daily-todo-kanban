import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { configureApi } from "@/api";
import {
    PRIVACY_COOLDOWN_MS,
    PRIVACY_FILE,
    PRIVACY_MASK_CHAR,
    PRIVACY_MAX_FAILURES,
    PRIVACY_PBKDF2_ITERATIONS,
    PRIVACY_SALT_BYTES,
    PRIVACY_HASH_BYTES,
    PRIVACY_SYSTEM_VERIFY_MARKER,
    changePrivacyPassword,
    configurePrivacyStore,
    constantTimeEqual,
    createPrivacyRecord,
    isTaskLocked,
    lockPrivacySession,
    locked,
    maskLockedTasks,
    maskTask,
    maskTitle,
    normalizePrivacyRecord,
    notePrivacyFailure,
    privacyCooldownRemaining,
    privacySession,
    readPrivacyRecord,
    readSystemVerifyBindingState,
    removePrivacyRecord,
    removePrivacySystemVerify,
    resetPrivacy,
    resetPrivacySession,
    savePrivacySystemVerify,
    setPrivacyPassword,
    systemVerifyBindingStateOf,
    unlockPrivacySession,
    validatePrivacyPassword,
    verifyPrivacyPassword,
    verifyPrivacyRecord,
    type PrivacyCredentialRecord,
    type PrivacyPluginLike
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore, type Settings } from "@/model/settings";
import type { Task } from "@/model/tasks";

// Fast KDF parameters for tests; the production defaults are asserted separately.
const FAST_ITERATIONS = 1000;

function makeTask(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "去医院复查报告",
        start: "2026-12-21",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-21 10:00",
        docId: "d1",
        docDate: "2026-12-21",
        logCount: 2,
        marker: " ",
        progress: 40,
        description: "检查甲状腺，空腹",
        ...overrides
    };
}

class FakePrivacyPlugin implements PrivacyPluginLike {
    readonly files = new Map<string, any>();
    readonly calls: { op: "load" | "save" | "remove"; name: string }[] = [];
    removed = 0;

    async loadData(name: string): Promise<any> {
        this.calls.push({ op: "load", name });
        return this.files.has(name) ? JSON.parse(JSON.stringify(this.files.get(name))) : "";
    }

    async saveData(name: string, data: any): Promise<any> {
        this.calls.push({ op: "save", name });
        this.files.set(name, JSON.parse(JSON.stringify(data)));
        return { code: 0 };
    }

    async removeData(name: string): Promise<any> {
        this.calls.push({ op: "remove", name });
        this.removed += 1;
        this.files.delete(name);
        return { code: 0 };
    }
}

interface FakeSafeStorage {
    available: boolean;
    failEncrypt: boolean;
    failDecrypt: boolean;
}

/** Installs a fake `@electron/remote` safeStorage on window.require (reversible `enc:` prefix). */
function installFakeSafeStorage(overrides: Partial<FakeSafeStorage> = {}): FakeSafeStorage {
    const state: FakeSafeStorage = { available: true, failEncrypt: false, failDecrypt: false, ...overrides };
    const safeStorage = {
        isEncryptionAvailable: () => state.available,
        encryptString: (plain: string) => {
            if (state.failEncrypt) {
                throw new Error("safeStorage encrypt failed");
            }
            return Buffer.from(`enc:${plain}`, "utf8");
        },
        decryptString: (payload: Uint8Array) => {
            if (state.failDecrypt) {
                throw new Error("safeStorage decrypt failed");
            }
            const text = Buffer.from(payload).toString("utf8");
            if (!text.startsWith("enc:")) {
                throw new Error("unexpected ciphertext");
            }
            return text.slice(4);
        }
    };
    (window as any).require = (moduleName: string) =>
        moduleName === "@electron/remote" ? { safeStorage } : undefined;
    return state;
}

let plugin: FakePrivacyPlugin;

beforeEach(() => {
    plugin = new FakePrivacyPlugin();
    configurePrivacyStore(plugin);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
});

afterEach(() => {
    configurePrivacyStore(null);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
    delete (window as any).require;
});

describe("maskTitle (spec §6.1, AC-34)", () => {
    it("uses the full-width asterisk U+FF0A", () => {
        expect(PRIVACY_MASK_CHAR).toBe("＊");
        expect(maskTitle("买猫粮")).toBe("买＊粮");
    });

    it.each([
        ["", ""],
        ["甲", "＊"],
        ["猫粮", "＊＊"],
        ["买猫粮", "买＊粮"],
        ["预约体检", "预＊＊检"],
        ["去医院复查报告", "去医＊＊＊报告"],
        ["Q4 汇报", "Q4＊＊＊汇报"],
        ["给老婆挑生日礼物", "给老＊＊＊礼物"],
        ["咨询律师：合同条款", "咨询＊＊＊条款"],
        ["😀😀😀", "😀＊😀"],
        ["a", "＊"],
        ["ab", "＊＊"],
        ["abc", "a＊c"],
        ["abcd", "a＊＊d"],
        ["abcde", "ab＊＊＊de"],
        ["abcdefghijklmnopqrstuvwxyz", "ab＊＊＊yz"]
    ])("masks %j as %j", (input, expected) => {
        expect(maskTitle(input)).toBe(expected);
    });

    it("applies the code-point rule to whitespace-only titles without throwing", () => {
        // n = 1 → one asterisk, no whitespace kept.
        expect(maskTitle(" ")).toBe("＊");
        // n = 3 → first space + asterisk + last space.
        expect(maskTitle("   ")).toBe(" ＊ ");
    });

    it("does not mutate its input and is deterministic", () => {
        const title = "去医院复查报告";
        expect(maskTitle(title)).toBe(maskTitle(title));
        expect(title).toBe("去医院复查报告");
    });

    it("is not injective (two different titles can mask to the same string)", () => {
        expect(maskTitle("去医院复查报告")).toBe(maskTitle("去医院体检报告"));
    });
});

describe("validatePrivacyPassword (spec §4.2)", () => {
    it("accepts 6..64 code points that are not all whitespace", () => {
        expect(validatePrivacyPassword("123456", "123456")).toBeNull();
        expect(validatePrivacyPassword("abcdef", "abcdef")).toBeNull();
        expect(validatePrivacyPassword("   ab1", "   ab1")).toBeNull();
        expect(validatePrivacyPassword("密".repeat(6), "密".repeat(6))).toBeNull();
    });

    it("rejects short, blank, over-long and mismatched passwords", () => {
        expect(validatePrivacyPassword("12345", "12345")).toBe("tooShort");
        expect(validatePrivacyPassword("", "")).toBe("tooShort");
        expect(validatePrivacyPassword("      ", "      ")).toBe("tooShort");
        expect(validatePrivacyPassword("x".repeat(65), "x".repeat(65))).toBe("tooShort");
        expect(validatePrivacyPassword("123456", "123457")).toBe("mismatch");
    });
});

describe("password records and PBKDF2 (spec §3.1 / §4.6)", () => {
    it("exposes the production defaults", () => {
        expect(PRIVACY_FILE).toBe("privacy.json");
        expect(PRIVACY_PBKDF2_ITERATIONS).toBe(600000);
        expect(PRIVACY_SALT_BYTES).toBe(16);
        expect(PRIVACY_HASH_BYTES).toBe(32);
        expect(PRIVACY_MAX_FAILURES).toBe(5);
        expect(PRIVACY_COOLDOWN_MS).toBe(30000);
    });

    it("creates a v1 PBKDF2-SHA256 record with a 16-byte salt and 32-byte hash", async () => {
        const record = await createPrivacyRecord("secret1", { iterations: FAST_ITERATIONS });
        expect(record.v).toBe(1);
        expect(record.algo).toBe("PBKDF2-SHA256");
        expect(record.iterations).toBe(FAST_ITERATIONS);
        expect(atob(record.salt)).toHaveLength(16);
        expect(atob(record.hash)).toHaveLength(32);
        expect(typeof record.updatedAt).toBe("string");
        expect(record.systemVerify).toBeUndefined();
        // Two records for the same password use different salts → different hashes.
        const other = await createPrivacyRecord("secret1", { iterations: FAST_ITERATIONS });
        expect(other.salt).not.toBe(record.salt);
        expect(other.hash).not.toBe(record.hash);
    });

    it("creates a record with the production iteration count by default", async () => {
        const record = await createPrivacyRecord("secret1");
        expect(record.iterations).toBe(600000);
    });

    it("verifies the right password and rejects a wrong one", async () => {
        const record = await createPrivacyRecord("secret1", { iterations: FAST_ITERATIONS });
        await expect(verifyPrivacyRecord(record, "secret1")).resolves.toBe(true);
        await expect(verifyPrivacyRecord(record, "secret2")).resolves.toBe(false);
        await expect(verifyPrivacyRecord(record, "")).resolves.toBe(false);
        await expect(verifyPrivacyRecord(record, "secret1 ")).resolves.toBe(false);
    });

    it("compares byte arrays in constant time (length mismatch is false)", () => {
        expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
        expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
        expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
        expect(constantTimeEqual(new Uint8Array(), new Uint8Array())).toBe(true);
    });
});

describe("normalizePrivacyRecord", () => {
    async function validRecord(): Promise<PrivacyCredentialRecord> {
        return createPrivacyRecord("secret1", { iterations: FAST_ITERATIONS });
    }

    it("accepts a complete v1 record", async () => {
        const record = await validRecord();
        expect(normalizePrivacyRecord(record)).toEqual(record);
    });

    it("ignores the legacy webauthn field from 1.6.0 records (compat read, not kept)", async () => {
        const record = await validRecord();
        const legacy = {
            credentialId: "cred-1",
            publicKey: "cose-key",
            rpId: "127.0.0.1",
            createdAt: "2026-12-21T10:00:00.000Z"
        };
        const normalized = normalizePrivacyRecord({ ...record, webauthn: legacy });
        expect(normalized).toEqual(record);
        expect(Object.prototype.hasOwnProperty.call(normalized, "webauthn")).toBe(false);
        expect(normalizePrivacyRecord({ ...record, webauthn: { credentialId: 1 } })).toEqual(record);
        expect(normalizePrivacyRecord({ ...record, webauthn: "junk" })).toEqual(record);
    });

    it("keeps a valid systemVerify binding and drops malformed ones", async () => {
        const record = await validRecord();
        const systemVerify = { encrypted: "ciphertext==", updatedAt: "2026-12-22T02:00:00.000Z" };
        expect(normalizePrivacyRecord({ ...record, systemVerify })).toEqual({ ...record, systemVerify });
        // Missing updatedAt is tolerated; the ciphertext is what matters.
        expect(
            normalizePrivacyRecord({ ...record, systemVerify: { encrypted: "ciphertext==" } })
        ).toEqual({ ...record, systemVerify: { encrypted: "ciphertext==", updatedAt: "" } });
        for (const bad of [
            null,
            "junk",
            { encrypted: "" },
            { encrypted: 1 },
            { updatedAt: "2026-12-22T02:00:00.000Z" }
        ]) {
            expect(normalizePrivacyRecord({ ...record, systemVerify: bad })).toEqual(record);
        }
    });

    it("rejects missing, malformed or truncated records", async () => {
        const record = await validRecord();
        for (const raw of [
            undefined,
            null,
            "",
            "privacy",
            [],
            { ...record, v: 2 },
            { ...record, algo: "PBKDF2-SHA512" },
            { ...record, iterations: 0 },
            { ...record, iterations: 1.5 },
            { ...record, iterations: "600000" },
            { ...record, salt: "not base64!" },
            { ...record, salt: btoa("short") },
            { ...record, hash: btoa("too short") },
            { ...record, hash: undefined }
        ]) {
            expect(normalizePrivacyRecord(raw)).toBeNull();
        }
    });
});

describe("privacy.json persistence", () => {
    it("reads null when the file is missing (loadData returns an empty string)", async () => {
        await expect(readPrivacyRecord()).resolves.toBeNull();
        await expect(readSystemVerifyBindingState()).resolves.toBe("none");
    });

    it("setPrivacyPassword writes privacy.json; verifyPrivacyPassword checks it", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        expect(plugin.files.has("privacy.json")).toBe(true);
        const stored = plugin.files.get("privacy.json");
        expect(stored.algo).toBe("PBKDF2-SHA256");
        expect(stored.iterations).toBe(FAST_ITERATIONS);
        expect(await verifyPrivacyPassword("secret1")).toBe(true);
        expect(await verifyPrivacyPassword("nope")).toBe(false);
    });

    it("returns false when no record exists", async () => {
        await expect(verifyPrivacyPassword("secret1")).resolves.toBe(false);
        await expect(changePrivacyPassword("secret1", "secret2")).resolves.toBe(false);
    });

    it("changePrivacyPassword rejects a wrong current password without touching the record", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        const before = plugin.files.get("privacy.json");
        await expect(
            changePrivacyPassword("wrong", "secret2", { iterations: FAST_ITERATIONS })
        ).resolves.toBe(false);
        expect(plugin.files.get("privacy.json")).toEqual(before);
    });

    it("changePrivacyPassword rewrites salt/hash, keeps the systemVerify binding and clears the old password", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        installFakeSafeStorage();
        await expect(savePrivacySystemVerify()).resolves.toBe(true);
        const before = plugin.files.get("privacy.json");
        expect(before.systemVerify).toBeDefined();
        await expect(
            changePrivacyPassword("secret1", "secret2", { iterations: FAST_ITERATIONS })
        ).resolves.toBe(true);
        const after = plugin.files.get("privacy.json");
        expect(after.hash).not.toBe(before.hash);
        expect(after.salt).not.toBe(before.salt);
        expect(after.systemVerify).toEqual(before.systemVerify);
        expect(await verifyPrivacyPassword("secret1")).toBe(false);
        expect(await verifyPrivacyPassword("secret2")).toBe(true);
    });

    it("savePrivacySystemVerify encrypts the marker with safeStorage and does not keep legacy webauthn", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        // A 1.6.0 record carrying a webauthn credential is rewritten without it.
        plugin.files.set("privacy.json", {
            ...plugin.files.get("privacy.json"),
            webauthn: { credentialId: "cred-1", publicKey: "cose", rpId: "127.0.0.1", createdAt: "x" }
        });
        expect(PRIVACY_SYSTEM_VERIFY_MARKER).toBe("daily-todo-kanban:system-verify:v1");
        installFakeSafeStorage();

        await expect(savePrivacySystemVerify()).resolves.toBe(true);
        const stored = plugin.files.get("privacy.json");
        expect(stored.webauthn).toBeUndefined();
        expect(typeof stored.systemVerify.encrypted).toBe("string");
        expect(typeof stored.systemVerify.updatedAt).toBe("string");
        // The stored ciphertext is the base64 of the safeStorage output (not the plaintext marker).
        expect(stored.systemVerify.encrypted).not.toContain(PRIVACY_SYSTEM_VERIFY_MARKER);
        expect(Buffer.from(stored.systemVerify.encrypted, "base64").toString("utf8")).toBe(
            `enc:${PRIVACY_SYSTEM_VERIFY_MARKER}`
        );
        await expect(readSystemVerifyBindingState()).resolves.toBe("active");
        expect(systemVerifyBindingStateOf(await readPrivacyRecord())).toBe("active");
        // The password still works alongside the binding.
        expect(await verifyPrivacyPassword("secret1")).toBe(true);
    });

    it("reports stale when the binding cannot be decrypted or the plaintext does not match", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        installFakeSafeStorage();

        // Tampered / foreign ciphertext (another device, another user, a restored backup).
        plugin.files.set("privacy.json", {
            ...plugin.files.get("privacy.json"),
            systemVerify: { encrypted: Buffer.from("garbage").toString("base64"), updatedAt: "x" }
        });
        await expect(readSystemVerifyBindingState()).resolves.toBe("stale");

        // Decrypts, but to a different constant.
        plugin.files.set("privacy.json", {
            ...plugin.files.get("privacy.json"),
            systemVerify: {
                encrypted: Buffer.from(`enc:${PRIVACY_SYSTEM_VERIFY_MARKER}-other`, "utf8").toString("base64"),
                updatedAt: "x"
            }
        });
        await expect(readSystemVerifyBindingState()).resolves.toBe("stale");

        // A valid binding reads as active, then turns stale when safeStorage is unavailable or absent.
        plugin.files.set("privacy.json", {
            ...plugin.files.get("privacy.json"),
            systemVerify: {
                encrypted: Buffer.from(`enc:${PRIVACY_SYSTEM_VERIFY_MARKER}`, "utf8").toString("base64"),
                updatedAt: "x"
            }
        });
        await expect(readSystemVerifyBindingState()).resolves.toBe("active");
        installFakeSafeStorage({ available: false });
        await expect(readSystemVerifyBindingState()).resolves.toBe("stale");
        delete (window as any).require;
        await expect(readSystemVerifyBindingState()).resolves.toBe("stale");
    });

    it("savePrivacySystemVerify fails without touching the record when safeStorage is unavailable", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        const before = plugin.files.get("privacy.json");

        delete (window as any).require;
        await expect(savePrivacySystemVerify()).resolves.toBe(false);
        expect(plugin.files.get("privacy.json")).toEqual(before);

        installFakeSafeStorage({ available: false });
        await expect(savePrivacySystemVerify()).resolves.toBe(false);
        expect(plugin.files.get("privacy.json")).toEqual(before);

        installFakeSafeStorage({ failEncrypt: true });
        await expect(savePrivacySystemVerify()).resolves.toBe(false);
        expect(plugin.files.get("privacy.json")).toEqual(before);

        // Without a password record there is nothing to attach the binding to.
        plugin.files.clear();
        installFakeSafeStorage();
        await expect(savePrivacySystemVerify()).resolves.toBe(false);
    });

    it("savePrivacySystemVerify overwrites a stale binding with a fresh encrypted marker", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        plugin.files.set("privacy.json", {
            ...plugin.files.get("privacy.json"),
            systemVerify: { encrypted: Buffer.from("garbage").toString("base64"), updatedAt: "old" }
        });
        installFakeSafeStorage();
        await expect(readSystemVerifyBindingState()).resolves.toBe("stale");

        await expect(savePrivacySystemVerify()).resolves.toBe(true);
        await expect(readSystemVerifyBindingState()).resolves.toBe("active");
        expect(plugin.files.get("privacy.json").systemVerify.updatedAt).not.toBe("old");
    });

    it("removePrivacySystemVerify removes the binding while keeping the password", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        installFakeSafeStorage();
        await expect(removePrivacySystemVerify()).resolves.toBe(false);
        await expect(savePrivacySystemVerify()).resolves.toBe(true);
        await expect(readSystemVerifyBindingState()).resolves.toBe("active");

        await expect(removePrivacySystemVerify()).resolves.toBe(true);
        expect(plugin.files.get("privacy.json").systemVerify).toBeUndefined();
        await expect(readSystemVerifyBindingState()).resolves.toBe("none");
        expect(await verifyPrivacyPassword("secret1")).toBe(true);
        await expect(removePrivacySystemVerify()).resolves.toBe(false);
    });

    it("removePrivacyRecord deletes privacy.json through removeData", async () => {
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        await removePrivacyRecord();
        expect(plugin.removed).toBe(1);
        expect(plugin.files.has("privacy.json")).toBe(false);
        await expect(readPrivacyRecord()).resolves.toBeNull();
    });

    it("removePrivacyRecord falls back to an empty saveData when removeData is unavailable", async () => {
        const fallback: PrivacyPluginLike & { files: Map<string, any> } = {
            files: new Map(),
            async loadData(name: string) {
                return (this as any).files.get(name) ?? "";
            },
            async saveData(name: string, data: any) {
                (this as any).files.set(name, data);
                return { code: 0 };
            }
        };
        configurePrivacyStore(fallback);
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        await removePrivacyRecord();
        await expect(fallback.loadData("privacy.json")).resolves.toBe("");
        await expect(readPrivacyRecord()).resolves.toBeNull();
    });
});

describe("unlock session and cooldown (spec §4.6 / §7.3)", () => {
    it("starts locked with no failures", () => {
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
    });

    it("unlock / lock toggle the session flag; unlock clears the failure streak", () => {
        notePrivacyFailure(1000);
        notePrivacyFailure(1001);
        expect(get(privacySession).failures).toBe(2);
        unlockPrivacySession();
        expect(get(privacySession)).toEqual({ unlocked: true, failures: 0, cooldownUntil: 0 });
        lockPrivacySession();
        expect(get(privacySession).unlocked).toBe(false);
        expect(privacyCooldownRemaining()).toBe(0);
    });

    it("disables attempts for 30 seconds after 5 consecutive failures", () => {
        const start = 100_000;
        for (let index = 0; index < 4; index += 1) {
            notePrivacyFailure(start + index);
        }
        expect(privacyCooldownRemaining(start + 10)).toBe(0);
        notePrivacyFailure(start + 10);
        expect(get(privacySession).cooldownUntil).toBe(start + 10 + PRIVACY_COOLDOWN_MS);
        expect(get(privacySession).failures).toBe(0);
        expect(privacyCooldownRemaining(start + 10)).toBe(30000);
        expect(privacyCooldownRemaining(start + 10 + 29_999)).toBe(1);
        expect(privacyCooldownRemaining(start + 10 + 30_000)).toBe(0);
    });

    it("starts a fresh streak after the cooldown expires", () => {
        const start = 100_000;
        for (let index = 0; index < 5; index += 1) {
            notePrivacyFailure(start);
        }
        const afterCooldown = start + PRIVACY_COOLDOWN_MS + 1;
        notePrivacyFailure(afterCooldown);
        expect(get(privacySession).failures).toBe(1);
        expect(privacyCooldownRemaining(afterCooldown)).toBe(0);
    });

    it("resetPrivacySession locks and clears failures and cooldown", () => {
        unlockPrivacySession();
        for (let index = 0; index < 5; index += 1) {
            notePrivacyFailure(1000);
        }
        resetPrivacySession();
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
    });
});

describe("locked / maskTask / maskLockedTasks (spec §3.2 / §6.1)", () => {
    function enable(on: boolean): void {
        settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: on } as Settings);
    }

    it("locked(task) = privacyEnabled && task.private === true && !unlocked", () => {
        const priv = makeTask({ private: true });
        const open = makeTask();
        enable(false);
        expect(locked(priv)).toBe(false);
        enable(true);
        expect(locked(priv)).toBe(true);
        expect(locked(open)).toBe(false);
        unlockPrivacySession();
        expect(locked(priv)).toBe(false);
        expect(isTaskLocked(priv, true, false)).toBe(true);
        expect(isTaskLocked({ ...priv, private: false }, true, false)).toBe(false);
    });

    it("maskTask masks the title and empties the description", () => {
        const task = makeTask({ private: true });
        const masked = maskTask(task);
        expect(masked.title).toBe("去医＊＊＊报告");
        expect(masked.description).toBe("");
        // Everything else (status, dates, progress, ids) is carried through for the skeleton.
        expect(masked.id).toBe(task.id);
        expect(masked.start).toBe(task.start);
        expect(masked.end).toBe(task.end);
        expect(masked.status).toBe(task.status);
        expect(masked.priority).toBe(task.priority);
        expect(masked.progress).toBe(task.progress);
        // The source task is untouched.
        expect(task.title).toBe("去医院复查报告");
        expect(task.description).toBe("检查甲状腺，空腹");
    });

    it("maskLockedTasks masks only locked private tasks", () => {
        enable(true);
        const priv = makeTask({ id: "p", private: true });
        const open = makeTask({ id: "o", title: "公开任务" });
        const masked = maskLockedTasks([priv, open], true, false);
        expect(masked[0].title).toBe("去医＊＊＊报告");
        expect(masked[0].description).toBe("");
        expect(masked[1]).toBe(open);
        // Unlocked session → nothing masked.
        expect(maskLockedTasks([priv, open], true, true)).toEqual([priv, open]);
        // Master switch off → nothing masked.
        expect(maskLockedTasks([priv, open], false, false)).toEqual([priv, open]);
    });
});

describe("resetPrivacy (spec §4.5)", () => {
    it("deletes privacy.json, clears every private mark in one batch call and locks the session", async () => {
        const calls: { url: string; body: any }[] = [];
        configureApi(async (url, body) => {
            calls.push({ url, body });
            return { code: 0, msg: "", data: null };
        });
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        unlockPrivacySession();
        await resetPrivacy(["t1", "t2"]);
        expect(plugin.files.has("privacy.json")).toBe(false);
        const batch = calls.filter((call) => call.url === "/api/attr/batchSetBlockAttrs");
        expect(batch).toHaveLength(1);
        expect(batch[0].body.blockAttrs).toEqual([
            { id: "t1", attrs: { "custom-todo-private": null } },
            { id: "t2", attrs: { "custom-todo-private": null } }
        ]);
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
    });

    it("skips the attribute call when there are no marked tasks", async () => {
        const calls: string[] = [];
        configureApi(async (url) => {
            calls.push(url);
            return { code: 0, msg: "", data: null };
        });
        await setPrivacyPassword("secret1", { iterations: FAST_ITERATIONS });
        await resetPrivacy([]);
        expect(calls).toEqual([]);
        expect(plugin.files.has("privacy.json")).toBe(false);
    });
});
