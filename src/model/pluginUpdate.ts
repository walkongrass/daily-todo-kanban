import { writable, type Readable } from "svelte/store";
import { post } from "@/api";

/** Package name used by the SiYuan bazaar for this plugin. */
export const UPDATE_PACKAGE_NAME = "daily-todo-kanban";
/** Minimum interval between automatic bazaar checks. */
export const UPDATE_CHECK_THROTTLE_MS = 10 * 60 * 1000;

export type UpdatePhase = "idle" | "checking" | "available" | "updating" | "updated" | "failed";

export interface PluginUpdateState {
    phase: UpdatePhase;
    currentVersion: string;
    latestVersion: string;
    /** Failure reason for the last update attempt ("" when healthy). */
    error: string;
    /** ISO timestamp of the last successful check ("" when never checked). */
    lastCheckedAt: string;
}

export function initialUpdateState(currentVersion = ""): PluginUpdateState {
    return {
        phase: "idle",
        currentVersion,
        latestVersion: "",
        error: "",
        lastCheckedAt: ""
    };
}

// ---- Version comparison ----

export interface ParsedVersion {
    core: [number, number, number];
    /** Pre-release identifier without the leading "-" ("" for releases). */
    pre: string;
}

const VERSION_RE = /^v?(\d+(?:\.\d+){0,2})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(raw: string): ParsedVersion | null {
    const match = VERSION_RE.exec(raw.trim());
    if (match === null) {
        return null;
    }
    const parts = match[1].split(".").map(Number);
    while (parts.length < 3) {
        parts.push(0);
    }
    return { core: [parts[0], parts[1], parts[2]], pre: match[2] ?? "" };
}

/**
 * Compares two semantic versions. Returns -1/0/1, or null when either input
 * is not a version. Pre-releases sort below the matching release.
 */
export function compareVersions(left: string, right: string): number | null {
    const a = parseVersion(left);
    const b = parseVersion(right);
    if (a === null || b === null) {
        return null;
    }
    for (let index = 0; index < 3; index += 1) {
        if (a.core[index] !== b.core[index]) {
            return a.core[index] < b.core[index] ? -1 : 1;
        }
    }
    if (a.pre === b.pre) {
        return 0;
    }
    if (a.pre === "") {
        return 1;
    }
    if (b.pre === "") {
        return -1;
    }
    return a.pre < b.pre ? -1 : 1;
}

/** True when `latest` is a valid version strictly newer than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
    const result = compareVersions(latest, current);
    return result !== null && result > 0;
}

// ---- Bazaar API ----

export type UpdateTransport = (url: string, body?: Record<string, unknown>) => Promise<any>;

function versionOf(candidate: unknown): string | null {
    if (candidate === null || typeof candidate !== "object") {
        return null;
    }
    const value = (candidate as { version?: unknown }).version;
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function nameOf(candidate: unknown): string {
    if (candidate === null || typeof candidate !== "object") {
        return "";
    }
    const record = candidate as { name?: unknown; packageName?: unknown };
    if (typeof record.name === "string") {
        return record.name;
    }
    return typeof record.packageName === "string" ? record.packageName : "";
}

/**
 * Extracts the latest bazaar version for `packageName` from the response of
 * /api/bazaar/getBazaarPlugin, tolerating the kernel's array/object shapes.
 */
export function extractBazaarVersion(data: unknown, packageName: string = UPDATE_PACKAGE_NAME): string | null {
    if (Array.isArray(data)) {
        const named = data.find((item) => nameOf(item) === packageName);
        if (named !== undefined) {
            return versionOf(named);
        }
        if (data.length === 1) {
            return versionOf(data[0]);
        }
        const unnamed = data.find((item) => nameOf(item) === "" && versionOf(item) !== null);
        return unnamed === undefined ? null : versionOf(unnamed);
    }
    if (data !== null && typeof data === "object") {
        const record = data as Record<string, unknown>;
        for (const key of ["plugins", "packages", "list", "items"]) {
            if (Array.isArray(record[key])) {
                const nested = extractBazaarVersion(record[key], packageName);
                if (nested !== null) {
                    return nested;
                }
            }
        }
        if (packageName in record) {
            const keyed = versionOf(record[packageName]);
            if (keyed !== null) {
                return keyed;
            }
        }
        if (nameOf(record) === packageName || !Array.isArray(data)) {
            const direct = versionOf(record);
            if (direct !== null) {
                return direct;
            }
        }
    }
    return null;
}

