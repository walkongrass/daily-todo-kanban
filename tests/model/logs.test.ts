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
    logSnapshot,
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
const STAMP = "2026-12-07 14:30";
const LINE = "2026-12-07 14:30 · 完成联调";

/** Stateful fake of the task's children for multi-step rich-log writes. */
function fakeRichKernel(initial: { id: string; type: string; markdown?: string }[]) {
    let children = initial.map((child) => ({ ...child }));
    let seq = 0;
    fakeKernel({
        "/api/block/appendBlock": (body) => {
            const previousIndex = body.previousID
                ? children.findIndex((child) => child.id === body.previousID)
                : -1;
            // The kernel splits a multi-block payload natively.
            const created = body.data.split(/\n{2,}/).map((markdown: string) => ({
                id: `new-${++seq}`,
                type: "p",
                markdown
            }));
            children.splice(previousIndex + 1, 0, ...created);
            return appendOk(created[0].id);
        },
        "/api/block/getChildBlocks": () => ok(children.map((child) => ({ ...child }))),
        "/api/attr/setBlockAttrs": () => ok(null)
    });
}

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

describe("addLog (rich v2)", () => {
    it("writes a timestamp root, the whole markdown body once, and tags the new parts", async () => {
        fakeRichKernel([{ id: "title", type: "p", markdown: "任务标题" }]);

        const entry = await addLog("t1", "  **完成联调**\n\n- 项一\n- 项二 ", NOW);

        expect(callsTo("/api/block/appendBlock").map((call) => call.body)).toEqual([
            { parentID: "t1", dataType: "markdown", data: STAMP },
            {
                parentID: "t1",
                dataType: "markdown",
                data: "**完成联调**\n\n- 项一\n- 项二",
                previousID: "new-1"
            }
        ]);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "new-1", attrs: { "custom-todo-log": "1" } },
            { id: "new-2", attrs: { "custom-todo-log-part": "new-1", "custom-todo-log-seq": "1" } },
            { id: "new-3", attrs: { "custom-todo-log-part": "new-1", "custom-todo-log-seq": "2" } }
        ]);
        expect(entry).toEqual({
            id: "new-1",
            content: STAMP,
            created: "",
            auto: false,
            body: "**完成联调**\n\n- 项一\n- 项二",
            parts: [
                { id: "new-2", seq: 1, markdown: "**完成联调**" },
                { id: "new-3", seq: 2, markdown: "- 项一\n- 项二" }
            ]
        });
    });

    it("accepts an image-only body without writing placeholder text", async () => {
        fakeRichKernel([]);

        const entry = await addLog("t1", "![](assets/a.png)", NOW);

        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toEqual([
            STAMP,
            "![](assets/a.png)"
        ]);
        expect(entry.body).toBe("![](assets/a.png)");
        expect(entry.parts).toEqual([
            { id: "new-2", seq: 1, markdown: "![](assets/a.png)" }
        ]);
    });

    it("keeps a fenced code block with blank lines inside one body append", async () => {
        fakeRichKernel([]);
        const markdown = "```js\nconst a = 1;\n\nconst b = 2;\n```";

        await addLog("t1", markdown, NOW);

        const bodyCall = callsTo("/api/block/appendBlock")[1];
        expect(bodyCall.body.data).toBe(markdown);
        expect(bodyCall.body.previousID).toBe("new-1");
    });

    it.each(["", "   ", "\n", " \r\n "])(
        "rejects blank markdown without touching the kernel (%j)",
        async (text) => {
            fakeKernel({});
            await expect(addLog("t1", text, NOW)).rejects.toBeInstanceOf(TaskValidationError);
            expect(calls).toHaveLength(0);
        }
    );
});

describe("addAutoLog", () => {
    it("keeps the legacy single-line format and marks the entry automatic", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body).toEqual({
                    parentID: "t1",
                    dataType: "markdown",
                    data: "2026-12-07 14:30 · 状态：未开始 → 进行中"
                });
                return appendOk("p2");
            },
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
});

