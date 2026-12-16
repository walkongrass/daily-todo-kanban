import { writable, type Readable } from "svelte/store";
import { post } from "@/api";

/** Package name used by the SiYuan bazaar for this plugin. */
export const UPDATE_PACKAGE_NAME = "daily-todo-kanban";
/** Automatic check TTL: opening the board within this window reuses the cache. */
export const UPDATE_CHECK_TTL_MS = 30 * 60 * 1000;
/** Manual refresh (desktop 刷新 button) re-check debounce. */
export const UPDATE_REFRESH_DEBOUNCE_MS = 30 * 1000;
/** localStorage key holding the last check attempt and latest version. */
export const UPDATE_CACHE_KEY = "siyuan-todo-kanban-update-check-v1";
/** Failure reason shown in the toast is truncated to this many characters. */
export const UPDATE_REASON_MAX_LENGTH = 60;

export type UpdatePhase = "idle" | "checking" | "available" | "updating" | "failed";

export interface PluginUpdateState {
    phase: UpdatePhase;
    currentVersion: string;
    latestVersion: string;
    /** Failure reason for the last update attempt ("" when healthy). */
    error: string;
    /** ISO timestamp of the last check attempt ("" when never checked). */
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
        const direct = versionOf(record);
        if (direct !== null) {
            return direct;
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

/** Shortens a kernel/network failure reason for the toast (<= 60 chars). */
export function truncateUpdateReason(reason: string, max: number = UPDATE_REASON_MAX_LENGTH): string {
    const flat = (reason ?? "").replace(/\s+/g, " ").trim();
    if (flat === "") {
        return "";
    }
    const chars = Array.from(flat);
    return chars.length <= max ? flat : chars.slice(0, max).join("");
}

// ---- Throttle cache ----

export interface UpdateCache {
    /** Epoch ms of the last check attempt (success or failure). */
    checkedAt: number;
    /** Last successfully fetched latest version ("" when unknown). */
    latest: string;
    /** Version already updated to in this browser (never offered again). */
    handledVersion?: string;
}

export interface CacheStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

function defaultStorage(): CacheStorage | null {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

// ---- Controller ----

export interface PluginUpdateControllerOptions {
    currentVersion: string;
    frontend: string;
    transport?: UpdateTransport;
    now?: () => Date;
    ttlMs?: number;
    refreshDebounceMs?: number;
    cacheKey?: string;
    /** Pass null to disable persistence (privacy mode / tests). */
    storage?: CacheStorage | null;
    packageName?: string;
}

export interface PluginUpdateController {
    subscribe: Readable<PluginUpdateState>["subscribe"];
    getState(): PluginUpdateState;
    /**
     * Automatic check when the board opens: within the 30-minute TTL the
     * cached latest version decides without a request; failures stay silent.
     */
    check(): Promise<void>;
    /** Desktop 刷新: re-checks ignoring the TTL, debounced for 30s. */
    checkForRefresh(): Promise<void>;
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
    return String(error ?? "");
}

export function createPluginUpdateController(
    options: PluginUpdateControllerOptions
): PluginUpdateController {
    const transport = options.transport ?? post;
    const frontend = options.frontend;
    const packageName = options.packageName ?? UPDATE_PACKAGE_NAME;
    const ttlMs = options.ttlMs ?? UPDATE_CHECK_TTL_MS;
    const refreshDebounceMs = options.refreshDebounceMs ?? UPDATE_REFRESH_DEBOUNCE_MS;
    const cacheKey = options.cacheKey ?? UPDATE_CACHE_KEY;
    const storage = options.storage === undefined ? defaultStorage() : options.storage;
    const now = options.now ?? (() => new Date());

    const store = writable<PluginUpdateState>(initialUpdateState(options.currentVersion));
    let state = initialUpdateState(options.currentVersion);
    let checkInFlight: Promise<void> | null = null;
    let lastRefreshCheckMs: number | null = null;
    let handledVersion = "";

    const publish = (next: PluginUpdateState): void => {
        state = next;
        store.set(state);
    };

    const readCache = (): UpdateCache | null => {
        if (storage === null) {
            return null;
        }
        try {
            const raw = storage.getItem(cacheKey);
            if (raw === null || raw === "") {
                return null;
            }
            const parsed = JSON.parse(raw) as Partial<UpdateCache> | null;
            if (parsed === null || typeof parsed !== "object") {
                return null;
            }
            const checkedAt = typeof parsed.checkedAt === "number" && Number.isFinite(parsed.checkedAt) ? parsed.checkedAt : NaN;
            if (Number.isNaN(checkedAt)) {
                return null;
            }
            return {
                checkedAt,
                latest: typeof parsed.latest === "string" ? parsed.latest : "",
                handledVersion: typeof parsed.handledVersion === "string" ? parsed.handledVersion : ""
            };
        } catch {
            return null;
        }
    };

    const writeCache = (cache: UpdateCache): void => {
        if (storage === null) {
            return;
        }
        try {
            storage.setItem(cacheKey, JSON.stringify(cache));
        } catch {
            // Storage unavailable/full: fall back to no cache.
        }
    };

    const initialCache = readCache();
    if (initialCache?.handledVersion) {
        handledVersion = initialCache.handledVersion;
    }

    const applyLatest = (latest: string, checkedAtMs: number, handled: string): void => {
        const offer =
            latest !== "" &&
            isNewerVersion(latest, state.currentVersion) &&
            (handled === "" || isNewerVersion(latest, handled));
        publish({
            ...state,
            phase: offer ? "available" : "idle",
            latestVersion: offer ? latest : "",
            error: "",
            lastCheckedAt: new Date(checkedAtMs).toISOString()
        });
    };

    const runCheck = async (bypassTtl: boolean): Promise<void> => {
        if (checkInFlight !== null) {
            return checkInFlight;
        }
        if (state.phase === "updating") {
            return;
        }
        const startedMs = now().getTime();
        const cached = readCache();
        if (!bypassTtl && cached !== null && startedMs - cached.checkedAt >= 0 && startedMs - cached.checkedAt < ttlMs) {
            applyLatest(cached.latest, cached.checkedAt, cached.handledVersion || handledVersion);
            return;
        }

        const previous = state;
        const keepVisible = previous.phase === "available" || previous.phase === "failed";
        if (!keepVisible) {
            publish({ ...state, phase: "checking", error: "" });
        }
        checkInFlight = (async () => {
            try {
                const latest = await fetchLatestPluginVersion(transport, frontend, packageName);
                const checkedMs = now().getTime();
                const baseHandled = cached?.handledVersion || handledVersion;
                if (latest === null) {
                    // Empty/unparseable bazaar data: silent failure; remember the
                    // attempt so the TTL does not hammer the kernel.
                    writeCache({
                        checkedAt: checkedMs,
                        latest: cached?.latest ?? "",
                        handledVersion: baseHandled
                    });
                    publish(keepVisible ? previous : { ...previous, phase: "idle" });
                    return;
                }
                writeCache({ checkedAt: checkedMs, latest, handledVersion: baseHandled });
                applyLatest(latest, checkedMs, baseHandled);
            } catch {
                // Offline / bazaar cache unavailable: silent, no toast.
                const failedMs = now().getTime();
                writeCache({
                    checkedAt: failedMs,
                    latest: cached?.latest ?? "",
                    handledVersion: cached?.handledVersion || handledVersion
                });
                publish(keepVisible ? previous : { ...previous, phase: "idle" });
            }
        })();
        try {
            await checkInFlight;
        } finally {
            checkInFlight = null;
        }
    };

    return {
        subscribe: store.subscribe,

        getState(): PluginUpdateState {
            return state;
        },

        check(): Promise<void> {
            return runCheck(false);
        },

        checkForRefresh(): Promise<void> {
            const nowMs = now().getTime();
            if (lastRefreshCheckMs !== null && nowMs - lastRefreshCheckMs < refreshDebounceMs) {
                return Promise.resolve();
            }
            lastRefreshCheckMs = nowMs;
            return runCheck(true);
        },

        async update(): Promise<boolean> {
            if (state.phase !== "available" && state.phase !== "failed") {
                return false;
            }
            const target = state.latestVersion;
            publish({ ...state, phase: "updating", error: "" });
            try {
                await requestPluginUpdate(transport, frontend, packageName);
                handledVersion = target;
                const completedMs = now().getTime();
                writeCache({
                    checkedAt: completedMs,
                    latest: target,
                    handledVersion: target
                });
                // Hidden: the updated version is never offered again.
                publish({ ...state, phase: "idle", latestVersion: "", error: "" });
                return true;
            } catch (error) {
                publish({ ...state, phase: "failed", error: errorText(error) });
                return false;
            }
        }
    };
}
