import { get } from "svelte/store";
import { describe, expect, it, vi } from "vitest";
import {
    UPDATE_CACHE_KEY,
    UPDATE_CHECK_TTL_MS,
    UPDATE_PACKAGE_NAME,
    UPDATE_REFRESH_DEBOUNCE_MS,
    UPDATE_REASON_MAX_LENGTH,
    UPDATE_SUCCESS_KEY,
    compareVersions,
    createPluginUpdateController,
    detectAvailableUpdate,
    extractBazaarVersion,
    fetchLatestPluginVersion,
    initialUpdateState,
    isNewerVersion,
    parseUpdatedPackage,
    parseVersion,
    requestPluginUpdate,
    truncateUpdateReason,
    type CacheStorage,
    type UpdateTransport
} from "@/model/pluginUpdate";

describe("version comparison", () => {
    it("parses plain, v-prefixed, partial and prerelease versions", () => {
        expect(parseVersion("1.5.7")).toEqual({ core: [1, 5, 7], pre: "" });
        expect(parseVersion("v1.5")).toEqual({ core: [1, 5, 0], pre: "" });
        expect(parseVersion("1")).toEqual({ core: [1, 0, 0], pre: "" });
        expect(parseVersion("1.5.7-beta.1")).toEqual({ core: [1, 5, 7], pre: "beta.1" });
        expect(parseVersion("1.5.7+build.9")).toEqual({ core: [1, 5, 7], pre: "" });
        expect(parseVersion("")).toBeNull();
        expect(parseVersion("latest")).toBeNull();
        expect(parseVersion("1.5.x")).toBeNull();
    });

    it("orders versions numerically, including multi-digit segments", () => {
        expect(compareVersions("1.5.7", "1.5.6")).toBe(1);
        expect(compareVersions("1.5.6", "1.5.7")).toBe(-1);
        expect(compareVersions("1.5.6", "1.5.6")).toBe(0);
        expect(compareVersions("v1.5.6", "1.5.6")).toBe(0);
        expect(compareVersions("1.5.10", "1.5.7")).toBe(1);
        expect(compareVersions("1.6.0", "1.5.99")).toBe(1);
        expect(compareVersions("2.0.0", "1.99.99")).toBe(1);
        expect(compareVersions("1.5.7-rc.1", "1.5.7")).toBe(-1);
        expect(compareVersions("1.5.7", "1.5.7-rc.1")).toBe(1);
        expect(compareVersions("bad", "1.5.6")).toBeNull();
    });

    it("only reports an update for a strictly newer valid version", () => {
        expect(isNewerVersion("1.5.7", "1.5.6")).toBe(true);
        expect(isNewerVersion("1.5.10", "1.5.7")).toBe(true);
        expect(isNewerVersion("1.5.6", "1.5.6")).toBe(false);
        expect(isNewerVersion("1.5.5", "1.5.6")).toBe(false);
        expect(isNewerVersion("not-a-version", "1.5.6")).toBe(false);
        expect(isNewerVersion("1.6.0", "not-a-version")).toBe(false);
    });
});

describe("truncateUpdateReason", () => {
    it("collapses whitespace, trims and keeps short reasons intact", () => {
        expect(truncateUpdateReason("  network   timeout \n")).toBe("network timeout");
        expect(truncateUpdateReason("")).toBe("");
        expect(truncateUpdateReason("   ")).toBe("");
    });

    it("caps long reasons at 60 characters", () => {
        const long = "失".repeat(80);
        const result = truncateUpdateReason(long);
        expect(Array.from(result)).toHaveLength(UPDATE_REASON_MAX_LENGTH);
        expect(result).toBe("失".repeat(60));
    });
});