describe("loadLogs", () => {
    it("loads legacy roots with images and rich roots with their parts ordered by seq", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("custom-todo-log-part")) {
                    expect(stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                    expect(stmt).toContain("sub.task_id");
                    expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                    return ok([
                        { id: "part2", markdown: "- 项二", log_id: "p2", seq: "2" },
                        { id: "part1", markdown: "**结论**", log_id: "p2", seq: "1" },
                        { id: "part0", markdown: "   ", log_id: "p2", seq: "3" }
                    ]);
                }
                if (stmt.includes("custom-todo-image-log")) {
                    expect(stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                    expect(stmt).toContain("ORDER BY b.created ASC");
                    expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                    return ok([
                        { id: "img1", markdown: "![](assets/a.png)", log_id: "p1" }
                    ]);
                }
                expect(stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                expect(stmt).toContain("SELECT b.id, b.content, b.created");
                expect(stmt).toContain("FROM sub JOIN blocks b");
                expect(stmt).toContain("b.id = sub.block_id");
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
                        content: "2026-12-07 14:30",
                        created: "20261207143000-bbbbbbb",
                        auto: null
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
                images: [{ id: "img1", asset: "assets/a.png" }]
            },
            {
                id: "p2",
                content: "2026-12-07 14:30",
                created: "20261207143000-bbbbbbb",
                auto: false,
                images: [],
                body: "**结论**\n\n- 项二",
                parts: [
                    { id: "part1", seq: 1, markdown: "**结论**" },
                    { id: "part2", seq: 2, markdown: "- 项二" },
                    { id: "part0", seq: 3, markdown: "" }
                ]
            }
        ]);
        expect(urls()).toEqual(["/api/query/sql", "/api/query/sql", "/api/query/sql"]);
    });

    it("returns an empty list when the task has no progress logs", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });

        await expect(loadLogs("t1")).resolves.toEqual([]);
    });

    it("loads an automatic log root that follows a description heading", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                const usesTree = stmt.includes("WITH RECURSIVE sub(task_id, block_id, depth)");
                if (stmt.includes("custom-todo-image-log") || stmt.includes("custom-todo-log-part")) {
                    return ok([]);
                }
                return ok(
                    usesTree
                        ? [
                              {
                                  id: "p1",
                                  content: "2026-12-07 09:00 · 状态：未开始 → 进行中",
                                  created: "1",
                                  auto: "1"
                              }
                          ]
                        : []
                );
            }
        });

        const entries = await loadLogs("t1");

        expect(entries).toEqual([
            {
                id: "p1",
                content: "2026-12-07 09:00 · 状态：未开始 → 进行中",
                created: "1",
                auto: true,
                images: []
            }
        ]);
    });

    it("orders same-second log roots by the immediate document order", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("custom-todo-image-log") || stmt.includes("custom-todo-log-part")) {
                    return ok([]);
                }
                // SQL tie order is arbitrary for equal created values: return reversed.
                return ok([
                    { id: "p2", content: "第二条", created: "20261207143000", auto: null },
                    { id: "p1", content: "第一条", created: "20261207143000", auto: null }
                ]);
            },
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "title", type: "p", markdown: "标题" },
                    { id: "p1", type: "p", markdown: "第一条" },
                    { id: "p2", type: "p", markdown: "第二条" }
                ])
        });

        const entries = await loadLogs("t1");

        expect(entries.map((entry) => entry.id)).toEqual(["p1", "p2"]);
    });

    it("loads roots, body parts and legacy images that follow a description heading", async () => {
        // Reproduce SiYuan's SQL parent_id semantics: blocks after a heading
        // have the heading as parent_id, so a plain parent_id = task filter
        // only sees the heading; only the recursive tree reaches them.
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                const usesTree = stmt.includes("WITH RECURSIVE sub(task_id, block_id, depth)");
                if (!usesTree) {
                    return ok([]);
                }
                if (stmt.includes("custom-todo-log-part")) {
                    return ok([
                        { id: "ph", markdown: "## 第一次进展", log_id: "p2", seq: "1" },
                        { id: "pp", markdown: "段落正文", log_id: "p2", seq: "2" },
                        { id: "pi", markdown: "![](assets/r.png)", log_id: "p2", seq: "3" }
                    ]);
                }
                if (stmt.includes("custom-todo-image-log")) {
                    return ok([{ id: "img1", markdown: "![](assets/a.png)", log_id: "p1" }]);
                }
                return ok([
                    { id: "p1", content: "旧进展", created: "1", auto: null },
                    { id: "p2", content: "2026-12-07 14:30", created: "2", auto: null }
                ]);
            }
        });

        const entries = await loadLogs("t1");

        expect(entries.map((entry) => entry.id)).toEqual(["p1", "p2"]);
        expect(entries[0].images).toEqual([{ id: "img1", asset: "assets/a.png" }]);
        expect(entries[1].body).toBe("## 第一次进展\n\n段落正文\n\n![](assets/r.png)");
        expect(entries[1].parts?.map((part) => part.id)).toEqual(["ph", "pp", "pi"]);
    });
});

