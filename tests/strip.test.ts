import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IProtyle } from "siyuan";
import { configureApi } from "@/api";
import { setMessages } from "@/i18n";
import { taskState } from "@/stores/taskStore";
import {
    getDailyNoteInfo,
    injectStrip,
    removeAllStrips,
    removeStrip,
    resolveDailyNoteInfo
} from "@/strip";
import type { Task } from "@/model/tasks";

setMessages({
    crossDayTasks: "跨日任务",
    priority0: "P0 高",
    priority1: "P1 中",
    priority2: "P2 低",
    logs: "进展"
});

interface FakeProtyleOptions {
    ial?: Record<string, string | number | boolean> | null;
    rootID?: string | null;
    attach?: boolean;
}

function makeProtyle(options: FakeProtyleOptions = {}): {
    protyle: IProtyle;
    parent: HTMLElement;
    wysiwyg: HTMLElement;
} {
    const parent = document.createElement("div");
    parent.className = "protyle-content";
    const wysiwyg = document.createElement("div");
    wysiwyg.className = "protyle-wysiwyg";
    parent.appendChild(wysiwyg);
    if (options.attach !== false) {
        document.body.appendChild(parent);
    }
    const protyle = {
        background: options.ial ? { ial: options.ial } : undefined,
        block: { rootID: options.rootID === undefined ? "d1" : options.rootID },
        wysiwyg: { element: wysiwyg }
    } as unknown as IProtyle;
    return { protyle, parent, wysiwyg };
}

function task(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `task-${id}`,
        start: "2026-12-05",
        end: "2026-12-08",
        status: "doing",
        priority: "1",
        created: "2026-12-05 10:00",
        docId: "doc-0",
        docDate: "2026-12-05",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

const INFO = { docId: "d1", date: "2026-12-07" };

function inject(protyle: IProtyle, overrides: { docId?: string; date?: string } = {}) {
    return injectStrip({
        protyle,
        info: { docId: overrides.docId ?? INFO.docId, date: overrides.date ?? INFO.date },
        includeDone: false,
        collapsed: false,
        onToggleCollapse: vi.fn(),
        onToggleDone: vi.fn(),
        onOpenTask: vi.fn()
    });
}

afterEach(() => {
    removeAllStrips();
    taskState.set({ tasks: [], loading: false, error: "" });
    document.body.replaceChildren();
});

describe("getDailyNoteInfo", () => {
    it("reads the document id and date from the daily note IAL", () => {
        const { protyle } = makeProtyle({
            ial: { "custom-dailynote-20261207": "20261207", id: "ial-id" },
            rootID: "d1"
        });
        expect(getDailyNoteInfo(protyle)).toEqual({ docId: "d1", date: "2026-12-07" });
    });

    it("falls back to the IAL id when block.rootID is missing", () => {
        const { protyle } = makeProtyle({
            ial: { "custom-dailynote-20261207": "20261207", id: "d1" },
            rootID: undefined
        });
        expect(getDailyNoteInfo(protyle)).toEqual({ docId: "d1", date: "2026-12-07" });
    });

    it("returns null when the document has no daily note attribute", () => {
        const { protyle } = makeProtyle({
            ial: { id: "d1", "custom-todo": "1" },
            rootID: "d1"
        });
        expect(getDailyNoteInfo(protyle)).toBeNull();
    });

    it("returns null when there is no background IAL", () => {
        const { protyle } = makeProtyle({ ial: null, rootID: "d1" });
        expect(getDailyNoteInfo(protyle)).toBeNull();
    });

    it("returns null for an invalid daily note attribute", () => {
        const { protyle } = makeProtyle({
            ial: { "custom-dailynote-20260230": "20260230", id: "d1" },
            rootID: "d1"
        });
        expect(getDailyNoteInfo(protyle)).toBeNull();
    });
});

describe("resolveDailyNoteInfo", () => {
    interface KernelCall {
        url: string;
        body?: Record<string, unknown>;
    }

    let calls: KernelCall[] = [];

    const ok = (data: any) => ({ code: 0, msg: "", data });

    function fakeKernel(routes: Record<string, (body: any) => any>): void {
        calls = [];
        configureApi(async (url, body) => {
            calls.push({ url, body });
            const handler = routes[url];
            if (!handler) {
                throw new Error(`unexpected kernel call: ${url}`);
            }
            return handler(body);
        });
    }

    it("returns the IAL info without calling the kernel", async () => {
        fakeKernel({});
        const { protyle } = makeProtyle({
            ial: { "custom-dailynote-20261207": "20261207", id: "d1" },
            rootID: "d1"
        });

        await expect(resolveDailyNoteInfo(protyle)).resolves.toEqual({
            docId: "d1",
            date: "2026-12-07"
        });
        expect(calls).toHaveLength(0);
    });

    it("falls back to getBlockAttrs when the IAL is missing", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "d1" });
                return ok({ "custom-dailynote-20261207": "20261207" });
            }
        });
        const { protyle } = makeProtyle({ ial: null, rootID: "d1" });

        await expect(resolveDailyNoteInfo(protyle)).resolves.toEqual({
            docId: "d1",
            date: "2026-12-07"
        });
        expect(calls.map((call) => call.url)).toEqual(["/api/attr/getBlockAttrs"]);
    });

    it("falls back when the IAL has no valid daily note attribute", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () =>
                ok({ "custom-dailynote-20261206": "20261206" })
        });
        const { protyle } = makeProtyle({
            ial: { id: "d1", "custom-todo": "1" },
            rootID: "d1"
        });

        await expect(resolveDailyNoteInfo(protyle)).resolves.toEqual({
            docId: "d1",
            date: "2026-12-06"
        });
    });

    it("returns null for a document that is not a daily note", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "d1" });
                return ok({ id: "d1", "custom-todo": "1" });
            }
        });
        const { protyle } = makeProtyle({ ial: null, rootID: "d1" });

        await expect(resolveDailyNoteInfo(protyle)).resolves.toBeNull();
        expect(calls).toHaveLength(1);
    });

    it("does not fall back when there is no document id", async () => {
        fakeKernel({});
        const { protyle } = makeProtyle({ ial: null, rootID: null });

        await expect(resolveDailyNoteInfo(protyle)).resolves.toBeNull();
        expect(calls).toHaveLength(0);
    });
});

