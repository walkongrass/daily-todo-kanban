import { beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { listNotebooksWithDailyNotes } from "@/model/dailyNote";
import {
    DEFAULT_SETTINGS,
    detectDailyNoteNotebook,
    loadSettings,
    normalizeSettings,
    saveSettings,
    settingsStore,
    type PluginLike,
    type Settings
} from "@/model/settings";

// The real notebook listing talks to the kernel; detection itself only needs
// the shape of its result, so it is replaced and asserted directly.
vi.mock("@/model/dailyNote", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/dailyNote")>();
    return { ...actual, listNotebooksWithDailyNotes: vi.fn() };
});

const mockedListNotebooks = vi.mocked(listNotebooksWithDailyNotes);

const EXPECTED_DEFAULTS: Settings = {
    dailyNoteNotebook: "",
    showCrossDayStrip: true,
    includeDoneInStrip: false,
    autoAdoptDailyNoteTasks: false,
    defaultPriority: "2",
    priorityLabels: { "0": "", "1": "", "2": "" },
    reminderEnabled: true,
    reminderIconSince: "",
    systemNotification: true,
    inAppNotification: true,
    privacyEnabled: false,
    calendar: {
        accounts: [],
        autoSyncOnOpen: true,
        syncInterval: "30min",
        backfillDays: 7,
        forwardDays: 0,
        includeAllDay: false,
        autoCreateDailyNote: true
    }
};

interface SavedData {
    name: string;
    data: any;
}

function fakePlugin(data: unknown): {
    plugin: PluginLike;
    loadData: ReturnType<typeof vi.fn>;
    saveData: ReturnType<typeof vi.fn>;
    saves: SavedData[];
} {
    const saves: SavedData[] = [];
    const loadData = vi.fn(async (_name: string): Promise<any> => data);
    const saveData = vi.fn(async (name: string, value: any): Promise<any> => {
        saves.push({ name, data: value });
    });
    return { plugin: { loadData, saveData }, loadData, saveData, saves };
}

beforeEach(() => {
    mockedListNotebooks.mockReset();
    settingsStore.set({ ...EXPECTED_DEFAULTS });
});

describe("DEFAULT_SETTINGS", () => {
    it("uses the documented defaults", () => {
        expect(DEFAULT_SETTINGS).toEqual(EXPECTED_DEFAULTS);
    });

    it("starts the exported store at the defaults", () => {
        expect(get(settingsStore)).toEqual(EXPECTED_DEFAULTS);
    });
});