describe("loadLogsForTasks", () => {
    it("returns an empty map without querying for no task ids", async () => {
        fakeKernel({});
        await expect(loadLogsForTasks([])).resolves.toEqual(new Map());
        expect(calls).toHaveLength(0);
    });

    it("loads roots, legacy images and rich body parts for every task", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("custom-todo-log-part")) {
                    expect(body.stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                    expect(body.stmt).toContain("WHERE id IN ('t1','t2')");
                    return ok([
                        { id: "part1", markdown: "第一段", log_id: "p2", seq: "1" },
                        { id: "part2", markdown: "![](assets/r.png)", log_id: "p2", seq: "2" }
                    ]);
                }
                if (body.stmt.includes("custom-todo-image-log")) {
                    expect(body.stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                    expect(body.stmt).toContain("WHERE id IN ('t1','t2')");
                    return ok([{ id: "img1", markdown: "![](assets/a.png)", log_id: "p3" }]);
                }
                expect(body.stmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
                expect(body.stmt).toContain("WHERE id IN ('t1','t2')");
                expect(body.stmt).toContain("SELECT sub.task_id AS task_id");
                expect(body.stmt).toContain("ORDER BY b.created ASC");
                expect(body.stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    { task_id: "t1", id: "p1", content: "a", created: "1", auto: "1" },
                    { task_id: "t2", id: "p2", content: "2026-12-07 14:30", created: "2", auto: null },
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
            {
                id: "p2",
                content: "2026-12-07 14:30",
                created: "2",
                auto: false,
                images: [],
                body: "第一段\n\n![](assets/r.png)",
                parts: [
                    { id: "part1", seq: 1, markdown: "第一段" },
                    { id: "part2", seq: 2, markdown: "![](assets/r.png)" }
                ]
            }
        ]);
    });

    it("escapes single quotes in task ids", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("WHERE id IN ('t''1')");
                return ok([]);
            }
        });
        await loadLogsForTasks(["t'1"]);
    });

    it("orders same-second roots per task by the immediate document order in the batch loader", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("custom-todo-image-log") || stmt.includes("custom-todo-log-part")) {
                    return ok([]);
                }
                return ok([
                    { task_id: "t1", id: "p2", content: "二", created: "20261207143000", auto: null },
                    { task_id: "t1", id: "p1", content: "一", created: "20261207143000", auto: null },
                    { task_id: "t2", id: "q1", content: "唯一", created: "20261207143100", auto: null }
                ]);
            },
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "t1") {
                    return ok([
                        { id: "title", type: "p" },
                        { id: "p1", type: "p" },
                        { id: "p2", type: "p" }
                    ]);
                }
                throw new Error("only the tied task should be read immediately");
            }
        });

        const result = await loadLogsForTasks(["t1", "t2"]);

        expect(result.get("t1")?.map((entry) => entry.id)).toEqual(["p1", "p2"]);
        expect(result.get("t2")?.map((entry) => entry.id)).toEqual(["q1"]);
    });

    it("loads roots and parts for tasks whose logs follow a description heading", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                const usesTree = stmt.includes("WITH RECURSIVE sub(task_id, block_id, depth)");
                if (!usesTree) {
                    return ok([]);
                }
                if (stmt.includes("custom-todo-log-part")) {
                    return ok([
                        { id: "ph", markdown: "## 进展", log_id: "p2", seq: "1" },
                        { id: "pp", markdown: "正文", log_id: "p2", seq: "2" }
                    ]);
                }
                if (stmt.includes("custom-todo-image-log")) {
                    return ok([]);
                }
                return ok([
                    { task_id: "t1", id: "p2", content: "2026-12-07 14:30", created: "2", auto: null }
                ]);
            }
        });

        const result = await loadLogsForTasks(["t1", "t2"]);

        expect(result.get("t1")?.[0].body).toBe("## 进展\n\n正文");
        expect(result.get("t1")?.[0].parts?.map((part) => part.id)).toEqual(["ph", "pp"]);
        expect(result.get("t2")).toBeUndefined();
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
    it("deletes legacy images before the log paragraph so nothing is orphaned", async () => {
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

    it("deletes a legacy log without images in one call", async () => {
        fakeKernel({ "/api/block/deleteBlock": () => ok(null) });
        await deleteLogEntry({ id: "p1", content: "x", created: "" });
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "p1"
        ]);
    });

    it("deletes every body part before the root for a rich entry", async () => {
        fakeKernel({ "/api/block/deleteBlock": () => ok(null) });
        await deleteLogEntry({
            id: "p1",
            content: "2026-12-07 14:30",
            created: "",
            body: "第一段\n\n![](assets/a.png)",
            parts: [
                { id: "part1", seq: 1, markdown: "第一段" },
                { id: "part2", seq: 2, markdown: "![](assets/a.png)" }
            ]
        });
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "part1",
            "part2",
            "p1"
        ]);
    });
});

