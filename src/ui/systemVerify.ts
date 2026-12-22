/**
 * System-native user verification for private-task unlock (spec 1.7.0 §23.4.2 / §23.7).
 *
 * 1.6.0 used WebAuthn, which the SiYuan desktop webview (an IP-literal origin) always rejects
 * with `SecurityError: This is an invalid domain.` (spec §23.1). This service talks to the OS
 * instead:
 * - Windows: WinRT `UserConsentVerifier` (the Windows Hello prompt — fingerprint / face / PIN
 *   is decided by the system) through the fixed system PowerShell 5.1 executable. The prompt
 *   message is passed via the environment (`DTK_HELLO_MSG`), never spliced into the script.
 * - macOS: Electron `systemPreferences.promptTouchID` through `@electron/remote`.
 * - Anything else (mobile webview, browser preview, other platforms) → `unsupported`, and the
 *   password remains the only way to unlock.
 *
 * The plugin never touches or stores biometric templates, and every helper is wrapped in
 * try/catch — it never throws.
 */
import type { SystemVerifyBindingState } from "@/model/privacy";

export type SystemVerifyKind = "windows-hello" | "touch-id" | "unsupported";

/** Availability of the OS verifier (spec §23.4.2). Anything but `available` is shown as 不可用. */
export type SystemVerifyAvailability =
    | "available"
    | "not-configured"
    | "device-not-present"
    | "disabled-by-policy"
    | "unsupported";

export type SystemVerifyResult =
    | { status: "ok" }
    | { status: "cancelled" }
    | { status: "unavailable" }
    | { status: "error"; message: string };

/** How the settings row should render (spec §23.4.3 status table). */
export type SystemVerifySettingsAction = "enable" | "disable" | "enable-stale" | "disabled";

export interface SystemVerifyUiState {
    /** Settings row: enable / turn off / re-enable with the stale hint / disabled + unavailable note. */
    settings: SystemVerifySettingsAction;
    /** Unlock dialog: show the "Verify with Windows Hello / Touch ID" button. */
    unlockButton: boolean;
    /** Unlock dialog: show the stale hint `privacyBiometricStale`. */
    staleHint: boolean;
    /** Toolbar 「解锁」: prompt the OS verifier first instead of opening the unlock dialog. */
    toolbarDirect: boolean;
}

/**
 * Availability + binding already evaluated by the toolbar one-tap flow; passed to the unlock
 * dialog so it can render its system-verification button / stale hint without checking again
 * (spec §23.4.2: "可把刚拿到的可用性结果传给对话框复用").
 */
export interface SystemVerifySnapshot {
    availability: SystemVerifyAvailability;
    binding: SystemVerifyBindingState;
}

/** PowerShell 5.1 is killed after 120 s; the script itself gives up slightly earlier. */
export const SYSTEM_VERIFY_TIMEOUT_MS = 120000;

const WINDOWS_AVAILABILITY_WAIT_MS = 10000;
const WINDOWS_REQUEST_WAIT_MS = 110000;

type NodeRequire = (moduleName: string) => any;

function desktopRequire(): NodeRequire | null {
    try {
        if (typeof process === "undefined" || typeof window === "undefined") {
            return null;
        }
        const req = (window as unknown as { require?: unknown }).require;
        return typeof req === "function" ? (req as NodeRequire) : null;
    } catch {
        return null;
    }
}

function baseEnv(): Record<string, string | undefined> {
    try {
        return typeof process !== "undefined" && process.env ? { ...process.env } : {};
    } catch {
        return {};
    }
}

/** Desktop renderer on Windows → Windows Hello; macOS → Touch ID; everything else unsupported. */
export function systemVerifyKind(): SystemVerifyKind {
    if (desktopRequire() === null) {
        return "unsupported";
    }
    try {
        const platform = typeof process !== "undefined" ? process.platform : "";
        if (platform === "win32") {
            return "windows-hello";
        }
        if (platform === "darwin") {
            return "touch-id";
        }
    } catch {
        // Fall through to unsupported.
    }
    return "unsupported";
}

/** i18n key for the system-verification button on this platform. */
export function systemVerifyLabelKey(): "privacyUseHello" | "privacyUseTouchId" {
    return systemVerifyKind() === "touch-id" ? "privacyUseTouchId" : "privacyUseHello";
}

// ---- Status table (spec §23.4.3) ----

/**
 * Pure mapping from (availability, binding state) to the three user-visible surfaces:
 * settings row, unlock-dialog button / stale hint, toolbar one-tap.
 *
 * | availability | binding | settings     | unlock button | stale hint | toolbar direct |
 * | available    | none    | enable       | no            | no         | no             |
 * | available    | active  | disable      | yes           | no         | yes            |
 * | available    | stale   | enable-stale | no            | yes        | no             |
 * | unavailable  | none    | disabled     | no            | no         | no             |
 * | unavailable  | active  | disabled     | no            | yes        | no             |
 * | unavailable  | stale   | disabled     | no            | yes        | no             |
 */
