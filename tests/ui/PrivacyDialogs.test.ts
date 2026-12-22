import { readFileSync } from "node:fs";
import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showMessage } from "siyuan";
import { configureApi } from "@/api";
import { setMessages } from "@/i18n";
import {
    configurePrivacyStore,
    createPrivacyRecord,
    notePrivacyFailure,
    privacyCooldownRemaining,
    privacySession,
    resetPrivacySession,
    savePrivacySystemVerify,
    type PrivacyPluginLike
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import { taskState } from "@/stores/taskStore";
import PrivacyPasswordDialog from "@/ui/PrivacyPasswordDialog.svelte";
import PrivacyPromptDialog from "@/ui/PrivacyPromptDialog.svelte";
import PrivacyUnlockDialog from "@/ui/PrivacyUnlockDialog.svelte";
import {
    confirmBiometricPrompt,
    confirmDisablePrivacy,
    requestChangePrivacyPassword,
    requestSetPrivacyPassword,
    requestUnlock,
    requestUnlockFromToolbar
} from "@/ui/privacyDialogs";

vi.mock("siyuan", () => ({
    showMessage: vi.fn(),
    confirm: vi.fn(),
    openTab: vi.fn(),
    openMobileFileById: vi.fn(),
    getFrontend: () => "desktop"
}));

const systemVerify = vi.hoisted(() => ({
    checkSystemVerifyAvailability: vi.fn(async (): Promise<import("@/ui/systemVerify").SystemVerifyAvailability> => "unsupported"),
    verifyWithSystem: vi.fn(
        async (_reason: string): Promise<import("@/ui/systemVerify").SystemVerifyResult> => ({ status: "ok" })
    ),
    systemVerifyLabelKey: vi.fn((): "privacyUseHello" | "privacyUseTouchId" => "privacyUseHello")
}));
vi.mock("@/ui/systemVerify", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/ui/systemVerify")>();
    return {
        ...actual,
        checkSystemVerifyAvailability: systemVerify.checkSystemVerifyAvailability,
        verifyWithSystem: systemVerify.verifyWithSystem,
        systemVerifyLabelKey: systemVerify.systemVerifyLabelKey
    };
});

setMessages(JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")), "zh-CN");

class FakePlugin implements PrivacyPluginLike {
    readonly files = new Map<string, any>();
    async loadData(name: string): Promise<any> {
        return this.files.has(name) ? JSON.parse(JSON.stringify(this.files.get(name))) : "";
    }
    async saveData(name: string, data: any): Promise<any> {
        this.files.set(name, JSON.parse(JSON.stringify(data)));
        return { code: 0 };
    }
    async removeData(name: string): Promise<any> {
        this.files.delete(name);
        return { code: 0 };
    }
}

let plugin: FakePlugin;
let apiCalls: { url: string; body: any }[] = [];

async function seedRecord(password = "secret1"): Promise<void> {
    plugin.files.set("privacy.json", await createPrivacyRecord(password, { iterations: 1000 }));
}

/** Installs a fake @electron/remote safeStorage on window.require (reversible `enc:` prefix). */
function installFakeSafeStorage(available = true): void {
    (window as any).require = (moduleName: string) =>
        moduleName === "@electron/remote"
            ? {
                  safeStorage: {
                      isEncryptionAvailable: () => available,
                      encryptString: (plain: string) => Buffer.from(`enc:${plain}`, "utf8"),
                      decryptString: (payload: Uint8Array) => {
                          const text = Buffer.from(payload).toString("utf8");
                          if (!text.startsWith("enc:")) {
                              throw new Error("unexpected ciphertext");
                          }
                          return text.slice(4);
                      }
                  }
              }
            : undefined;
}

/** Seeds a password record plus an active local system-verification binding. */
async function seedRecordWithSystemVerify(password = "secret1"): Promise<void> {
    installFakeSafeStorage();
    await seedRecord(password);
    await expect(savePrivacySystemVerify()).resolves.toBe(true);
}

/** Seeds a password record whose systemVerify marker cannot be decrypted on this device. */
async function seedRecordWithStaleSystemVerify(password = "secret1"): Promise<void> {
    installFakeSafeStorage();
    await seedRecord(password);
    const record = plugin.files.get("privacy.json");
    record.systemVerify = { encrypted: Buffer.from("garbage").toString("base64"), updatedAt: "x" };
    plugin.files.set("privacy.json", record);
}

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "去医院复查报告",
        start: "2026-12-21",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-21 10:00",
        docId: "doc-1",
        docDate: "2026-12-21",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "秘密描述",
        ...overrides
    };
}