/** Reads the bazaar's latest version for this plugin (null when unknown). */
export async function fetchLatestPluginVersion(
    transport: UpdateTransport,
    frontend: string,
    packageName: string = UPDATE_PACKAGE_NAME
): Promise<string | null> {
    const data = await transport("/api/bazaar/getBazaarPlugin", {
        frontend,
        keyword: packageName
    });
    return extractBazaarVersion(data, packageName);
}

/** Asks the kernel to download and install the bazaar's latest package. */
export async function requestPluginUpdate(
    transport: UpdateTransport,
    frontend: string,
    packageName: string = UPDATE_PACKAGE_NAME
): Promise<void> {
    await transport("/api/bazaar/updateBazaarPackage", {
        packageType: "plugins",
        packageName,
        keyword: "",
        frontend
    });
}

// ---- Controller ----

export interface PluginUpdateControllerOptions {
    currentVersion: string;
    frontend: string;
    transport?: UpdateTransport;
    now?: () => Date;
    throttleMs?: number;
    packageName?: string;
}

export interface PluginUpdateController {
    subscribe: Readable<PluginUpdateState>["subscribe"];
    getState(): PluginUpdateState;
    /** Checks the bazaar unless throttled; silent on failure. */
    check(force?: boolean): Promise<void>;
    /** Runs the kernel update; resolves true on success. */
    update(): Promise<boolean>;
}

function errorText(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    if (error !== null && typeof error === "object" && "msg" in error) {
        return String((error as { msg?: unknown }).msg ?? "");
    }
    return String(error);
}

export function createPluginUpdateController(
    options: PluginUpdateControllerOptions
): PluginUpdateController {
    const transport = options.transport ?? post;
    const frontend = options.frontend;
    const packageName = options.packageName ?? UPDATE_PACKAGE_NAME;
    const throttleMs = options.throttleMs ?? UPDATE_CHECK_THROTTLE_MS;
    const now = options.now ?? (() => new Date());

    const store = writable<PluginUpdateState>(initialUpdateState(options.currentVersion));
    let state = initialUpdateState(options.currentVersion);
    let lastCheckMs: number | null = null;
    let checkInFlight: Promise<void> | null = null;

    const publish = (next: PluginUpdateState): void => {
        state = next;
        store.set(state);
    };

    return {
        subscribe: store.subscribe,

        getState(): PluginUpdateState {
            return state;
        },

        async check(force = false): Promise<void> {
            if (checkInFlight !== null) {
                return checkInFlight;
            }
            if (state.phase === "updating" || state.phase === "updated") {
                return;
            }
            const nowMs = now().getTime();
            if (!force && lastCheckMs !== null && nowMs - lastCheckMs < throttleMs) {
                return;
            }
            const previous = state;
            checkInFlight = (async () => {
                publish({ ...state, phase: "checking", error: "" });
                try {
                    const latest = await fetchLatestPluginVersion(transport, frontend, packageName);
                    lastCheckMs = now().getTime();
                    const lastCheckedAt = now().toISOString();
                    if (latest !== null && isNewerVersion(latest, state.currentVersion)) {
                        publish({
                            ...state,
                            phase: "available",
                            latestVersion: latest,
                            error: "",
                            lastCheckedAt
                        });
                    } else {
                        publish({
                            ...state,
                            phase: "idle",
                            latestVersion: latest ?? "",
                            error: "",
                            lastCheckedAt
                        });
                    }
                } catch {
                    // Offline / bazaar cache unavailable: fail silently, keep any
                    // previously shown update notice, and let the next trigger retry.
                    publish({
                        ...previous,
                        phase: previous.phase === "checking" ? "idle" : previous.phase
                    });
                }
            })();
            try {
                await checkInFlight;
            } finally {
                checkInFlight = null;
            }
        },

        async update(): Promise<boolean> {
            if (state.phase !== "available" && state.phase !== "failed") {
                return false;
            }
            publish({ ...state, phase: "updating", error: "" });
            try {
                await requestPluginUpdate(transport, frontend, packageName);
                publish({ ...state, phase: "updated", error: "" });
                return true;
            } catch (error) {
                publish({ ...state, phase: "failed", error: errorText(error) });
                return false;
            }
        }
    };
}