export function systemVerifyUiState(
    availability: SystemVerifyAvailability,
    binding: SystemVerifyBindingState
): SystemVerifyUiState {
    const available = availability === "available";
    if (available && binding === "active") {
        return { settings: "disable", unlockButton: true, staleHint: false, toolbarDirect: true };
    }
    if (available && binding === "stale") {
        return { settings: "enable-stale", unlockButton: false, staleHint: true, toolbarDirect: false };
    }
    if (available) {
        return { settings: "enable", unlockButton: false, staleHint: false, toolbarDirect: false };
    }
    return { settings: "disabled", unlockButton: false, staleHint: binding !== "none", toolbarDirect: false };
}

// ---- Windows: WinRT UserConsentVerifier through PowerShell 5.1 ----

/**
 * WinRT `UserConsentVerifier` result mapping for `RequestVerificationAsync` (spec §23.7.2):
 * Verified → ok; Canceled / RetriesExhausted / DeviceBusy → cancelled;
 * DeviceNotPresent / NotConfiguredForUser / DisabledByPolicy / timeout / anything unexpected →
 * unavailable (fall back to the password).
 */
export function mapWindowsVerifyResult(value: string): SystemVerifyResult {
    switch (value) {
        case "Verified":
            return { status: "ok" };
        case "Canceled":
        case "RetriesExhausted":
        case "DeviceBusy":
            return { status: "cancelled" };
        case "DeviceNotPresent":
        case "NotConfiguredForUser":
        case "DisabledByPolicy":
            return { status: "unavailable" };
        default:
            return { status: "unavailable" };
    }
}

/**
 * `CheckAvailabilityAsync` mapping (spec §23.4.2): Available → available;
 * NotConfiguredForUser → not-configured; DeviceNotPresent → device-not-present;
 * DisabledByPolicy → disabled-by-policy; anything else (DeviceBusy, Timeout, unknown output)
 * collapses to unsupported, which the UI renders as 不可用 with the password fallback.
 */
export function mapWindowsAvailability(value: string): SystemVerifyAvailability {
    switch (value) {
        case "Available":
            return "available";
        case "NotConfiguredForUser":
            return "not-configured";
        case "DeviceNotPresent":
            return "device-not-present";
        case "DisabledByPolicy":
            return "disabled-by-policy";
        default:
            return "unsupported";
    }
}

const PS_PREAMBLE = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$m=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]",
    "$null=[Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType=WindowsRuntime]"
];

/** Fixed script: prints one `RESULT=<UserConsentVerifierAvailability>` line. */
const PS_SCRIPT_CHECK_AVAILABILITY = [
    ...PS_PREAMBLE,
    "$t=$m.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null,@([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()))",
    `if (-not $t.Wait(${WINDOWS_AVAILABILITY_WAIT_MS})) { Write-Output 'RESULT=Timeout' } else { Write-Output ('RESULT=' + $t.Result.ToString()) }`
].join("; ");

/**
 * Fixed script: prints one `RESULT=<UserConsentVerificationResult>` line. The prompt message
 * comes from `$env:DTK_HELLO_MSG` so user text can never alter the script.
 */
const PS_SCRIPT_REQUEST_VERIFICATION = [
    ...PS_PREAMBLE,
    "$t=$m.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerificationResult]).Invoke($null,@([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync([string]$env:DTK_HELLO_MSG)))",
    `if (-not $t.Wait(${WINDOWS_REQUEST_WAIT_MS})) { Write-Output 'RESULT=Timeout' } else { Write-Output ('RESULT=' + $t.Result.ToString()) }`
].join("; ");

/** Case-insensitive env lookup: a copied `process.env` keeps whatever case the shell used. */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
    if (env[name]) {
        return env[name];
    }
    const wanted = name.toLowerCase();
    for (const key of Object.keys(env)) {
        if (key.toLowerCase() === wanted && env[key]) {
            return env[key];
        }
    }
    return undefined;
}