beforeEach(() => {
    plugin = new FakePlugin();
    configurePrivacyStore(plugin);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
    taskState.set({ tasks: [], loading: false, error: "" });
    systemVerify.checkSystemVerifyAvailability.mockReset();
    systemVerify.checkSystemVerifyAvailability.mockResolvedValue("unsupported");
    systemVerify.systemVerifyLabelKey.mockReset();
    systemVerify.systemVerifyLabelKey.mockReturnValue("privacyUseHello");
    systemVerify.verifyWithSystem.mockReset();
    systemVerify.verifyWithSystem.mockResolvedValue({ status: "ok" });
    delete (window as any).require;
    apiCalls = [];
    configureApi(async (url, body) => {
        apiCalls.push({ url, body });
        return { code: 0, msg: "", data: null };
    });
});

afterEach(() => {
    configurePrivacyStore(null);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
    taskState.set({ tasks: [], loading: false, error: "" });
    delete (window as any).require;
    document.body.querySelectorAll(".privacy-dialog-host").forEach((el) => el.remove());
});

describe("PrivacyUnlockDialog (spec §7.2)", () => {
    it("rejects a wrong password, clears the input and counts the failure", async () => {
        await seedRecord();
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        const input = getByTestId("privacy-unlock-input") as HTMLInputElement;
        await waitFor(() => expect(document.activeElement).toBe(input));
        await fireEvent.input(input, { target: { value: "wrong-pw" } });
        await fireEvent.click(getByTestId("privacy-unlock-submit"));

        await waitFor(() => expect(getByTestId("privacy-unlock-error").textContent).toBe("密码不对，请重试"));
        expect((getByTestId("privacy-unlock-input") as HTMLInputElement).value).toBe("");
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 1, cooldownUntil: 0 });
        expect(onDone).not.toHaveBeenCalled();
    });

    it("unlocks the session and reports success with the right password", async () => {
        await seedRecord();
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        await fireEvent.input(getByTestId("privacy-unlock-input"), { target: { value: "secret1" } });
        await fireEvent.click(getByTestId("privacy-unlock-submit"));

        await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(get(privacySession)).toEqual({ unlocked: true, failures: 0, cooldownUntil: 0 });
    });

    it("disables the submit button with a countdown during the 30s cooldown", async () => {
        await seedRecord();
        for (let index = 0; index < 4; index += 1) {
            notePrivacyFailure();
        }
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        await fireEvent.input(getByTestId("privacy-unlock-input"), { target: { value: "wrong-pw" } });
        await fireEvent.click(getByTestId("privacy-unlock-submit"));

        await waitFor(() => expect(getByTestId("privacy-unlock-cooldown")).toBeTruthy());
        expect(getByTestId("privacy-unlock-cooldown").textContent).toContain("请 30 秒后再试");
        expect((getByTestId("privacy-unlock-submit") as HTMLButtonElement).disabled).toBe(true);
        expect(privacyCooldownRemaining()).toBeGreaterThan(0);
        expect(onDone).not.toHaveBeenCalled();
    });

    it("cancels through the cancel button, Escape and a backdrop click without unlocking", async () => {
        await seedRecord();
        const first = vi.fn();
        const r1 = render(PrivacyUnlockDialog, { props: { onDone: first } });
        await fireEvent.click(r1.getByTestId("privacy-unlock-cancel"));
        expect(first).toHaveBeenCalledWith(false);
        r1.unmount();

        const second = vi.fn();
        const r2 = render(PrivacyUnlockDialog, { props: { onDone: second } });
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(second).toHaveBeenCalledWith(false);
        r2.unmount();

        const third = vi.fn();
        const r3 = render(PrivacyUnlockDialog, { props: { onDone: third } });
        await fireEvent.click(r3.getByTestId("privacy-unlock-backdrop"));
        expect(third).toHaveBeenCalledWith(false);
        expect(get(privacySession).unlocked).toBe(false);
    });

    it("resets the password and every private mark from 忘记密码", async () => {
        await seedRecord();
        settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: true });
        taskState.set({
            tasks: [task({ private: true }), task({ id: "t2", title: "普通任务" })],
            loading: false,
            error: ""
        });
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        await fireEvent.click(getByTestId("privacy-unlock-forgot"));
        expect(getByTestId("privacy-reset-dialog").textContent).toContain("数据本身是明文");
        await fireEvent.click(getByTestId("privacy-reset-confirm"));

        await waitFor(() => expect(onDone).toHaveBeenCalledWith(false));
        expect(plugin.files.has("privacy.json")).toBe(false);
        expect(get(settingsStore).privacyEnabled).toBe(false);
        const batch = apiCalls.filter((call) => call.url === "/api/attr/batchSetBlockAttrs");
        expect(batch).toHaveLength(1);
        expect(batch[0].body.blockAttrs).toEqual([
            { id: "t1", attrs: { "custom-todo-private": null } }
        ]);
        expect(get(taskState).tasks[0].private).toBeUndefined();
        expect(get(taskState).tasks[1].title).toBe("普通任务");
        expect(showMessage).toHaveBeenCalledWith("已重置隐私密码", 4000);
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
    });

    it("returns to the unlock view when 取消 is clicked in the reset view", async () => {
        await seedRecord();
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        await fireEvent.click(getByTestId("privacy-unlock-forgot"));
        await fireEvent.click(getByTestId("privacy-reset-cancel"));
        expect(getByTestId("privacy-unlock-dialog")).toBeTruthy();
        expect(plugin.files.has("privacy.json")).toBe(true);
        expect(onDone).not.toHaveBeenCalled();
    });

    it("hides the system-verification button without an active binding (legacy webauthn is ignored)", async () => {
        await seedRecord();
        const record = plugin.files.get("privacy.json");
        record.webauthn = {
            credentialId: "cred",
            publicKey: "cose",
            rpId: location.hostname,
            createdAt: "2026-12-21T10:00:00.000Z"
        };
        plugin.files.set("privacy.json", record);
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const { queryByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });
        await waitFor(() => expect(systemVerify.checkSystemVerifyAvailability).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(queryByTestId("privacy-unlock-biometric")).toBeNull();
        expect(queryByTestId("privacy-unlock-stale")).toBeNull();
    });

    it("offers system verification when the binding is active and available, and unlocks on success", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        expect(button.textContent).toContain("用 Windows Hello 验证");
        await fireEvent.click(button);
        await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledWith("解锁隐私任务");
        expect(get(privacySession).unlocked).toBe(true);
    });

    it("uses the Touch ID label on macOS", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.systemVerifyLabelKey.mockReturnValue("privacyUseTouchId");
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        expect(button.textContent).toContain("用 Touch ID 验证");
    });

    it("shows the stale hint and no button when the binding cannot be decrypted here", async () => {
        await seedRecordWithStaleSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const { queryByTestId, getByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });

        const hint = await waitFor(() => getByTestId("privacy-unlock-stale"));
        expect(hint.textContent).toBe("系统验证不可用（可能本机已移除系统验证或换了设备），请用密码解锁");
        expect(queryByTestId("privacy-unlock-biometric")).toBeNull();
    });

    it("shows the stale hint and no button when the binding is active but the verifier is unavailable", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("device-not-present");
        const { queryByTestId, getByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });

        await waitFor(() => expect(getByTestId("privacy-unlock-stale")).toBeTruthy());
        expect(queryByTestId("privacy-unlock-biometric")).toBeNull();
    });

    it("cancelled keeps the button, shows the cancelled message and focuses the password without counting a failure", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "cancelled" });
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        await fireEvent.click(button);
        await waitFor(() =>
            expect(getByTestId("privacy-unlock-error").textContent).toBe("系统验证未完成，请用密码解锁")
        );
        expect(getByTestId("privacy-unlock-biometric")).toBeTruthy();
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
        expect(onDone).not.toHaveBeenCalled();
        await waitFor(() =>
            expect(document.activeElement).toBe(getByTestId("privacy-unlock-input"))
        );
    });

    it("unavailable hides the button, shows the stale message and focuses the password", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "unavailable" });
        const onDone = vi.fn();
        const { getByTestId, queryByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        await fireEvent.click(button);
        await waitFor(() =>
            expect(getByTestId("privacy-unlock-stale").textContent).toBe(
                "系统验证不可用（可能本机已移除系统验证或换了设备），请用密码解锁"
            )
        );
        expect(queryByTestId("privacy-unlock-biometric")).toBeNull();
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
        await waitFor(() =>
            expect(document.activeElement).toBe(getByTestId("privacy-unlock-input"))
        );
    });

    it("shows the error message and focuses the password when system verification fails unexpectedly", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "error", message: "系统验证出错" });
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        await fireEvent.click(button);
        await waitFor(() => expect(getByTestId("privacy-unlock-error").textContent).toBe("系统验证出错"));
        await waitFor(() =>
            expect(document.activeElement).toBe(getByTestId("privacy-unlock-input"))
        );
    });

    it("keeps system verification usable during the password cooldown and does not count its failures", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        // Trigger the 30s cooldown with a 5th wrong password.
        for (let index = 0; index < 4; index += 1) {
            notePrivacyFailure();
        }
        await fireEvent.input(getByTestId("privacy-unlock-input"), { target: { value: "wrong-pw" } });
        await fireEvent.click(getByTestId("privacy-unlock-submit"));
        await waitFor(() => expect(getByTestId("privacy-unlock-cooldown")).toBeTruthy());
        expect((getByTestId("privacy-unlock-submit") as HTMLButtonElement).disabled).toBe(true);

        // The system-verification button is not subject to the password cooldown.
        const bio = getByTestId("privacy-unlock-biometric") as HTMLButtonElement;
        expect(bio.disabled).toBe(false);
        await fireEvent.click(bio);
        await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
        expect(get(privacySession).unlocked).toBe(true);
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledTimes(1);
    });

    it("a cancelled system verification does not increase the password failure streak", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "cancelled" });
        const { getByTestId } = render(PrivacyUnlockDialog, { props: { onDone: vi.fn() } });

        const button = await waitFor(() => getByTestId("privacy-unlock-biometric"));
        notePrivacyFailure();
        expect(get(privacySession).failures).toBe(1);
        await fireEvent.click(button);
        await waitFor(() => expect(getByTestId("privacy-unlock-error")).toBeTruthy());
        expect(get(privacySession).failures).toBe(1);
    });
});

