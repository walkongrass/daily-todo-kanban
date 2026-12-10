import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { TaskValidationError } from "@/model/errors";
import {
    addAutoLog,
    addLog,
    appendLogImages,
    deleteLogEntry,
    formatLogLine,
    loadLogs,
    loadLogsForTasks,
    restoreLogEntry
} from "@/model/logs";

interface RecordedCall {
    url: string;
    body: any;
}

let calls: RecordedCall[] = [];

beforeEach(() => {
    calls = [];
});

function fakeKernel(routes: Record<string, (body: any) => any>): void {
    configureApi(async (url, body) => {
        calls.push({ url, body });
        const handler = routes[url];
        if (!handler) {
            throw new Error(`unexpected kernel call: ${url}`);
        }
        return handler(body);
    });
}

const ok = (data: any) => ({ code: 0, msg: "", data });
const appendOk = (id: string) => ok([{ doOperations: [{ id }] }]);
const urls = (): string[] => calls.map((call) => call.url);
const callsTo = (url: string): RecordedCall[] => calls.filter((call) => call.url === url);

const NOW = new Date(2026, 11, 7, 14, 30);
const LINE = "2026-12-07 14:30 · 完成联调";

describe("formatLogLine", () => {
    it("prefixes the timestamp and trims the text", () => {
        expect(formatLogLine(NOW, " 完成联调 ")).toBe(LINE);
    });

    it("folds line breaks into spaces", () => {
        expect(formatLogLine(NOW, " 完成联调\n并记录结果 ")).toBe(
            "2026-12-07 14:30 · 完成联调 并记录结果"
        );
        expect(formatLogLine(NOW, "先联调\r\n再回归")).toBe(
            "2026-12-07 14:30 · 先联调 再回归"
        );
    });

    it.each(["", "   ", "\n", " \r\n "])(
        "rejects blank text without a timestamp (%j)",
        (text) => {
            expect(() => formatLogLine(NOW, text)).toThrow(TaskValidationError);
        }
    );
});

describe("addLog", () => {
    it("appends a paragraph and marks it as a progress log", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body).toEqual({ parentID: "t1", dataType: "markdown", data: LINE });
                return appendOk("p1");
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "p1", attrs: { "custom-todo-log": "1" } });
                return ok(null);
            }
        });

        const entry = await addLog("t1", " 完成联调 ", NOW);

        expect(entry).toEqual({
            id: "p1",
            content: LINE,
            created: "",
            auto: false,
            images: []
        });
        expect(urls()).toEqual(["/api/block/appendBlock", "/api/attr/setBlockAttrs"]);
    });

    it("marks an automatic entry separately from a manual one", async () => {
        fakeKernel({
            "/api/block/appendBlock": () => appendOk("p2"),
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "p2",
                    attrs: {
                        "custom-todo-log": "1",
                        "custom-todo-log-auto": "1"
                    }
                });
                return ok(null);
            }
        });

        const entry = await addAutoLog("t1", "状态：未开始 → 进行中", NOW);

        expect(entry).toEqual({
            id: "p2",
            content: "2026-12-07 14:30 · 状态：未开始 → 进行中",
            created: "",
            auto: true,
            images: []
        });
    });

    it("normalizes the text before appending it", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body.data).toBe("2026-12-07 14:30 · 完成联调 并记录结果");
                return appendOk("p1");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        await addLog("t1", " 完成联调\n并记录结果 ", NOW);

        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(1);
    });

    it.each(["", "   ", "\n", " \r\n "])(
        "rejects blank text without touching the kernel (%j)",
        async (text) => {
            fakeKernel({});

            await expect(addLog("t1", text, NOW)).rejects.toBeInstanceOf(TaskValidationError);
            expect(calls).toHaveLength(0);
        }
    );
});

describe("loadLogs", () => {
    it("queries only marked log children of the task, oldest first", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("custom-todo-image-log")) {
                    expect(stmt).toContain("b.parent_id='t1'");
                    expect(stmt).toContain("ORDER BY b.created ASC");
                    expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                    return ok([
                        { id: "img1", markdown: "![](assets/a.png)", log_id: "p1" },
                        { id: "img2", markdown: "![](assets/b.jpg)", log_id: "p1" }
                    ]);
                }
                expect(stmt).toContain("SELECT b.id, b.content, b.created");
                expect(stmt).toContain("FROM blocks b");
                expect(stmt).toContain("b.parent_id='t1'");
                expect(stmt).toContain(
                    "b.id IN (SELECT block_id FROM attributes WHERE name='custom-todo-log' AND value='1')"
                );
                expect(stmt).toContain("custom-todo-log-auto");
                expect(stmt).toContain("ORDER BY b.created ASC");
                // An explicit LIMIT disables the kernel's implicit 64-row cap.
                expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    {
                        id: "p1",
                        content: "2026-12-07 09:00 · 开始",
                        created: "20261207090000-aaaaaaa",
                        auto: null
                    },
                    {
                        id: "p2",
                        content: "2026-12-07 14:30 · 完成联调",
                        created: "20261207143000-bbbbbbb",
                        auto: "1"
                    }
                ]);
            }
        });

        await expect(loadLogs("t1")).resolves.toEqual([
            {
                id: "p1",
                content: "2026-12-07 09:00 · 开始",
                created: "20261207090000-aaaaaaa",
                auto: false,
                images: [
                    { id: "img1", asset: "assets/a.png" },
                    { id: "img2", asset: "assets/b.jpg" }
                ]
            },
            {
                id: "p2",
                content: "2026-12-07 14:30 · 完成联调",
                created: "20261207143000-bbbbbbb",
                auto: true,
                images: []
            }
        ]);
        expect(urls()).toEqual(["/api/query/sql", "/api/query/sql"]);
    });

    it("returns an empty list when the task has no progress logs", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });

        await expect(loadLogs("t1")).resolves.toEqual([]);
    });
});

