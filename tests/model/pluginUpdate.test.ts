import { get } from "svelte/store";
import { describe, expect, it, vi } from "vitest";
import {
    UPDATE_CHECK_THROTTLE_MS,
    UPDATE_PACKAGE_NAME,
    compareVersions,
    createPluginUpdateController,
    extractBazaarVersion,
    fetchLatestPluginVersion,
    initialUpdateState,
    isNewerVersion,
    parseVersion,
    requestPluginUpdate,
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
        expect(compareVersions("1.5.10", "1.5.9")).toBe(1);
        expect(compareVersions("1.6.0", "1.5.99")).toBe(1);
        expect(compareVersions("2.0.0", "1.99.99")).toBe(1);
        expect(compareVersions("1.5.7-beta.1", "1.5.7")).toBe(-1);
        expect(compareVersions("1.5.7", "1.5.7-beta.1")).toBe(1);
        expect(compareVersions("bad", "1.5.6")).toBeNull();
    });

    it("only reports an update for a strictly newer valid version", () => {
        expect(isNewerVersion("1.5.7", "1.5.6")).toBe(true);
        expect(isNewerVersion("1.5.10", "1.5.6")).toBe(true);
        expect(isNewerVersion("1.5.6", "1.5.6")).toBe(false);
        expect(isNewerVersion("1.5.5", "1.5.6")).toBe(false);
        expect(isNewerVersion("not-a-version", "1.5.6")).toBe(false);
        expect(isNewerVersion("1.6.0", "not-a-version")).toBe(false);
    });
});

describe("extractBazaarVersion", () => {
    it("reads common response shapes", () => {
        expect(extractBazaarVersion({ version: "1.5.7" })).toBe("1.5.7");
        expect(
            extractBazaarVersion([
                { name: "other", version: "9.0.0" },
                { name: UPDATE_PACKAGE_NAME, version: "1.5.7" }
            ])
        ).toBe("1.5.7");
        expect(extractBazaarVersion([{ name: UPDATE_PACKAGE_NAME, version: "1.5.7" }])).toBe("1.5.7");
        expect(extractBazaarVersion([{ version: "1.5.7" }])).toBe("1.5.7");
        expect(extractBazaarVersion({ plugins: [{ name: UPDATE_PACKAGE_NAME, version: "1.5.8" }] })).toBe(
            "1.5.8"
        );
        expect(extractBazaarVersion({ [UPDATE_PACKAGE_NAME]: { version: "1.5.9" } })).toBe("1.5.9");
        expect(extractBazaarVersion({ name: UPDATE_PACKAGE_NAME, version: " 1.5.10 " })).toBe("1.5.10");
    });

    it("returns null when no version can be found", () => {
        expect(extractBazaarVersion(null)).toBeNull();
        expect(extractBazaarVersion("1.5.7")).toBeNull();
        expect(extractBazaarVersion({})).toBeNull();
        expect(extractBazaarVersion([{ name: "other", version: "1.0.0" }, { name: "x" }])).toBeNull();
        expect(extractBazaarVersion({ version: "" })).toBeNull();
    });
});

describe("bazaar transport calls", () => {
    it("queries getBazaarPlugin with the frontend and keyword", async () => {
        const transport = vi.fn().mockResolvedValue({ name: UPDATE_PACKAGE_NAME, version: "1.5.7" });
        const latest = await fetchLatestPluginVersion(transport, "desktop");
        expect(latest).toBe("1.5.7");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/getBazaarPlugin", {
            frontend: "desktop",
            keyword: UPDATE_PACKAGE_NAME
        });
    });

    it("calls updateBazaarPackage with the marketplace update payload", async () => {
        const transport = vi.fn().mockResolvedValue(null);
        await requestPluginUpdate(transport, "desktop");
        expect(transport).toHaveBeenCalledWith("/api/bazaar/updateBazaarPackage", {
            packageType: "plugins",
            packageName: UPDATE_PACKAGE_NAME,
            keyword: "",
            frontend: "desktop"
        });
    });
});

function makeTransport(
    handlers: {
        check?: () => Promise<unknown>;
        update?: () => Promise<unknown>;
    } = {}
): UpdateTransport & { calls: Array<{ url: string; body?: Record<string, unknown> }> } {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const transport = (async (url: string, body?: Record<string, unknown>) => {
        calls.push({ url, body });
        if (url === "/api/bazaar/getBazaarPlugin") {
            return handlers.check ? handlers.check() : { version: "1.5.7" };
        }
        if (url === "/api/bazaar/updateBazaarPackage") {
            return handlers.update ? handlers.update() : null;
        }
        throw new Error(`unexpected url ${url}`);
    }) as UpdateTransport & { calls: typeof calls };
    transport.calls = calls;
    return transport;
}