describe("PrivacyPasswordDialog (spec §4.2 / §4.4)", () => {
    it("validates length and confirmation before saving a new password", async () => {
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyPasswordDialog, {
            props: { mode: "set", onDone }
        });
        expect(getByTestId("privacy-password-dialog").textContent).toContain("设置解锁密码");

        await fireEvent.input(getByTestId("privacy-new-password"), { target: { value: "12345" } });
        await fireEvent.input(getByTestId("privacy-confirm-password"), { target: { value: "12345" } });
        await fireEvent.click(getByTestId("privacy-password-submit"));
        await waitFor(() => expect(getByTestId("privacy-password-error").textContent).toBe("密码至少 6 位"));
        expect(plugin.files.has("privacy.json")).toBe(false);

        await fireEvent.input(getByTestId("privacy-new-password"), { target: { value: "123456" } });
        await fireEvent.input(getByTestId("privacy-confirm-password"), { target: { value: "123457" } });
        await fireEvent.click(getByTestId("privacy-password-submit"));
        await waitFor(() => expect(getByTestId("privacy-password-error").textContent).toBe("两次输入不一致"));
        expect(plugin.files.has("privacy.json")).toBe(false);
    });

    it("writes privacy.json on a valid new password and reports ok", async () => {
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyPasswordDialog, {
            props: { mode: "set", onDone }
        });
        await fireEvent.input(getByTestId("privacy-new-password"), { target: { value: "secret1" } });
        await fireEvent.input(getByTestId("privacy-confirm-password"), { target: { value: "secret1" } });
        await fireEvent.click(getByTestId("privacy-password-submit"));

        await waitFor(() => expect(onDone).toHaveBeenCalledWith("ok"), { timeout: 5000 });
        const stored = plugin.files.get("privacy.json");
        expect(stored.algo).toBe("PBKDF2-SHA256");
        expect(stored.iterations).toBe(600000);
        expect(atob(stored.salt)).toHaveLength(16);
        expect(atob(stored.hash)).toHaveLength(32);
    });

    it("rejects a wrong current password and reports the change on success", async () => {
        await seedRecord("secret1");
        const onDone = vi.fn();
        const { getByTestId } = render(PrivacyPasswordDialog, {
            props: { mode: "change", onDone }
        });
        expect(getByTestId("privacy-password-dialog").textContent).toContain("修改隐私密码");

        await fireEvent.input(getByTestId("privacy-current-password"), { target: { value: "wrong" } });
        await fireEvent.input(getByTestId("privacy-new-password"), { target: { value: "secret2" } });
        await fireEvent.input(getByTestId("privacy-confirm-password"), { target: { value: "secret2" } });
        await fireEvent.click(getByTestId("privacy-password-submit"));

        await waitFor(() =>
            expect(getByTestId("privacy-password-error").textContent).toBe("当前密码不对")
        );
        expect((getByTestId("privacy-current-password") as HTMLInputElement).value).toBe("");
        expect(get(privacySession).failures).toBe(1);
        expect(onDone).not.toHaveBeenCalled();

        await fireEvent.input(getByTestId("privacy-current-password"), { target: { value: "secret1" } });
        await fireEvent.input(getByTestId("privacy-new-password"), { target: { value: "secret3" } });
        await fireEvent.input(getByTestId("privacy-confirm-password"), { target: { value: "secret3" } });
        await fireEvent.click(getByTestId("privacy-password-submit"));

        await waitFor(() => expect(onDone).toHaveBeenCalledWith("ok"), { timeout: 5000 });
        expect(plugin.files.get("privacy.json").iterations).toBe(600000);
        expect(get(privacySession).failures).toBe(0);
    });

    it("cancels with Escape", async () => {
        const onDone = vi.fn();
        render(PrivacyPasswordDialog, { props: { mode: "set", onDone } });
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(onDone).toHaveBeenCalledWith("cancel");
    });
});