describe("normalizeSettings", () => {
    it.each([
        ["undefined", undefined],
        ["null", null],
        ["a string", "settings"],
        ["a number", 1],
        ["a boolean", true],
        ["an array", [{ dailyNoteNotebook: "nb" }]]
    ])("falls back to defaults for %s", (_label, raw) => {
        expect(normalizeSettings(raw)).toEqual(EXPECTED_DEFAULTS);
    });

    it("keeps explicit reminder switches and defaults them on", () => {
        expect(
            normalizeSettings({
                reminderEnabled: false,
                systemNotification: false,
                inAppNotification: false
            })
        ).toEqual({
            ...EXPECTED_DEFAULTS,
            reminderEnabled: false,
            systemNotification: false,
            inAppNotification: false
        });
        expect(normalizeSettings({ reminderEnabled: "yes" })).toEqual(
            EXPECTED_DEFAULTS
        );
    });

    it("fills missing fields with defaults", () => {
        expect(normalizeSettings({ dailyNoteNotebook: "nb" })).toEqual({
            ...EXPECTED_DEFAULTS,
            dailyNoteNotebook: "nb"
        });
    });

    it("rejects fields with the wrong type", () => {
        expect(
            normalizeSettings({
                dailyNoteNotebook: 42,
                showCrossDayStrip: "false",
                includeDoneInStrip: 1,
                autoAdoptDailyNoteTasks: null,
                defaultPriority: 2
            })
        ).toEqual(EXPECTED_DEFAULTS);
    });

    it("keeps a fully valid settings object", () => {
        expect(
            normalizeSettings({
                dailyNoteNotebook: "nb",
                showCrossDayStrip: false,
                includeDoneInStrip: true,
                autoAdoptDailyNoteTasks: true,
                defaultPriority: "0",
                priorityLabels: { "0": "紧急", "1": "高", "2": "普通" },
                reminderEnabled: false,
                systemNotification: false,
                inAppNotification: true,
                privacyEnabled: true
            })
        ).toEqual({
            dailyNoteNotebook: "nb",
            showCrossDayStrip: false,
            includeDoneInStrip: true,
            autoAdoptDailyNoteTasks: true,
            defaultPriority: "0",
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" },
            reminderEnabled: false,
            reminderIconSince: "",
            systemNotification: false,
            inAppNotification: true,
            privacyEnabled: true,
            calendar: {
                accounts: [],
                autoSyncOnOpen: true,
                syncInterval: "30min",
                backfillDays: 7,
                forwardDays: 0,
                includeAllDay: false,
                autoCreateDailyNote: true
            }
        });
    });

    it("defaults privacyEnabled to false and rejects non-boolean values", () => {
        expect(normalizeSettings({}).privacyEnabled).toBe(false);
        expect(normalizeSettings({ privacyEnabled: "true" }).privacyEnabled).toBe(false);
        expect(normalizeSettings({ privacyEnabled: 1 }).privacyEnabled).toBe(false);
        expect(normalizeSettings({ privacyEnabled: true }).privacyEnabled).toBe(true);
        expect(normalizeSettings({ privacyEnabled: false }).privacyEnabled).toBe(false);
    });

    it("keeps a valid reminder icon baseline and rejects an invalid one", () => {
        expect(
            normalizeSettings({ reminderIconSince: "2026-12-10 09:00" }).reminderIconSince
        ).toBe("2026-12-10 09:00");
        expect(normalizeSettings({ reminderIconSince: "not-a-stamp" }).reminderIconSince).toBe(
            ""
        );
        expect(normalizeSettings({ reminderIconSince: 42 }).reminderIconSince).toBe("");
    });

    it("trims custom priority labels and ignores invalid values", () => {
        expect(
            normalizeSettings({
                priorityLabels: { "0": "  紧急  ", "1": 42, "2": "   " }
            }).priorityLabels
        ).toEqual({ "0": "紧急", "1": "", "2": "" });
    });

    it("caps priority labels and drops unknown priority keys", () => {
        const labels = normalizeSettings({
            priorityLabels: { "0": "x".repeat(30), "9": "other" }
        }).priorityLabels;

        expect(labels["0"]).toHaveLength(20);
        expect(labels).not.toHaveProperty("9");
    });

    it.each(["0", "1", "2"] as const)("accepts priority %s", (priority) => {
        expect(normalizeSettings({ defaultPriority: priority }).defaultPriority).toBe(priority);
    });

    it.each(["3", "-1", "", "P2", null, 2, true])(
        "falls back to P2 for invalid priority %j",
        (priority) => {
            expect(normalizeSettings({ defaultPriority: priority }).defaultPriority).toBe("2");
        }
    );

    it("drops unknown fields", () => {
        expect(normalizeSettings({ dailyNoteNotebook: "nb", extra: true })).toEqual({
            ...EXPECTED_DEFAULTS,
            dailyNoteNotebook: "nb"
        });
    });

    it("returns a fresh object and does not mutate the input", () => {
        const raw = { dailyNoteNotebook: "nb", showCrossDayStrip: "no" };
        const snapshot = { ...raw };

        const settings = normalizeSettings(raw);
        settings.dailyNoteNotebook = "changed";

        expect(raw).toEqual(snapshot);
        expect(normalizeSettings(raw).dailyNoteNotebook).toBe("nb");
    });
});