/** Fixed system executable, never resolved through PATH. */
function windowsPowerShellPath(env: Record<string, string | undefined>): string {
    const root = (envValue(env, "SystemRoot") || envValue(env, "windir") || "C:\\Windows").replace(/[\\/]+$/, "");
    return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

function parseResultLine(stdout: string): string | null {
    const match = /^\s*RESULT=([A-Za-z]+)\s*$/m.exec(stdout);
    return match ? match[1] : null;
}

interface PowerShellOutcome {
    /** The value after `RESULT=` on the script's own output line; null on spawn failure / timeout / junk. */
    result: string | null;
}

function runPowerShell(
    req: NodeRequire,
    env: Record<string, string | undefined>,
    script: string
): Promise<PowerShellOutcome> {
    return new Promise<PowerShellOutcome>((resolve) => {
        try {
            const childProcess = req("child_process");
            if (!childProcess || typeof childProcess.execFile !== "function") {
                resolve({ result: null });
                return;
            }
            const execFile = childProcess.execFile.bind(childProcess);
            execFile(
                windowsPowerShellPath(env),
                ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-Command", script],
                { windowsHide: true, timeout: SYSTEM_VERIFY_TIMEOUT_MS, maxBuffer: 1024 * 1024, env },
                (error: unknown, stdout: unknown) => {
                    if (error) {
                        resolve({ result: null });
                        return;
                    }
                    resolve({ result: parseResultLine(String(stdout ?? "")) });
                }
            );
        } catch {
            resolve({ result: null });
        }
    });
}

async function checkWindowsAvailability(): Promise<SystemVerifyAvailability> {
    const req = desktopRequire();
    if (req === null) {
        return "unsupported";
    }
    const { result } = await runPowerShell(req, baseEnv(), PS_SCRIPT_CHECK_AVAILABILITY);
    return result === null ? "unsupported" : mapWindowsAvailability(result);
}

async function verifyWithWindowsHello(reason: string): Promise<SystemVerifyResult> {
    const req = desktopRequire();
    if (req === null) {
        return { status: "unavailable" };
    }
    const env = { ...baseEnv(), DTK_HELLO_MSG: reason };
    const { result } = await runPowerShell(req, env, PS_SCRIPT_REQUEST_VERIFICATION);
    return result === null ? { status: "unavailable" } : mapWindowsVerifyResult(result);
}

// ---- macOS: Electron Touch ID through @electron/remote ----

function touchIdSystemPreferences(req: NodeRequire): any {
    try {
        const remote = req("@electron/remote");
        return remote?.systemPreferences ?? null;
    } catch {
        return null;
    }
}

function checkTouchIdAvailability(): SystemVerifyAvailability {
    const req = desktopRequire();
    if (req === null) {
        return "unsupported";
    }
    const sp = touchIdSystemPreferences(req);
    if (sp === null || typeof sp.canPromptTouchID !== "function") {
        return "unsupported";
    }
    try {
        return sp.canPromptTouchID() === true ? "available" : "not-configured";
    } catch {
        return "unsupported";
    }
}

async function verifyWithTouchId(reason: string): Promise<SystemVerifyResult> {
    const req = desktopRequire();
    if (req === null) {
        return { status: "unavailable" };
    }
    const sp = touchIdSystemPreferences(req);
    if (sp === null || typeof sp.promptTouchID !== "function") {
        return { status: "unavailable" };
    }
    try {
        await sp.promptTouchID(reason);
        return { status: "ok" };
    } catch {
        try {
            if (typeof sp.canPromptTouchID === "function" && sp.canPromptTouchID() !== true) {
                return { status: "unavailable" };
            }
        } catch {
            return { status: "unavailable" };
        }
        return { status: "cancelled" };
    }
}

// ---- Public API ----

/**
 * Checks whether the OS verifier can be prompted right now (about 0.5 s on Windows; called when
 * the settings row / unlock dialog opens, when enabling, and on a toolbar one-tap attempt — never
 * polled).
 */
export async function checkSystemVerifyAvailability(): Promise<SystemVerifyAvailability> {
    const kind = systemVerifyKind();
    if (kind === "unsupported") {
        return "unsupported";
    }
    try {
        if (kind === "touch-id") {
            return checkTouchIdAvailability();
        }
        return await checkWindowsAvailability();
    } catch {
        return "unsupported";
    }
}

let inFlight: Promise<SystemVerifyResult> | null = null;

/**
 * Asks the OS to verify the user (`reason` is the message shown in the system prompt).
 * Single-flight: while a prompt is up, every caller joins the same promise, so rapid clicks or
 * several entry points can never stack system dialogs. Never rejects.
 */
export function verifyWithSystem(reason: string): Promise<SystemVerifyResult> {
    if (inFlight !== null) {
        return inFlight;
    }
    const run = (async (): Promise<SystemVerifyResult> => {
        const kind = systemVerifyKind();
        if (kind === "unsupported") {
            return { status: "unavailable" };
        }
        try {
            if (kind === "touch-id") {
                return await verifyWithTouchId(reason);
            }
            return await verifyWithWindowsHello(reason);
        } catch (error) {
            return { status: "error", message: error instanceof Error ? error.message : String(error) };
        }
    })();
    inFlight = run;
    void run.then(() => {
        if (inFlight === run) {
            inFlight = null;
        }
    });
    return run;
}
