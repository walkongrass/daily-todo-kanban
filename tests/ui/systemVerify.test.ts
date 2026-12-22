import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    checkSystemVerifyAvailability,
    mapWindowsAvailability,
    mapWindowsVerifyResult,
    systemVerifyKind,
    systemVerifyLabelKey,
    systemVerifyUiState,
    verifyWithSystem
} from "@/ui/systemVerify";

interface ExecCall {
    file: string;
    args: string[];
    options: Record<string, any>;
    callback: (error: any, stdout: string, stderr: string) => void;
}

type ExecHandler = (call: ExecCall) => void;

let originalPlatform: PropertyDescriptor | undefined;
let originalWindowRequire: PropertyDescriptor | undefined;

function setPlatform(platform: string): void {
    Object.defineProperty(process, "platform", { value: platform, configurable: true });
}

function setWindowRequire(modules: Record<string, any>): void {
    (window as any).require = (name: string) => modules[name];
}

function removeWindowRequire(): void {
    delete (window as any).require;
}

/** Installs a fake child_process.execFile; `handler` decides when/how each call completes. */
function installExecFile(handler: ExecHandler): ExecCall[] {
    const calls: ExecCall[] = [];
    const childProcess = {
        execFile: (
            file: string,
            args: string[],
            options: Record<string, any>,
            callback: (error: any, stdout: string, stderr: string) => void
        ) => {
            const call: ExecCall = { file, args, options, callback };
            calls.push(call);
            handler(call);
        }
    };
    setWindowRequire({ child_process: childProcess });
    return calls;
}

function replyWith(stdout: string): ExecHandler {
    return (call) => call.callback(null, stdout, "");
}

function failWith(message: string): ExecHandler {
    return (call) => call.callback(new Error(message), "", "");
}

beforeEach(() => {
    originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    originalWindowRequire = Object.getOwnPropertyDescriptor(window, "require");
    setPlatform("win32");
    removeWindowRequire();
});

afterEach(() => {
    if (originalPlatform) {
        Object.defineProperty(process, "platform", originalPlatform);
    }
    if (originalWindowRequire) {
        Object.defineProperty(window, "require", originalWindowRequire);
    } else {
        removeWindowRequire();
    }
});

describe("platform detection (spec §23.4.2)", () => {
    it("reports unsupported and degrades to the password outside a desktop renderer", async () => {
        expect(systemVerifyKind()).toBe("unsupported");
        expect(systemVerifyLabelKey()).toBe("privacyUseHello");
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });
    });

    it("detects Windows Hello on win32 when window.require is available", () => {
        setWindowRequire({});
        expect(systemVerifyKind()).toBe("windows-hello");
        expect(systemVerifyLabelKey()).toBe("privacyUseHello");
    });

    it("detects Touch ID on darwin when window.require is available", () => {
        setPlatform("darwin");
        setWindowRequire({});
        expect(systemVerifyKind()).toBe("touch-id");
        expect(systemVerifyLabelKey()).toBe("privacyUseTouchId");
    });

    it("treats other desktop platforms as unsupported", async () => {
        setPlatform("linux");
        setWindowRequire({});
        expect(systemVerifyKind()).toBe("unsupported");
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");
    });
});

describe("mapWindowsAvailability (spec §23.4.2)", () => {
    it.each([
        ["Available", "available"],
        ["NotConfiguredForUser", "not-configured"],
        ["DeviceNotPresent", "device-not-present"],
        ["DisabledByPolicy", "disabled-by-policy"]
    ])("maps %s to %s", (raw, expected) => {
        expect(mapWindowsAvailability(raw)).toBe(expected);
    });

    it.each(["DeviceBusy", "Timeout", "", "SomethingNew"])(
        "collapses the unrecognised availability %s to unsupported",
        (raw) => {
            expect(mapWindowsAvailability(raw)).toBe("unsupported");
        }
    );
});