describe("getUpdatedPackage parsing", () => {
    const hit = {
        installed: { name: UPDATE_PACKAGE_NAME, version: "1.5.4", disallowUpdate: false },
        available: { name: UPDATE_PACKAGE_NAME, version: "1.5.5", disallowUpdate: false }
    };

    it("extracts a matching outdated plugin with its kernel versions", () => {
        expect(parseUpdatedPackage({ plugins: [hit], widgets: [], icons: [] })).toEqual({
            latestVersion: "1.5.5",
            currentVersion: "1.5.4",
            disallowUpdate: false
        });
    });

    it("reports disallowUpdate from the available entry", () => {
        const blocked = { ...hit, available: { ...hit.available, disallowUpdate: true } };
        expect(parseUpdatedPackage({ plugins: [blocked] })?.disallowUpdate).toBe(true);
    });

    it("returns null for empty, unrelated or malformed payloads", () => {
        expect(parseUpdatedPackage({ plugins: [] })).toBeNull();
        expect(parseUpdatedPackage({ plugins: [{ installed: { name: "other" }, available: { name: "other", version: "2.0.0" } }] })).toBeNull();
        expect(parseUpdatedPackage({ plugins: [{ installed: { name: UPDATE_PACKAGE_NAME, version: "1.5.4" }, available: { name: UPDATE_PACKAGE_NAME } }] })).toBeNull();
        expect(parseUpdatedPackage({ plugins: [null] })).toBeNull();
        expect(parseUpdatedPackage(null)).toBeNull();
        expect(parseUpdatedPackage({})).toBeNull();
        expect(parseUpdatedPackage([])).toBeNull();
    });

    it("queries getUpdatedPackage with only the frontend", async () => {
        const transport = vi.fn().mockResolvedValue({ plugins: [hit] });
        const detected = await detectAvailableUpdate(transport, "desktop");
        expect(detected).toEqual({ latestVersion: "1.5.5", currentVersion: "1.5.4", disallowUpdate: false });
        expect(transport).toHaveBeenCalledWith("/api/bazaar/getUpdatedPackage", { frontend: "desktop" });
    });
});

describe("getBazaarPlugin helpers", () => {
    it("reads common response shapes", () => {
        expect(extractBazaarVersion({ version: "1.5.7" })).toBe("1.5.7");
        expect(
            extractBazaarVersion([
                { name: "other", version: "9.0.0" },
                { name: UPDATE_PACKAGE_NAME, version: "1.5.7" }
            ])
        ).toBe("1.5.7");
        expect(extractBazaarVersion({ packages: [{ name: UPDATE_PACKAGE_NAME, version: "1.5.8" }] })).toBe(
            "1.5.8"
        );
        expect(extractBazaarVersion([{ name: UPDATE_PACKAGE_NAME, version: "1.5.7" }])).toBe("1.5.7");
        expect(extractBazaarVersion({ name: UPDATE_PACKAGE_NAME, version: " 1.5.10 " })).toBe("1.5.10");
    });

    it("returns null when no version can be found", () => {
        expect(extractBazaarVersion(null)).toBeNull();
        expect(extractBazaarVersion("1.5.7")).toBeNull();
        expect(extractBazaarVersion({})).toBeNull();
        expect(extractBazaarVersion([{ name: "other", version: "1.0.0" }, { name: "x" }])).toBeNull();
        expect(extractBazaarVersion({ version: "" })).toBeNull();
    });

    it("always passes keyword=packageName to getBazaarPlugin", async () => {
        const transport = vi.fn().mockResolvedValue({ packages: [{ name: UPDATE_PACKAGE_NAME, version: "1.5.7" }] });
        const latest = await fetchLatestPluginVersion(transport, "desktop");
        expect(latest).toBe("1.5.7");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/getBazaarPlugin", {
            frontend: "desktop",
            keyword: UPDATE_PACKAGE_NAME
        });
    });
});

describe("update transport call", () => {
    it("sends the exact updateBazaarPackage payload including keyword", async () => {
        const transport = vi.fn().mockResolvedValue(null);
        await requestPluginUpdate(transport, "desktop");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/updateBazaarPackage", {
            packageType: "plugins",
            packageName: UPDATE_PACKAGE_NAME,
            frontend: "desktop",
            keyword: UPDATE_PACKAGE_NAME
        });
    });
});

type TestTransport = UpdateTransport & { calls: Array<{ url: string; body?: Record<string, unknown> }> };

function updatedPackage(current = "1.5.6", latest = "1.5.7", disallowUpdate = false) {
    return {
        plugins: [
            {
                installed: { name: UPDATE_PACKAGE_NAME, version: current, disallowUpdate: false },
                available: { name: UPDATE_PACKAGE_NAME, version: latest, disallowUpdate }
            }
        ]
    };
}

function makeTransport(
    handlers: {
        check?: () => Promise<unknown>;
        update?: () => Promise<unknown>;
    } = {}
): TestTransport {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const transport = (async (url: string, body?: Record<string, unknown>) => {
        calls.push({ url, body });
        if (url === "/api/bazaar/getUpdatedPackage") {
            return handlers.check ? handlers.check() : updatedPackage();
        }
        if (url === "/api/bazaar/updateBazaarPackage") {
            return handlers.update ? handlers.update() : null;
        }
        throw new Error(`unexpected url ${url}`);
    }) as TestTransport;
    transport.calls = calls;
    return transport;
}

