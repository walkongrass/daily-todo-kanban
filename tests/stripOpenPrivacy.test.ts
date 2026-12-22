import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { openTab } from "siyuan";
import {
    lockPrivacySession,
    resetPrivacySession,
    unlockPrivacySession
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import { taskState } from "@/stores/taskStore";

const hoisted = vi.hoisted(() => ({
    openTab: vi.fn(async (..._args: unknown[]) => ({})),
    requestUnlock: vi.fn(async () => false),
    requestUnlockFromToolbar: vi.fn(async () => false),
    injectStrip: vi.fn()
}));

vi.mock("siyuan", () => {
    class Plugin {
        app = { appId: "daily-todo-kanban" };
        name = "daily-todo-kanban";
        i18n: Record<string, string> = {};
        eventBus = { on: vi.fn(), off: vi.fn() };
        async loadData(): Promise<any> {
            return "";
        }
        async saveData(): Promise<any> {
            return { code: 0 };
        }
        async removeData(): Promise<any> {
            return { code: 0 };
        }
        addIcons(): void {}
        addTopBar(): void {}
        addCommand(): void {}
        addTab(): void {}
        openSetting(): void {}
    }
    return {
        Plugin,
        Dialog: class {},
        Setting: class {},
        confirm: vi.fn(),
        fetchSyncPost: vi.fn(async () => ({ code: 0, data: null })),
        getFrontend: () => "desktop",
        openMobileFileById: vi.fn(),
        openTab: hoisted.openTab,
        showMessage: vi.fn()
    };
});

vi.mock("@/strip", () => ({
    injectStrip: hoisted.injectStrip,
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

vi.mock("@/stores/taskStore", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/stores/taskStore")>();
    return { ...actual, scheduleRefresh: vi.fn() };
});

vi.mock("@/ui/privacyDialogs", () => ({
    requestUnlock: hoisted.requestUnlock,
    requestUnlockFromToolbar: hoisted.requestUnlockFromToolbar,
    requestSetPrivacyPassword: vi.fn(),
    requestChangePrivacyPassword: vi.fn(),
    confirmBiometricPrompt: vi.fn(),
    confirmDisablePrivacy: vi.fn()
}));

import DailyTodoPlugin from "@/index";

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "去医院复查报告",
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-07 10:00",
        docId: "doc-1",
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

interface CapturedStripOptions {
    onOpenTask(taskId: string): void;
}

let captured: CapturedStripOptions | null = null;
let protyle: Record<string, unknown>;

function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function enablePrivacy(on: boolean): void {
    settingsStore.set({ ...DEFAULT_SETTINGS, dailyNoteNotebook: "nb1", privacyEnabled: on });
}

async function injectStripForProtyle(): Promise<void> {
    const plugin = new DailyTodoPlugin({
        app: { appId: "daily-todo-kanban" } as never,
        name: "daily-todo-kanban",
        displayName: "Daily Todo Kanban",
        i18n: {}
    });
    await plugin.handleProtyle(protyle as never);
}

beforeEach(() => {
    captured = null;
    lockPrivacySession();
    enablePrivacy(true);
    taskState.set({ tasks: [], loading: false, error: "" });
    hoisted.requestUnlock.mockReset();
    hoisted.requestUnlock.mockResolvedValue(false);
    hoisted.openTab.mockClear();
    vi.mocked(openTab).mockClear();
    hoisted.injectStrip.mockReset();
    hoisted.injectStrip.mockImplementation((options: CapturedStripOptions) => {
        captured = options;
        return { destroy() {} };
    });
    const element = document.createElement("div");
    document.body.appendChild(element);
    protyle = {
        block: { rootID: "doc-1" },
        options: { mode: "wysiwyg", notebookId: "nb1" },
        wysiwyg: { element }
    };
});

afterEach(() => {
    resetPrivacySession();
    settingsStore.set({ ...DEFAULT_SETTINGS });
    taskState.set({ tasks: [], loading: false, error: "" });
    document.body.innerHTML = "";
});

describe("strip onOpenTask interception for locked private tasks (spec 1.6.0 §7.1)", () => {
    it("asks to unlock and does not open the source note when the dialog is cancelled", async () => {
        taskState.set({ tasks: [task({ private: true })], loading: false, error: "" });
        await injectStripForProtyle();
        expect(captured).not.toBeNull();

        captured!.onOpenTask("t1");
        await flush();
        expect(hoisted.requestUnlock).toHaveBeenCalledTimes(1);
        expect(hoisted.openTab).not.toHaveBeenCalled();
    });

    it("opens the source note at the task block after unlocking", async () => {
        taskState.set({ tasks: [task({ private: true })], loading: false, error: "" });
        hoisted.requestUnlock.mockResolvedValue(true);
        await injectStripForProtyle();

        captured!.onOpenTask("t1");
        await flush();
        expect(hoisted.requestUnlock).toHaveBeenCalledTimes(1);
        expect(hoisted.openTab).toHaveBeenCalledWith({
            app: expect.objectContaining({ appId: "daily-todo-kanban" }),
            doc: { id: "t1", action: ["cb-get-focus"] }
        });
    });

    it("opens ordinary tasks directly without asking to unlock", async () => {
        taskState.set({ tasks: [task()], loading: false, error: "" });
        await injectStripForProtyle();

        captured!.onOpenTask("t1");
        await flush();
        expect(hoisted.requestUnlock).not.toHaveBeenCalled();
        expect(hoisted.openTab).toHaveBeenCalledWith({
            app: expect.anything(),
            doc: { id: "t1", action: ["cb-get-focus"] }
        });
    });

    it("does not intercept when the master switch is off or the session is unlocked", async () => {
        taskState.set({ tasks: [task({ private: true })], loading: false, error: "" });
        await injectStripForProtyle();

        enablePrivacy(false);
        captured!.onOpenTask("t1");
        await flush();
        expect(hoisted.requestUnlock).not.toHaveBeenCalled();
        expect(hoisted.openTab).toHaveBeenCalledTimes(1);
        expect(get(settingsStore).privacyEnabled).toBe(false);

        enablePrivacy(true);
        unlockPrivacySession();
        captured!.onOpenTask("t1");
        await flush();
        expect(hoisted.requestUnlock).not.toHaveBeenCalled();
        expect(hoisted.openTab).toHaveBeenCalledTimes(2);
    });
});