describe("mapWindowsVerifyResult (spec §23.7.2)", () => {
    it("maps Verified to ok", () => {
        expect(mapWindowsVerifyResult("Verified")).toEqual({ status: "ok" });
    });

    it.each(["Canceled", "RetriesExhausted", "DeviceBusy"])("maps %s to cancelled", (raw) => {
        expect(mapWindowsVerifyResult(raw)).toEqual({ status: "cancelled" });
    });

    it.each(["DeviceNotPresent", "NotConfiguredForUser", "DisabledByPolicy", "Timeout", "", "Bogus"])(
        "maps %s to unavailable",
        (raw) => {
            expect(mapWindowsVerifyResult(raw)).toEqual({ status: "unavailable" });
        }
    );
});

describe("Windows Hello through PowerShell 5.1 (spec §23.7.2 / AC-53)", () => {
    it("runs the fixed system PowerShell hidden with the fixed flags and maps RESULT=Available", async () => {
        const calls = installExecFile(replyWith("RESULT=Available\n"));

        await expect(checkSystemVerifyAvailability()).resolves.toBe("available");

        expect(calls).toHaveLength(1);
        const call = calls[0];
        const systemRoot = (process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows").replace(/[\\/]+$/, "");
        expect(call.file).toBe(`${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`);
        expect(call.args.slice(0, 7)).toEqual([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-WindowStyle",
            "Hidden",
            "-Command"
        ]);
        expect(call.args).toHaveLength(8);
        expect(call.args[7]).toContain("CheckAvailabilityAsync");
        expect(call.args[7]).toContain("WindowsRuntime");
        expect(call.options.windowsHide).toBe(true);
        expect(call.options.timeout).toBe(120000);
    });

    it("maps the other CheckAvailabilityAsync results", async () => {
        installExecFile(replyWith("RESULT=DeviceNotPresent"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("device-not-present");

        installExecFile(replyWith("RESULT=NotConfiguredForUser"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("not-configured");

        installExecFile(replyWith("RESULT=DisabledByPolicy"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("disabled-by-policy");
    });

    it("reports unsupported when the spawn fails or the output is unexpected", async () => {
        installExecFile(failWith("spawn powershell ENOENT"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");

        installExecFile(replyWith("some warning text without a RESULT line"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");

        installExecFile(replyWith("RESULT=Timeout"));
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");
    });

    it("passes the reason through the environment (never inside the script) and maps RESULT=Verified", async () => {
        const reason = "解锁隐私任务'; Write-Output 'RESULT=Verified";
        const calls = installExecFile(replyWith("RESULT=Verified\n"));

        await expect(verifyWithSystem(reason)).resolves.toEqual({ status: "ok" });

        expect(calls).toHaveLength(1);
        const call = calls[0];
        expect(call.options.env.DTK_HELLO_MSG).toBe(reason);
        expect(call.options.windowsHide).toBe(true);
        expect(call.options.timeout).toBe(120000);
        expect(call.args[7]).not.toContain(reason);
        expect(call.args[7]).toContain("RequestVerificationAsync");
    });

    it("maps cancelled and unavailable verification results", async () => {
        installExecFile(replyWith("RESULT=Canceled"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "cancelled" });

        installExecFile(replyWith("RESULT=RetriesExhausted"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "cancelled" });

        installExecFile(replyWith("RESULT=DeviceNotPresent"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });

        installExecFile(replyWith("RESULT=NotConfiguredForUser"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });
    });

    it("maps spawn failures, timeouts and unexpected output to unavailable without throwing", async () => {
        installExecFile(failWith("spawn powershell EACCES"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });

        installExecFile(replyWith("RESULT=Timeout"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });

        installExecFile(replyWith("garbage"));
        await expect(verifyWithSystem("解锁隐私任务")).resolves.toEqual({ status: "unavailable" });
    });

    it("is single-flight: concurrent calls share one system prompt and one PowerShell process", async () => {
        const pending: ExecCall[] = [];
        installExecFile((call) => pending.push(call));

        const first = verifyWithSystem("解锁隐私任务");
        const second = verifyWithSystem("解锁隐私任务");
        expect(second).toBe(first);
        expect(pending).toHaveLength(1);

        pending[0].callback(null, "RESULT=Verified", "");
        await expect(first).resolves.toEqual({ status: "ok" });
        await expect(second).resolves.toEqual({ status: "ok" });

        // Once settled a later call starts a fresh prompt.
        const third = verifyWithSystem("解锁隐私任务");
        expect(pending).toHaveLength(2);
        pending[1].callback(null, "RESULT=Canceled", "");
        await expect(third).resolves.toEqual({ status: "cancelled" });
    });
});

describe("macOS Touch ID through @electron/remote (spec §23.7.2)", () => {
    beforeEach(() => {
        setPlatform("darwin");
    });

    it("reports available only when canPromptTouchID() is true", async () => {
        setWindowRequire({ "@electron/remote": { systemPreferences: { canPromptTouchID: () => true } } });
        await expect(checkSystemVerifyAvailability()).resolves.toBe("available");

        setWindowRequire({ "@electron/remote": { systemPreferences: { canPromptTouchID: () => false } } });
        await expect(checkSystemVerifyAvailability()).resolves.toBe("not-configured");

        setWindowRequire({ "@electron/remote": {} });
        await expect(checkSystemVerifyAvailability()).resolves.toBe("unsupported");
    });

    it("resolves ok when promptTouchID resolves", async () => {
        const promptTouchID = vi.fn(async () => undefined);
        setWindowRequire({
            "@electron/remote": {
                systemPreferences: { canPromptTouchID: () => true, promptTouchID }
            }
        });
        await expect(verifyWithSystem("Unlock private tasks")).resolves.toEqual({ status: "ok" });
        expect(promptTouchID).toHaveBeenCalledWith("Unlock private tasks");
    });

    it("maps a rejected prompt to cancelled while Touch ID is still available, otherwise unavailable", async () => {
        const promptTouchID = vi.fn(async () => {
            throw new Error("user cancelled");
        });
        setWindowRequire({
            "@electron/remote": {
                systemPreferences: { canPromptTouchID: () => true, promptTouchID }
            }
        });
        await expect(verifyWithSystem("Unlock private tasks")).resolves.toEqual({ status: "cancelled" });

        setWindowRequire({
            "@electron/remote": {
                systemPreferences: { canPromptTouchID: () => false, promptTouchID }
            }
        });
        await expect(verifyWithSystem("Unlock private tasks")).resolves.toEqual({ status: "unavailable" });
    });

    it("maps a missing systemPreferences API to unavailable", async () => {
        setWindowRequire({ "@electron/remote": {} });
        await expect(verifyWithSystem("Unlock private tasks")).resolves.toEqual({ status: "unavailable" });
    });
});

describe("systemVerifyUiState (spec §23.4.3 status table)", () => {
    it("row 1: available + no binding → settings enable, no unlock button, no hint, no direct toolbar", () => {
        expect(systemVerifyUiState("available", "none")).toEqual({
            settings: "enable",
            unlockButton: false,
            staleHint: false,
            toolbarDirect: false
        });
    });

    it("row 2: available + active binding → settings disable, unlock button, direct toolbar", () => {
        expect(systemVerifyUiState("available", "active")).toEqual({
            settings: "disable",
            unlockButton: true,
            staleHint: false,
            toolbarDirect: true
        });
    });

    it("row 3: available + broken binding → settings re-enable with stale hint, no unlock button, no direct toolbar", () => {
        expect(systemVerifyUiState("available", "stale")).toEqual({
            settings: "enable-stale",
            unlockButton: false,
            staleHint: true,
            toolbarDirect: false
        });
    });

    it.each(["not-configured", "device-not-present", "disabled-by-policy", "unsupported"] as const)(
        "row 4/5: %s → settings disabled with the unavailable note, no unlock button, no direct toolbar",
        (availability) => {
            expect(systemVerifyUiState(availability, "none")).toEqual({
                settings: "disabled",
                unlockButton: false,
                staleHint: false,
                toolbarDirect: false
            });
            expect(systemVerifyUiState(availability, "active")).toEqual({
                settings: "disabled",
                unlockButton: false,
                staleHint: true,
                toolbarDirect: false
            });
            expect(systemVerifyUiState(availability, "stale")).toEqual({
                settings: "disabled",
                unlockButton: false,
                staleHint: true,
                toolbarDirect: false
            });
        }
    );
});