function memoryStorage(initial: Record<string, string> = {}): CacheStorage & { store: Record<string, string> } {
    const store = { ...initial };
    return {
        store,
        getItem(key: string) {
            return key in store ? store[key] : null;
        },
        setItem(key: string, value: string) {
            store[key] = value;
        },
        removeItem(key: string) {
            delete store[key];
        }
    };
}

function clock(start = "2026-12-16T05:10:00.000Z"): { now: () => Date; advance: (ms: number) => void } {
    let current = new Date(start).getTime();
    return {
        now: () => new Date(current),
        advance: (ms: number) => {
            current += ms;
        }
    };
}

describe("plugin update controller", () => {
    it("starts idle and hidden with the build version fallback", () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport(),
            storage: null
        });
        expect(get(controller)).toEqual({
            phase: "idle",
            currentVersion: "1.5.6",
            latestVersion: "",
            error: "",
            lastCheckedAt: ""
        });
        expect(initialUpdateState("1.5.6").phase).toBe("idle");
    });

    it("moves to available using the kernel-reported versions", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({ check: async () => updatedPackage("1.5.4", "1.5.5") });
        const controller = createPluginUpdateController({
            // Build constant may differ from the kernel-scanned manifest.
            currentVersion: "0.1.0-test",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(get(controller)).toEqual({
            phase: "available",
            currentVersion: "1.5.4",
            latestVersion: "1.5.5",
            error: "",
            lastCheckedAt: "2026-12-16T05:10:00.000Z"
        });
        expect(transport.calls).toEqual([
            { url: "/api/bazaar/getUpdatedPackage", body: { frontend: "desktop" } }
        ]);
        expect(JSON.parse(storage.store[UPDATE_CACHE_KEY])).toMatchObject({
            checkedAt: new Date("2026-12-16T05:10:00.000Z").getTime(),
            latest: "1.5.5"
        });
    });

    it("stays idle when the kernel reports no outdated package", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({ check: async () => ({ plugins: [], widgets: [] }) }),
            storage: null
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
        expect(get(controller).lastCheckedAt).not.toBe("");
    });

    it("hides the pill when disallowUpdate is true (new version needs a newer SiYuan)", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({ check: async () => updatedPackage("1.5.6", "1.5.7", true) }),
            storage: memoryStorage()
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
    });

    it("fails silently when the kernel is offline and records the attempt", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({
            check: async () => {
                throw new Error("bazaar is offline");
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        let state = get(controller);
        expect(state.phase).toBe("idle");
        expect(state.error).toBe("");
        expect(state.lastCheckedAt).toBe("");
        expect(JSON.parse(storage.store[UPDATE_CACHE_KEY])).toMatchObject({
            checkedAt: new Date("2026-12-16T05:10:00.000Z").getTime(),
            latest: ""
        });

        // Within the TTL a failed attempt is cached too: no second request.
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        state = get(controller);
        expect(state.phase).toBe("idle");

        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(transport.calls).toHaveLength(2);
    });

    it("reuses the cached latest version within the 30-minute TTL without requesting", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({ check: async () => updatedPackage("1.5.6", "1.5.7") });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(transport.calls).toHaveLength(1);

        c.advance(10 * 60 * 1000);
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("1.5.7");

        // A fresh controller (board reopened within the TTL) uses the cache too.
        const reopened = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await reopened.check();
        expect(transport.calls).toHaveLength(1);
        expect(get(reopened).phase).toBe("available");

        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(transport.calls).toHaveLength(2);
    });

    it("keeps a shown update when a later check fails", async () => {
        const c = clock();
        let fail = false;
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({
                check: async () => {
                    if (fail) {
                        throw new Error("offline");
                    }
                    return updatedPackage();
                }
            }),
            now: c.now,
            storage: memoryStorage()
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");
        fail = true;
        c.advance(UPDATE_CHECK_TTL_MS);
        await controller.check();
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("1.5.7");
    });

    it("deduplicates overlapping checks", async () => {
        const gate: { release?: () => void } = {};
        const transport = makeTransport({
            check: () =>
                new Promise((resolve) => {
                    gate.release = () => resolve(updatedPackage());
                })
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            storage: null
        });
        const first = controller.check();
        const second = controller.check();
        gate.release?.();
        await Promise.all([first, second]);
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("available");
    });

    it("re-checks on manual refresh bypassing the TTL, debounced for 30 seconds", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({ check: async () => ({ plugins: [] }) });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(transport.calls).toHaveLength(1);

        await controller.checkForRefresh();
        expect(transport.calls).toHaveLength(2);
        c.advance(10 * 1000);
        await controller.checkForRefresh();
        expect(transport.calls).toHaveLength(2);
        c.advance(UPDATE_REFRESH_DEBOUNCE_MS);
        await controller.checkForRefresh();
        expect(transport.calls).toHaveLength(3);
    });

    it("manual refresh picks up a newly published version even within the TTL", async () => {
        const c = clock();
        const storage = memoryStorage();
        let response: unknown = { plugins: [] };
        const transport = makeTransport({ check: async () => response });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        response = updatedPackage();
        await controller.checkForRefresh();
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("1.5.7");
    });

    it("updates through the kernel, hides the pill, leaves a success marker and never re-offers that version", async () => {
        const c = clock();
        const storage = memoryStorage();
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: async () => null
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        await controller.check();
        expect(get(controller).latestVersion).toBe("1.5.7");
        expect(await controller.update()).toBe(true);
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");
        expect(transport.calls[1]).toEqual({
            url: "/api/bazaar/updateBazaarPackage",
            body: {
                packageType: "plugins",
                packageName: UPDATE_PACKAGE_NAME,
                frontend: "desktop",
                keyword: UPDATE_PACKAGE_NAME
            }
        });
        // Success marker for the reloaded plugin instance.
        expect(JSON.parse(storage.store[UPDATE_SUCCESS_KEY])).toMatchObject({ version: "1.5.7" });

        // Forced refresh after the TTL still hides the handled version.
        c.advance(UPDATE_CHECK_TTL_MS + UPDATE_REFRESH_DEBOUNCE_MS);
        await controller.checkForRefresh();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).latestVersion).toBe("");

        // A fresh controller with the same storage remembers it was handled
        // and can consume the success notice exactly once.
        const reopened = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: c.now,
            storage
        });
        expect(reopened.consumeSuccessNotice()).toBe("1.5.7");
        expect(reopened.consumeSuccessNotice()).toBeNull();
        await reopened.check();
        expect(get(reopened).phase).toBe("idle");
    });

    it("surfaces an update failure with the kernel message and allows a retry", async () => {
        let attempts = 0;
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: async () => {
                attempts += 1;
                if (attempts === 1) {
                    throw new Error("marketplace package update not allowed");
                }
                return null;
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            storage: memoryStorage()
        });
        await controller.check();
        expect(await controller.update()).toBe(false);
        let state = get(controller);
        expect(state.phase).toBe("failed");
        expect(state.error).toContain("not allowed");
        expect(state.latestVersion).toBe("1.5.7");

        expect(await controller.update()).toBe(true);
        state = get(controller);
        expect(state.phase).toBe("idle");
        expect(state.error).toBe("");
        expect(state.latestVersion).toBe("");
        expect(attempts).toBe(2);
    });

    it("ignores update() when no update is offered and while already updating", async () => {
        const gate: { release?: () => void } = {};
        let updateCalls = 0;
        const transport = makeTransport({
            check: async () => updatedPackage(),
            update: () => {
                updateCalls += 1;
                return new Promise((resolve) => {
                    gate.release = () => resolve(null);
                });
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            storage: null
        });
        expect(await controller.update()).toBe(false);
        await controller.check();
        const pending = controller.update();
        expect(get(controller).phase).toBe("updating");
        expect(await controller.update()).toBe(false);
        expect(updateCalls).toBe(1);
        gate.release?.();
        expect(await pending).toBe(true);
    });

    it("passes the frontend through (mobile)", async () => {
        const transport = makeTransport({ check: async () => updatedPackage() });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "mobile",
            transport,
            storage: null
        });
        await controller.check();
        expect(transport.calls[0].body?.frontend).toBe("mobile");
        expect(transport.calls[0].url).toBe("/api/bazaar/getUpdatedPackage");
    });

    it("tolerates corrupt cache content and a throwing storage", async () => {
        const broken = memoryStorage({ [UPDATE_CACHE_KEY]: "{not json" });
        const transport = makeTransport({ check: async () => updatedPackage() });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            storage: broken
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");

        const throwing: CacheStorage = {
            getItem() {
                throw new Error("denied");
            },
            setItem() {
                throw new Error("denied");
            }
        };
        const controller2 = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            storage: throwing
        });
        await controller2.check();
        expect(get(controller2).phase).toBe("available");
        expect(controller2.consumeSuccessNotice()).toBeNull();
    });
});