describe("PrivacyPromptDialog", () => {
    it("renders title, body and labels and resolves confirm/cancel/Escape", async () => {
        const first = vi.fn();
        const r1 = render(PrivacyPromptDialog, {
            props: {
                title: "关闭隐私任务",
                body: "正文",
                confirmLabel: "关闭隐私任务",
                cancelLabel: "取消",
                onDone: first
            }
        });
        expect(r1.getByTestId("privacy-prompt-dialog").textContent).toContain("正文");
        expect(r1.getByTestId("privacy-prompt-confirm").textContent).toBe("关闭隐私任务");
        await fireEvent.click(r1.getByTestId("privacy-prompt-confirm"));
        expect(first).toHaveBeenCalledWith(true);
        r1.unmount();

        const second = vi.fn();
        const r2 = render(PrivacyPromptDialog, {
            props: { title: "t", body: "b", confirmLabel: "ok", cancelLabel: "取消", onDone: second }
        });
        await fireEvent.click(r2.getByTestId("privacy-prompt-cancel"));
        expect(second).toHaveBeenCalledWith(false);
        r2.unmount();

        const third = vi.fn();
        const r3 = render(PrivacyPromptDialog, {
            props: { title: "t", body: "b", confirmLabel: "ok", cancelLabel: "取消", onDone: third }
        });
        await fireEvent.keyDown(window, { key: "Escape" });
        expect(third).toHaveBeenCalledWith(false);
        r3.unmount();
    });
});

