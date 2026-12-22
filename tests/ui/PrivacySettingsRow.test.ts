import { readFileSync } from "node:fs";
import { waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import {
    configurePrivacyStore,
    resetPrivacySession,
    savePrivacySystemVerify,
    type PrivacyPluginLike
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { SystemVerifyAvailability, SystemVerifyResult } from "@/ui/systemVerify";

const hoisted = vi.hoisted(() => ({
    settingItems: [] as Array<{ title: string; createActionElement?: () => HTMLElement }>,
    showMessage: vi.fn(),
    requestSetPassword: vi.fn(async () => true),
    requestChangePassword: vi.fn(async () => true),
    confirmBiometricPrompt: vi.fn(async () => false),
    confirmDisablePrivacy: vi.fn(async () => true),
    requestUnlock: vi.fn(async () => false),
    requestUnlockFromToolbar: vi.fn(async () => false)
}));

vi.mock("siyuan", () => {
    class Plugin {
        app = { appId: "daily-todo-kanban" };
        name = "daily-todo-kanban";
        i18n: Record<string, string> = {};
        eventBus = { on: vi.fn(), off: vi.fn() };
        files = new Map<string, any>();
        setting: unknown = null;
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
        addIcons(): void {}
        addTopBar(): void {}
        addCommand(): void {}
        addTab(): void {}
        openSetting(): void {}
    }
    class Setting {
        addItem(options: { title: string; createActionElement?: () => HTMLElement }): void {
            hoisted.settingItems.push(options);
        }
        open(): void {}
    }
    return {
        Plugin,
        Setting,
        Dialog: class {},
        confirm: vi.fn(),
        fetchSyncPost: vi.fn(async () => ({ code: 0, data: null })),
        getFrontend: () => "desktop",
        openMobileFileById: vi.fn(),
        openTab: vi.fn(),
        showMessage: hoisted.showMessage
    };
});

vi.mock("@/strip", () => ({
    injectStrip: vi.fn(),
    removeAllStrips: vi.fn(),
    removeStrip: vi.fn(),
    getDailyNoteInfo: vi.fn(() => null),
    resolveDailyNoteInfo: vi.fn(async () => ({ docId: "doc-1", date: "2026-12-07" }))
}));

vi.mock("@/model/monthNote", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/monthNote")>();
    return {
        ...actual,
        getMonthNoteInfo: vi.fn(async () => null),
        updateMonthNote: vi.fn(async () => undefined)
    };
});

vi.mock("@/ui/privacyDialogs", () => ({
    requestUnlock: hoisted.requestUnlock,
    requestUnlockFromToolbar: hoisted.requestUnlockFromToolbar,
    requestSetPrivacyPassword: hoisted.requestSetPassword,
    requestChangePrivacyPassword: hoisted.requestChangePassword,
    confirmBiometricPrompt: hoisted.confirmBiometricPrompt,
    confirmDisablePrivacy: hoisted.confirmDisablePrivacy
}));

const systemVerify = vi.hoisted(() => ({
    checkSystemVerifyAvailability: vi.fn(
        async (): Promise<SystemVerifyAvailability> => "unsupported"
    ),
    verifyWithSystem: vi.fn(
        async (_reason: string): Promise<SystemVerifyResult> => ({ status: "ok" })
    )
}));
vi.mock("@/ui/systemVerify", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/ui/systemVerify")>();
    return {
        ...actual,
        checkSystemVerifyAvailability: systemVerify.checkSystemVerifyAvailability,
        verifyWithSystem: systemVerify.verifyWithSystem
    };
});

import DailyTodoPlugin from "@/index";