describe("loadLogsForTasks", () => {
    it("returns an empty map without querying for no task ids", async () => {
        fakeKernel({});
        await expect(loadLogsForTasks([])).resolves.toEqual(new Map());
        expect(calls).toHaveLength(0);
    });

    it("queries all children in one statement and groups them by task", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("custom-todo-image-log")) {
                    expect(body.stmt).toContain("b.parent_id IN ('t1','t2')");
                    return ok([{ id: "img1", markdown: "![](assets/a.png)", log_id: "p3" }]);
                }
                expect(body.stmt).toContain("b.parent_id IN ('t1','t2')");
                expect(body.stmt).toContain("ORDER BY b.created ASC");
                expect(body.stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    { task_id: "t1", id: "p1", content: "a", created: "1", auto: null },
                    { task_id: "t2", id: "p2", content: "b", created: "2", auto: "1" },
                    { task_id: "t1", id: "p3", content: "c", created: "3", auto: null }
                ]);
            }
        });
        const result = await loadLogsForTasks(["t1", "t2"]);
        expect(result.get("t1")?.map((entry) => entry.id)).toEqual(["p1", "p3"]);
        expect(result.get("t1")?.[1].images).toEqual([
            { id: "img1", asset: "assets/a.png" }
        ]);
        expect(result.get("t2")).toEqual([
            { id: "p2", content: "b", created: "2", auto: true, images: [] }
        ]);
    });

    it("escapes single quotes in task ids", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("b.parent_id IN ('t''1')");
                return ok([]);
            }
        });
        await loadLogsForTasks(["t'1"]);
    });
});

describe("addLog with images", () => {
    it("appends each image right after the previous block and links it to the log", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                if (body.data === LINE) {
                    expect(body).toEqual({ parentID: "t1", dataType: "markdown", data: LINE });
                    return appendOk("p1");
                }
                return appendOk(body.previousID === "p1" ? "img1" : "img2");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const entry = await addLog("t1", "完成联调", NOW, ["assets/a.png", "assets/b.png"]);

        expect(entry.images).toEqual([
            { id: "img1", asset: "assets/a.png" },
            { id: "img2", asset: "assets/b.png" }
        ]);
    });

    it("chains appendBlock previousID through the log and its images", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                if (body.data === LINE) {
                    return appendOk("p1");
                }
                return appendOk(body.previousID === "p1" ? "img1" : "img2");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        await addLog("t1", "完成联调", NOW, ["assets/a.png", "assets/b.png"]);

        expect(callsTo("/api/block/appendBlock").map((call) => call.body.previousID)).toEqual([
            undefined,
            "p1",
            "img1"
        ]);
        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toEqual([
            LINE,
            "![](assets/a.png)",
            "![](assets/b.png)"
        ]);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.attrs)).toEqual([
            { "custom-todo-log": "1" },
            { "custom-todo-image-log": "p1" },
            { "custom-todo-image-log": "p1" }
        ]);
    });

    it("still rejects blank text when images are attached, without touching the kernel", async () => {
        fakeKernel({});
        await expect(
            addLog("t1", "   ", NOW, ["assets/a.png"])
        ).rejects.toBeInstanceOf(TaskValidationError);
        expect(calls).toHaveLength(0);
    });
});

describe("appendLogImages", () => {
    it("inserts images after the given previous block and links them to the log", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body.data).toBe("![](assets/a.png)");
                expect(body.previousID).toBe("img0");
                return appendOk("img1");
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "img1",
                    attrs: { "custom-todo-image-log": "p1" }
                });
                return ok(null);
            }
        });

        const images = await appendLogImages("t1", "p1", ["assets/a.png"], "img0");
        expect(images).toEqual([{ id: "img1", asset: "assets/a.png" }]);
    });
});

describe("deleteLogEntry", () => {
    it("deletes its images before the log paragraph so nothing is orphaned", async () => {
        fakeKernel({ "/api/block/deleteBlock": () => ok(null) });

        await deleteLogEntry({
            id: "p1",
            content: "x",
            created: "",
            images: [
                { id: "img1", asset: "assets/a.png" },
                { id: "img2", asset: "assets/b.png" }
            ]
        });

        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "img1",
            "img2",
            "p1"
        ]);
    });

    it("deletes a log without images in one call", async () => {
        fakeKernel({ "/api/block/deleteBlock": () => ok(null) });
        await deleteLogEntry({ id: "p1", content: "x", created: "" });
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "p1"
        ]);
    });
});

describe("restoreLogEntry", () => {
    it("re-appends the log content with its attributes and images", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                if (body.data === LINE) {
                    return appendOk("p9");
                }
                return appendOk("img9");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const entry = await restoreLogEntry("t1", {
            content: LINE,
            auto: true,
            images: ["assets/a.png"]
        });

        expect(entry).toEqual({
            id: "p9",
            content: LINE,
            created: "",
            auto: true,
            images: [{ id: "img9", asset: "assets/a.png" }]
        });
        expect(callsTo("/api/block/appendBlock").map((call) => call.body.previousID)).toEqual([
            undefined,
            "p9"
        ]);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.attrs)).toEqual([
            { "custom-todo-log": "1", "custom-todo-log-auto": "1" },
            { "custom-todo-image-log": "p9" }
        ]);
    });
});