describe("privacy dialog services", () => {
    it("mounts the set-password dialog on document.body and resolves true after saving", async () => {
        const promise = requestSetPrivacyPassword();
        const dialog = await waitFor(() =>
            document.body.querySelector<HTMLElement>('[data-testid="privacy-password-dialog"]')
        );
        expect(dialog).not.toBeNull();
        const inputs = document.body.querySelectorAll<HTMLInputElement>(
            '[data-testid="privacy-new-password"], [data-testid="privacy-confirm-password"]'
        );
        for (const input of Array.from(inputs)) {
            await fireEvent.input(input, { target: { value: "secret1" } });
        }
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-password-submit"]')!);
        await expect(promise).resolves.toBe(true);
        expect(document.body.querySelector('[data-testid="privacy-password-dialog"]')).toBeNull();
    });

    it("resolves false when the set-password dialog is cancelled", async () => {
        const promise = requestSetPrivacyPassword();
        const cancel = await waitFor(() =>
            document.body.querySelector<HTMLElement>('[data-testid="privacy-password-cancel"]')
        );
        await fireEvent.click(cancel!);
        await expect(promise).resolves.toBe(false);
    });

    it("change-password service resolves true once the password changed", async () => {
        await seedRecord("secret1");
        const promise = requestChangePrivacyPassword();
        await waitFor(() => document.body.querySelector('[data-testid="privacy-current-password"]'));
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-current-password"]')!, {
            target: { value: "secret1" }
        });
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-new-password"]')!, {
            target: { value: "secret2" }
        });
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-confirm-password"]')!, {
            target: { value: "secret2" }
        });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-password-submit"]')!);
        await expect(promise).resolves.toBe(true);
    });

    it("requestUnlock is single-instance and resolves true after unlocking", async () => {
        await seedRecord();
        const first = requestUnlock();
        const second = requestUnlock();
        expect(second).toBe(first);
        await waitFor(() => document.body.querySelector('[data-testid="privacy-unlock-input"]'));
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-unlock-input"]')!, {
            target: { value: "secret1" }
        });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-submit"]')!);
        await expect(first).resolves.toBe(true);
        expect(get(privacySession).unlocked).toBe(true);
        expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).toBeNull();
    });

    it("confirm prompts resolve from the prompt dialog buttons", async () => {
        const disable = confirmDisablePrivacy();
        const confirmBtn = await waitFor(() =>
            document.body.querySelector<HTMLElement>('[data-testid="privacy-prompt-confirm"]')
        );
        expect(document.body.querySelector('[data-testid="privacy-prompt-dialog"]')!.textContent).toContain(
            "关闭隐私任务"
        );
        await fireEvent.click(confirmBtn!);
        await expect(disable).resolves.toBe(true);

        const bio = confirmBiometricPrompt();
        const cancelBtn = await waitFor(() =>
            document.body.querySelector<HTMLElement>('[data-testid="privacy-prompt-cancel"]')
        );
        await fireEvent.click(cancelBtn!);
        await expect(bio).resolves.toBe(false);
    });
});