describe("detectDailyNoteNotebook", () => {
    it("returns the id when exactly one notebook has daily notes", async () => {
        mockedListNotebooks.mockResolvedValue([
            { id: "nb-1", name: "日记", dailyNoteSavePath: "/daily/{{now | date \"20060102\"}}" }
        ]);

        await expect(detectDailyNoteNotebook()).resolves.toBe("nb-1");
    });

    it("returns an empty string when no notebook has daily notes", async () => {
        mockedListNotebooks.mockResolvedValue([]);

        await expect(detectDailyNoteNotebook()).resolves.toBe("");
    });

    it("returns an empty string when several notebooks have daily notes", async () => {
        mockedListNotebooks.mockResolvedValue([
            { id: "nb-1", name: "A", dailyNoteSavePath: "/a" },
            { id: "nb-2", name: "B", dailyNoteSavePath: "/b" }
        ]);

        await expect(detectDailyNoteNotebook()).resolves.toBe("");
    });
});

describe("loadSettings", () => {
    it("reads the settings file, fills defaults and publishes to the store", async () => {
        const { plugin, loadData, saveData } = fakePlugin({
            dailyNoteNotebook: "nb",
            showCrossDayStrip: false,
            reminderIconSince: "2026-12-10 09:00"
        });

        const settings = await loadSettings(plugin);

        expect(loadData).toHaveBeenCalledWith("settings.json");
        expect(settings).toEqual({
            ...EXPECTED_DEFAULTS,
            dailyNoteNotebook: "nb",
            showCrossDayStrip: false,
            reminderIconSince: "2026-12-10 09:00"
        });
        expect(get(settingsStore)).toEqual(settings);
        expect(saveData).not.toHaveBeenCalled();
    });

    it("normalizes malformed data instead of throwing", async () => {
        mockedListNotebooks.mockResolvedValue([]);
        const { plugin } = fakePlugin("garbage");

        const settings = await loadSettings(plugin);

        expect(settings).toEqual({
            ...EXPECTED_DEFAULTS,
            reminderIconSince: settings.reminderIconSince
        });
        expect(settings.reminderIconSince).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    });

    it("starts the reminder icon baseline on upgrade and persists it", async () => {
        const { plugin, saves } = fakePlugin({ dailyNoteNotebook: "nb" });

        const settings = await loadSettings(plugin);

        expect(settings.reminderIconSince).toMatch(
            /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/
        );
        expect(saves).toEqual([{ name: "settings.json", data: settings }]);
    });

    it("detects and persists the only daily-note notebook when none is configured", async () => {
        mockedListNotebooks.mockResolvedValue([
            { id: "nb-daily", name: "日记", dailyNoteSavePath: "/daily" }
        ]);
        const { plugin, saves } = fakePlugin(null);

        const settings = await loadSettings(plugin);

        expect(settings.dailyNoteNotebook).toBe("nb-daily");
        expect(saves).toEqual([{ name: "settings.json", data: settings }]);
        expect(get(settingsStore)).toEqual(settings);
    });

    it("does not save when detection finds no unique notebook", async () => {
        mockedListNotebooks.mockResolvedValue([]);
        const { plugin, saveData } = fakePlugin({
            dailyNoteNotebook: "",
            reminderIconSince: "2026-12-10 09:00"
        });

        const settings = await loadSettings(plugin);

        expect(settings.dailyNoteNotebook).toBe("");
        expect(saveData).not.toHaveBeenCalled();
    });

    it("skips detection when a notebook is already configured", async () => {
        const { plugin, saveData } = fakePlugin({
            dailyNoteNotebook: "nb",
            reminderIconSince: "2026-12-10 09:00"
        });

        await loadSettings(plugin);

        expect(mockedListNotebooks).not.toHaveBeenCalled();
        expect(saveData).not.toHaveBeenCalled();
    });
});

describe("saveSettings", () => {
    it("writes the settings to settings.json through the plugin", async () => {
        const { plugin, saveData } = fakePlugin(undefined);
        const settings: Settings = {
            ...EXPECTED_DEFAULTS,
            dailyNoteNotebook: "nb",
            defaultPriority: "1"
        };

        await expect(saveSettings(plugin, settings)).resolves.toBeUndefined();

        expect(saveData).toHaveBeenCalledTimes(1);
        expect(saveData).toHaveBeenCalledWith("settings.json", settings);
    });
});