setMessages(JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")), "zh-CN");

type PrivacySettingsPlugin = PrivacyPluginLike & {
    files: Map<string, any>;
    setupSettingsPanel(): Promise<void>;
};

let plugin: PrivacySettingsPlugin;

/** Installs a fake @electron/remote safeStorage on window.require (reversible `enc:` prefix). */
function installFakeSafeStorage(): void {
    (window as any).require = (moduleName: string) =>
        moduleName === "@electron/remote"
            ? {
                  safeStorage: {
                      isEncryptionAvailable: () => true,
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

async function seedRecord(options: { systemVerify?: "active" | "stale" } = {}): Promise<void> {
    plugin.files.set("privacy.json", {
        v: 1,
        algo: "PBKDF2-SHA256",
        iterations: 1000,
        salt: btoa("0123456789abcdef"),
        hash: btoa("h".repeat(32)),
        updatedAt: "2026-12-22T00:00:00.000Z"
    });
    installFakeSafeStorage();
    if (options.systemVerify === "active") {
        await expect(savePrivacySystemVerify()).resolves.toBe(true);
    } else if (options.systemVerify === "stale") {
        const record = plugin.files.get("privacy.json");
        record.systemVerify = { encrypted: Buffer.from("garbage").toString("base64"), updatedAt: "x" };
        plugin.files.set("privacy.json", record);
    }
}

/** Builds the settings panel and returns the action container of the 隐私任务 row. */
async function openPrivacyRow(): Promise<HTMLElement> {
    hoisted.settingItems.length = 0;
    await plugin.setupSettingsPanel();
    const item = hoisted.settingItems.find((candidate) => candidate.title === "隐私任务");
    expect(item?.createActionElement).toBeTypeOf("function");
    const container = item!.createActionElement!();
    document.body.appendChild(container);
    return container;
}

function sysVerifyButton(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>('[data-testid="privacy-sysverify-button"]');
}

function hint(container: HTMLElement, testId: string): HTMLElement | null {
    return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

beforeEach(() => {
    hoisted.settingItems.length = 0;
    hoisted.showMessage.mockReset();
    hoisted.requestSetPassword.mockResolvedValue(true);
    hoisted.requestChangePassword.mockResolvedValue(true);
    hoisted.confirmBiometricPrompt.mockResolvedValue(false);
    hoisted.confirmDisablePrivacy.mockResolvedValue(true);
    systemVerify.checkSystemVerifyAvailability.mockReset();
    systemVerify.checkSystemVerifyAvailability.mockResolvedValue("unsupported");
    systemVerify.verifyWithSystem.mockReset();
    systemVerify.verifyWithSystem.mockResolvedValue({ status: "ok" });
    delete (window as any).require;

    plugin = new DailyTodoPlugin({
        app: { appId: "daily-todo-kanban" } as never,
        name: "daily-todo-kanban",
        displayName: "Daily Todo Kanban",
        i18n: {}
    }) as unknown as PrivacySettingsPlugin;
    configurePrivacyStore(plugin);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: true });
    document.body.innerHTML = "";
});

afterEach(() => {
    configurePrivacyStore(null);
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
    delete (window as any).require;
    document.body.innerHTML = "";
});

describe("settings page system-verification row (spec §23.4.3 / §23.7.3)", () => {
    it("row 1: available without a binding → enabled 启用系统验证解锁 button without a hint", async () => {
        await seedRecord();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const container = await openPrivacyRow();

        await waitFor(() => expect(sysVerifyButton(container)?.disabled).toBe(false));
        const button = sysVerifyButton(container)!;
        expect(button.textContent).toBe("启用系统验证解锁");
        expect(hint(container, "privacy-sysverify-hint")).toBeNull();
        expect(hint(container, "privacy-sysverify-stale-hint")).toBeNull();
    });

    it("row 2: available and active → 关闭系统验证 removes the binding and toasts", async () => {
        await seedRecord({ systemVerify: "active" });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const container = await openPrivacyRow();

        await waitFor(() => expect(sysVerifyButton(container)?.textContent).toBe("关闭系统验证"));
        expect(sysVerifyButton(container)!.disabled).toBe(false);
        sysVerifyButton(container)!.click();

        await waitFor(() => expect(hoisted.showMessage).toHaveBeenCalledWith("已关闭系统验证", 3000));
        await waitFor(() => expect(sysVerifyButton(container)?.textContent).toBe("启用系统验证解锁"));
        expect(plugin.files.get("privacy.json").systemVerify).toBeUndefined();
    });

    it("row 3: available with a broken binding → re-enable button plus the stale note; success overwrites it", async () => {
        await seedRecord({ systemVerify: "stale" });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const container = await openPrivacyRow();

        await waitFor(() => expect(hint(container, "privacy-sysverify-stale-hint")).not.toBeNull());
        expect(hint(container, "privacy-sysverify-stale-hint")!.textContent).toBe(
            "本机原有的系统验证绑定已失效（可能换了设备或系统账户），请重新启用"
        );
        const button = sysVerifyButton(container)!;
        expect(button.disabled).toBe(false);
        expect(button.textContent).toBe("启用系统验证解锁");

        button.click();
        await waitFor(() => expect(hoisted.showMessage).toHaveBeenCalledWith("已启用系统验证解锁", 3000));
        await waitFor(() => expect(sysVerifyButton(container)?.textContent).toBe("关闭系统验证"));
        expect(hint(container, "privacy-sysverify-stale-hint")).toBeNull();
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledWith("启用系统验证解锁");
    });

    it("row 4: unavailable without a binding → disabled button plus privacySysVerifyUnavailable", async () => {
        await seedRecord();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("device-not-present");
        const container = await openPrivacyRow();

        await waitFor(() => expect(systemVerify.checkSystemVerifyAvailability).toHaveBeenCalled());
        await waitFor(() => expect(hint(container, "privacy-sysverify-hint")).not.toBeNull());
        const button = sysVerifyButton(container)!;
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe("启用系统验证解锁");
        expect(hint(container, "privacy-sysverify-hint")!.textContent).toBe(
            "当前设备不支持系统验证解锁（需系统已设置 Windows Hello / Touch ID）"
        );
    });

    it("row 5: unavailable with an existing binding (Hello removed) → disabled 关闭系统验证 plus the unavailable note", async () => {
        await seedRecord({ systemVerify: "active" });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("device-not-present");
        const container = await openPrivacyRow();

        await waitFor(() => expect(hint(container, "privacy-sysverify-hint")).not.toBeNull());
        const button = sysVerifyButton(container)!;
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe("关闭系统验证");
        expect(hint(container, "privacy-sysverify-hint")!.textContent).toBe(
            "当前设备不支持系统验证解锁（需系统已设置 Windows Hello / Touch ID）"
        );
    });

    it("hides the whole system-verification row while the master switch is off", async () => {
        settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: false });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        const container = await openPrivacyRow();

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(sysVerifyButton(container)).toBeNull();
    });

    it("enabling runs the OS verification first and writes nothing when it is cancelled", async () => {
        await seedRecord();
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerify.verifyWithSystem.mockResolvedValue({ status: "cancelled" });
        const container = await openPrivacyRow();
        await waitFor(() => expect(sysVerifyButton(container)?.disabled).toBe(false));

        sysVerifyButton(container)!.click();
        await waitFor(() => expect(systemVerify.verifyWithSystem).toHaveBeenCalledWith("启用系统验证解锁"));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(plugin.files.get("privacy.json").systemVerify).toBeUndefined();
        expect(hoisted.showMessage).not.toHaveBeenCalledWith("已启用系统验证解锁", 3000);
        expect(sysVerifyButton(container)!.textContent).toBe("启用系统验证解锁");
    });

    it("asks once after setting the first password and enables through the same OS flow when accepted", async () => {
        plugin.files.clear();
        settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: false });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("available");
        hoisted.confirmBiometricPrompt.mockResolvedValue(true);
        // The real password dialog writes privacy.json; the mocked service seeds a record instead.
        hoisted.requestSetPassword.mockImplementation(async () => {
            await seedRecord();
            return true;
        });
        const container = await openPrivacyRow();
        const toggle = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

        toggle.checked = true;
        toggle.dispatchEvent(new Event("change"));
        await waitFor(() => expect(hoisted.confirmBiometricPrompt).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(hoisted.showMessage).toHaveBeenCalledWith("已启用系统验证解锁", 3000));
        expect(systemVerify.verifyWithSystem).toHaveBeenCalledWith("启用系统验证解锁");
        expect(plugin.files.get("privacy.json").systemVerify).toBeDefined();
        await waitFor(() => expect(sysVerifyButton(container)?.textContent).toBe("关闭系统验证"));
    });

    it("does not ask after setting the first password when the verifier is unavailable", async () => {
        plugin.files.clear();
        settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: false });
        systemVerify.checkSystemVerifyAvailability.mockResolvedValue("device-not-present");
        hoisted.requestSetPassword.mockImplementation(async () => {
            await seedRecord();
            return true;
        });
        const container = await openPrivacyRow();
        const toggle = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

        toggle.checked = true;
        toggle.dispatchEvent(new Event("change"));
        await waitFor(() => expect(hoisted.showMessage).toHaveBeenCalledWith("已开启隐私任务", 3000));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(hoisted.confirmBiometricPrompt).not.toHaveBeenCalled();
        expect(sysVerifyButton(container)?.disabled).toBe(true);
    });
});