describe("plugin update controller", () => {
    it("starts idle and hidden with the current version", () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport()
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

    it("moves to available when the bazaar has a newer version", async () => {
        const now = () => new Date("2026-12-16T05:10:00.000Z");
        const transport = makeTransport({ check: async () => ({ version: "1.5.7" }) });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now
        });
        await controller.check();
        expect(get(controller)).toEqual({
            phase: "available",
            currentVersion: "1.5.6",
            latestVersion: "1.5.7",
            error: "",
            lastCheckedAt: "2026-12-16T05:10:00.000Z"
        });
        expect(transport.calls).toEqual([
            {
                url: "/api/bazaar/getBazaarPlugin",
                body: { frontend: "desktop", keyword: UPDATE_PACKAGE_NAME }
            }
        ]);
    });

    it("stays idle when the installed version is already the latest", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({ check: async () => ({ version: "1.5.6" }) })
        });
        await controller.check();
        expect(get(controller).phase).toBe("idle");
        expect(get(controller).lastCheckedAt).not.toBe("");
    });

    it("fails silently when the bazaar is unreachable", async () => {
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({
                check: async () => {
                    throw new Error("offline");
                }
            })
        });
        await controller.check();
        const state = get(controller);
        expect(state.phase).toBe("idle");
        expect(state.error).toBe("");
        expect(state.lastCheckedAt).toBe("");
    });

    it("keeps a shown update when a later silent check fails", async () => {
        let fail = false;
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport: makeTransport({
                check: async () => {
                    if (fail) {
                        throw new Error("offline");
                    }
                    return { version: "1.5.7" };
                }
            })
        });
        await controller.check();
        expect(get(controller).phase).toBe("available");
        fail = true;
        await controller.check(true);
        expect(get(controller).phase).toBe("available");
        expect(get(controller).latestVersion).toBe("1.5.7");
    });

    it("throttles repeated automatic checks but allows a forced one", async () => {
        let clock = new Date("2026-12-16T05:10:00.000Z").getTime();
        const transport = makeTransport({ check: async () => ({ version: "1.5.6" }) });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport,
            now: () => new Date(clock)
        });
        await controller.check();
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        clock += UPDATE_CHECK_THROTTLE_MS - 1;
        await controller.check();
        expect(transport.calls).toHaveLength(1);
        await controller.check(true);
        expect(transport.calls).toHaveLength(2);
        clock += UPDATE_CHECK_THROTTLE_MS;
        await controller.check();
        expect(transport.calls).toHaveLength(3);
    });

    it("deduplicates overlapping checks", async () => {
        const gate: { release?: () => void } = {};
        const transport = makeTransport({
            check: () =>
                new Promise((resolve) => {
                    gate.release = () => resolve({ version: "1.5.7" });
                })
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport
        });
        const first = controller.check();
        const second = controller.check(true);
        gate.release?.();
        await Promise.all([first, second]);
        expect(transport.calls).toHaveLength(1);
        expect(get(controller).phase).toBe("available");
    });

    it("updates through the kernel and reports updated", async () => {
        const transport = makeTransport({
            check: async () => ({ version: "1.5.7" }),
            update: async () => null
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport
        });
        await controller.check();
        expect(await controller.update()).toBe(true);
        expect(get(controller).phase).toBe("updated");
        expect(transport.calls[1]).toEqual({
            url: "/api/bazaar/updateBazaarPackage",
            body: {
                packageType: "plugins",
                packageName: UPDATE_PACKAGE_NAME,
                keyword: "",
                frontend: "desktop"
            }
        });
        // Already updated: no further check or update.
        await controller.check(true);
        expect(await controller.update()).toBe(false);
        expect(transport.calls).toHaveLength(2);
    });

    it("surfaces an update failure and allows a retry", async () => {
        let attempts = 0;
        const transport = makeTransport({
            check: async () => ({ version: "1.5.7" }),
            update: async () => {
                attempts += 1;
                if (attempts === 1) {
                    throw new Error("download failed");
                }
                return null;
            }
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport
        });
        await controller.check();
        expect(await controller.update()).toBe(false);
        let state = get(controller);
        expect(state.phase).toBe("failed");
        expect(state.error).toContain("download failed");
        expect(state.latestVersion).toBe("1.5.7");

        expect(await controller.update()).toBe(true);
        state = get(controller);
        expect(state.phase).toBe("updated");
        expect(state.error).toBe("");
    });

    it("ignores update() when no update is offered", async () => {
        const transport = makeTransport();
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            transport
        });
        expect(await controller.update()).toBe(false);
        expect(transport.calls).toHaveLength(0);
    });

    it("passes the frontend through (mobile)", async () => {
        const transport = makeTransport({ check: async () => ({ version: "1.5.7" }) });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "mobile",
            transport
        });
        await controller.check();
        expect(transport.calls[0].body?.frontend).toBe("mobile");
    });
});