describe("injectStrip", () => {
    it("inserts a .todo-strip container before protyle.wysiwyg", () => {
        const { protyle, parent, wysiwyg } = makeProtyle();
        const handle = inject(protyle);
        expect(handle).not.toBeNull();

        const container = parent.querySelector<HTMLElement>(".todo-strip");
        expect(container).not.toBeNull();
        expect(container?.dataset.todoStripFor).toBe("d1");
        expect(container?.parentElement).toBe(parent);
        expect(container?.nextElementSibling).toBe(wysiwyg);
        expect(wysiwyg.previousElementSibling).toBe(container);

        handle?.destroy();
    });

    it("does not inject a second strip for the same document", () => {
        const { protyle, parent } = makeProtyle();
        expect(inject(protyle)).not.toBeNull();
        expect(inject(protyle)).toBeNull();
        expect(parent.querySelectorAll(".todo-strip")).toHaveLength(1);
    });

    it("destroy() unmounts and removes the container, allowing re-injection", () => {
        const { protyle, parent } = makeProtyle();
        const handle = inject(protyle);
        expect(handle).not.toBeNull();

        handle?.destroy();
        expect(parent.querySelector(".todo-strip")).toBeNull();

        const again = inject(protyle);
        expect(again).not.toBeNull();
        expect(parent.querySelectorAll(".todo-strip")).toHaveLength(1);
    });

    it("removeStrip removes only the given document's container", () => {
        const { protyle, parent } = makeProtyle();
        inject(protyle, { docId: "d1" });
        inject(protyle, { docId: "d2" });

        removeStrip("d1");
        const containers = Array.from(parent.querySelectorAll<HTMLElement>(".todo-strip"));
        expect(containers).toHaveLength(1);
        expect(containers[0].dataset.todoStripFor).toBe("d2");
    });

    it("removeAllStrips removes every injected container", () => {
        const { protyle, parent } = makeProtyle();
        inject(protyle, { docId: "d1" });
        inject(protyle, { docId: "d2" });

        removeAllStrips();
        expect(parent.querySelectorAll(".todo-strip")).toHaveLength(0);
    });

    it("returns null when the editor element has no parent", () => {
        const wysiwyg = document.createElement("div");
        const protyle = {
            background: { ial: { "custom-dailynote-20261207": "20261207" } },
            block: { rootID: "d1" },
            wysiwyg: { element: wysiwyg }
        } as unknown as IProtyle;

        expect(inject(protyle)).toBeNull();
        expect(document.querySelector(".todo-strip")).toBeNull();
    });

    it("mounts a host that renders the store's cross-day tasks and updates live", async () => {
        taskState.set({
            tasks: [task("t1", { title: "写季度总结" })],
            loading: false,
            error: ""
        });
        const { protyle, parent } = makeProtyle();
        inject(protyle);

        expect(parent.querySelector(".todo-strip")?.textContent).toContain("写季度总结");

        taskState.set({
            tasks: [task("t1", { title: "写季度总结" }), task("t2", { title: "准备评审" })],
            loading: false,
            error: ""
        });
        await tick();
        expect(parent.querySelector(".todo-strip")?.textContent).toContain("准备评审");
        expect(parent.querySelector(".todo-strip")?.textContent).toContain("跨日任务 · 2");
    });
});