describe("logSnapshot / restoreLogEntry", () => {
    it("snapshots a rich entry's timestamp and body only", () => {
        expect(
            logSnapshot({
                id: "p1",
                content: STAMP,
                created: "",
                body: "**结论**\n\n![](assets/a.png)",
                parts: [{ id: "part1", seq: 1, markdown: "**结论**" }]
            })
        ).toEqual({ content: STAMP, auto: false, images: [], body: "**结论**\n\n![](assets/a.png)" });
    });

    it("re-appends a legacy log content with its attributes and images", async () => {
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

    it("rebuilds a rich entry as root + body parts with fresh part/seq tags", async () => {
        fakeRichKernel([]);

        const entry = await restoreLogEntry("t1", {
            content: STAMP,
            auto: false,
            images: [],
            body: "**结论**\n\n- 项一"
        });

        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toEqual([
            STAMP,
            "**结论**\n\n- 项一"
        ]);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "new-1", attrs: { "custom-todo-log": "1" } },
            { id: "new-2", attrs: { "custom-todo-log-part": "new-1", "custom-todo-log-seq": "1" } },
            { id: "new-3", attrs: { "custom-todo-log-part": "new-1", "custom-todo-log-seq": "2" } }
        ]);
        expect(entry).toEqual({
            id: "new-1",
            content: STAMP,
            created: "",
            auto: false,
            body: "**结论**\n\n- 项一",
            parts: [
                { id: "new-2", seq: 1, markdown: "**结论**" },
                { id: "new-3", seq: 2, markdown: "- 项一" }
            ]
        });
    });
});