describe("requestUnlockFromToolbar (spec §23.6.3 / AC-50)", () => {
    it("unlocks through the OS prompt when a binding is active and the verifier is available — no dialog", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "ok" });

        const result = await requestUnlockFromToolbar();
        expect(result).toBe(true);
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledWith("解锁隐私任务");
        expect(get(privacySession)).toEqual({ unlocked: true, failures: 0, cooldownUntil: 0 });
        expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).toBeNull();
    });

    it("falls back to the unlock dialog when the system prompt is cancelled, reusing the availability snapshot", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "cancelled" });

        const promise = requestUnlockFromToolbar();
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).not.toBeNull()
        );
        // The toolbar's availability snapshot is passed through: the dialog shows its system
        // verification button immediately without running the check a second time.
        expect(document.body.querySelector('[data-testid="privacy-unlock-biometric"]')).not.toBeNull();
        expect(systemVerify.checkSystemVerifyAvailability).toHaveBeenCalledTimes(1);

        // The password stays the fallback inside the dialog.
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-unlock-input"]')!, {
            target: { value: "secret1" }
        });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-submit"]')!);
        await expect(promise).resolves.toBe(true);
        expect(get(privacySession).unlocked).toBe(true);
        expect(systemVerify.checkSystemVerifyAvailability).toHaveBeenCalledTimes(1);
    });

    it("opens the unlock dialog directly when system verification is not enabled", async () => {
        await seedRecord();
        installFakeSafeStorage();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");

        const promise = requestUnlockFromToolbar();
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).not.toBeNull()
        );
        expect(systemVerify.verifyWithSystem).not.toHaveBeenCalled();
        expect(document.body.querySelector('[data-testid="privacy-unlock-biometric"]')).toBeNull();
        expect(document.body.querySelector('[data-testid="privacy-unlock-stale"]')).toBeNull();

        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-cancel"]')!);
        await expect(promise).resolves.toBe(false);
        expect(get(privacySession).unlocked).toBe(false);
    });

    it("opens the unlock dialog with the stale hint when the binding is active but the verifier is unavailable", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("device-not-present");

        const promise = requestUnlockFromToolbar();
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-stale"]')).not.toBeNull()
        );
        expect(systemVerify.verifyWithSystem).not.toHaveBeenCalled();
        expect(document.body.querySelector('[data-testid="privacy-unlock-biometric"]')).toBeNull();

        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-cancel"]')!);
        await expect(promise).resolves.toBe(false);
    });

    it("re-checks availability after the OS prompt reports unavailable and opens the dialog with the stale hint", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability
            .mockResolvedValueOnce("available")
            .mockResolvedValueOnce("device-not-present");
        systemVerify.verifyWithSystem.mockResolvedValueOnce({ status: "unavailable" });

        const promise = requestUnlockFromToolbar();
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-stale"]')).not.toBeNull()
        );
        expect(systemVerify.checkSystemVerifyAvailability).toHaveBeenCalledTimes(2);
        expect(document.body.querySelector('[data-testid="privacy-unlock-biometric"]')).toBeNull();

        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-cancel"]')!);
        await expect(promise).resolves.toBe(false);
    });

    it("is single-flight: concurrent toolbar clicks share one OS prompt", async () => {
        await seedRecordWithSystemVerify();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        let resolveVerify!: (result: import("@/ui/systemVerify").SystemVerifyResult) => void;
        systemVerify.verifyWithSystem.mockImplementationOnce(
            () => new Promise((resolve) => { resolveVerify = resolve; })
        );

        const first = requestUnlockFromToolbar();
        const second = requestUnlockFromToolbar();
        expect(second).toBe(first);
        await waitFor(() => expect(systemVerify.verifyWithSystem).toHaveBeenCalledTimes(1));
        resolveVerify({ status: "ok" });
        await expect(first).resolves.toBe(true);
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledTimes(1);
        expect(get(privacySession).unlocked).toBe(true);
    });
});
