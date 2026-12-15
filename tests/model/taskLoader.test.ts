import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { loadTasks } from "@/model/tasks";

let batchCalls: any[] = [];
let statements: string[] = [];

beforeEach(() => {
    batchCalls = [];
    statements = [];
});

function fakeKernel(overrides: { taskIds?: string[]; blocks?: any[]; attrs?: any[]; logs?: any[]; descs?: any[]; children?: any[] }) {
    configureApi(async (url, body: any) => {
        if (url === "/api/attr/batchSetBlockAttrs") {
            batchCalls.push(body.blockAttrs);
            return { code: 0, msg: "", data: null };
        }
        if (url === "/api/block/getChildBlocks") {
            return { code: 0, msg: "", data: overrides.children ?? [] };
        }
        if (url !== "/api/query/sql") throw new Error(`unexpected ${url}`);
        const stmt: string = body.stmt;
        statements.push(stmt);
        if (stmt.includes("SELECT a.block_id AS id FROM attributes a")) {
            return { code: 0, msg: "", data: (overrides.taskIds ?? []).map(id => ({ id })) };
        }
        if (
            stmt.includes(
                "SELECT id, parent_id, root_id, box, path, type, content, markdown, created FROM blocks WHERE id IN"
            )
        ) {
            return { code: 0, msg: "", data: overrides.blocks ?? [] };
        }
        if (stmt.includes("FROM attributes") && stmt.includes("name LIKE 'custom-todo%'")) {
            return { code: 0, msg: "", data: overrides.attrs ?? [] };
        }
        const usesTree = stmt.includes("WITH RECURSIVE sub(task_id, block_id, depth)");
        if (stmt.includes("custom-todo-log") && stmt.includes("COUNT(*)")) {
            // SiYuan's SQL index gives a heading ownership of the sibling
            // blocks after it (parent_id = heading id), so rows below a
            // description heading only belong to the task through the
            // recursive parent_id tree.
            return { code: 0, msg: "", data: usesTree ? overrides.logs ?? [] : [] };
        }
        if (stmt.includes("custom-todo-desc")) {
            const rows = overrides.descs ?? [];
            return { code: 0, msg: "", data: usesTree ? rows : rows.slice(0, 1) };
        }
        throw new Error(`unexpected sql: ${stmt}`);
    });
}

function taskBlock(id: string, markdown = `- [ ] ${id}`) {
    return { id, parent_id: `l-${id}`, root_id: "d1", box: "nb", path: "/d.sy", type: "i", content: id, markdown, created: "20261207100000" };
}

const DOC_ATTR = { block_id: "d1", name: "custom-dailynote-20261207", value: "20261207" };

it("loads only task list items inside daily notes, repairs attrs, and counts logs", async () => {
    fakeKernel({
        taskIds: ["t1", "bad", "foreign"],
        blocks: [
            { id: "t1", parent_id: "l1", root_id: "d1", box: "nb", path: "/d.sy", type: "i", content: " Writechild text", markdown: "- [x] Write", created: "20261207100000" },
            { id: "bad", parent_id: "l2", root_id: "d1", box: "nb", path: "/d.sy", type: "p", content: "not task", markdown: "not task", created: "1" },
            { id: "foreign", parent_id: "l3", root_id: "d9", box: "nb", path: "/x.sy", type: "i", content: "Foreign", markdown: "- [ ] Foreign", created: "2" }
        ],
        attrs: [
            { block_id: "d1", name: "custom-dailynote-20261207", value: "20261207" },
            { block_id: "t1", name: "custom-todo-start", value: "2026-12-05" },
            { block_id: "t1", name: "custom-todo-status", value: "doing" },
            { block_id: "t1", name: "custom-todo-priority", value: "1" }
        ],
        logs: [{ task_id: "t1", count: 2 }]
    });
    const tasks = await loadTasks("nb");
    expect(tasks.map(t => t.id)).toEqual(["t1"]);
    expect(tasks[0].status).toBe("done");
    expect(tasks[0].title).toBe("Write");
    expect(tasks[0].start).toBe("2026-12-07");
    expect(tasks[0].logCount).toBe(2);
    expect(batchCalls[0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "t1", attrs: expect.objectContaining({
            "custom-todo-start": "2026-12-07", "custom-todo-status": "done"
        }) })
    ]));
});

it("returns [] when there are no task ids", async () => {
    fakeKernel({ taskIds: [] });
    expect(await loadTasks("nb")).toEqual([]);
});

it("adds an explicit LIMIT to every loadTasks query", async () => {
    // The kernel appends LIMIT = search limit (default 64) to unbounded
    // SELECTs without telling the caller, so every query needs its own LIMIT.
    fakeKernel({
        taskIds: ["t1"],
        blocks: [
            { id: "t1", parent_id: "l1", root_id: "d1", box: "nb", path: "/d.sy", type: "i", content: " Write", markdown: "- [ ] Write", created: "1" }
        ],
        attrs: [{ block_id: "d1", name: "custom-dailynote-20261207", value: "20261207" }],
        logs: []
    });

    await loadTasks("nb");

    // Task ids, task blocks, attributes, logs, descriptions.
    expect(statements).toHaveLength(5);
    for (const stmt of statements) {
        expect(stmt).toMatch(/\bLIMIT 1000000\b/);
    }
});

it("queries description paragraphs with custom-todo-desc in creation order", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: []
    });

    await loadTasks("nb");

    const descStmt = statements.find((stmt) => stmt.includes("custom-todo-desc"));
    expect(descStmt).toBeDefined();
    expect(descStmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
    expect(descStmt).toContain("custom-todo-desc");
    expect(descStmt).toContain("ORDER BY b.created");
    expect(descStmt).toContain("LIMIT 1000000");
});

it("loads descriptions and log counts that follow a heading block in SQL", async () => {
    // In SiYuan's SQL index the heading owns the sibling blocks after it, so
    // those rows have parent_id = heading id instead of the task id.
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "h", markdown: "## 本周结论", seq: "1" },
            { task_id: "t1", type: "p", markdown: "**核心** 段落", seq: "2" },
            { task_id: "t1", type: "l", markdown: "- 项一\n- 项二", seq: "3" }
        ],
        logs: [{ task_id: "t1", count: 3 }]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("## 本周结论\n\n**核心** 段落\n\n- 项一\n- 项二");
    expect(tasks[0].logCount).toBe(3);
    const logStmt = statements.find((stmt) => stmt.includes("custom-todo-log"));
    expect(logStmt).toContain("WITH RECURSIVE sub(task_id, block_id, depth)");
    expect(logStmt).toContain("GROUP BY sub.task_id");
});

it("loads a legacy task description from its single custom-todo-desc paragraph", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [{ task_id: "t1", type: "p", markdown: "line1\nline2" }]
    });

    const tasks = await loadTasks("nb");

    expect(tasks).toHaveLength(1);
    expect(tasks[0].description).toBe("line1\nline2");
});

it("unescapes block-level markdown markers stored in a legacy description paragraph", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "p", markdown: "1\\. ordered first\n\\- bullet second" }
        ]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("1. ordered first\n- bullet second");
});

it("joins new-format description blocks with blank lines without unescaping", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "h", markdown: "## 标题", seq: "1" },
            { task_id: "t1", type: "p", markdown: "**粗体** 段落", seq: "2" },
            { task_id: "t1", type: "l", markdown: "- 项一\n- 项二", seq: "3" }
        ]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("## 标题\n\n**粗体** 段落\n\n- 项一\n- 项二");
});

it("keeps a backslash that does not escape a block-level marker", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [{ task_id: "t1", type: "p", markdown: "\\-5 degrees" }]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("\\-5 degrees");
});

it("unescapes a stored block-level title through the loader", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1", "- [ ] 1\\. Review")],
        attrs: [DOC_ATTR],
        descs: []
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].title).toBe("1. Review");
});

it("defaults the description to an empty string when there is no description row", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: []
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("");
});

it("joins multiple description blocks in SQL result order with blank lines", async () => {
    fakeKernel({
        taskIds: ["t1", "t2"],
        blocks: [taskBlock("t1"), taskBlock("t2")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "p", markdown: "first", seq: "1" },
            { task_id: "t1", type: "p", markdown: "second", seq: "2" },
            { task_id: "t2", type: "p", markdown: "other", seq: "1" }
        ]
    });

    const tasks = await loadTasks("nb");

    const descriptions = new Map(tasks.map((task) => [task.id, task.description]));
    expect(descriptions.get("t1")).toBe("first\n\nsecond");
    expect(descriptions.get("t2")).toBe("other");
});

it("orders same-second description blocks by custom-todo-desc-seq even when SQL rows arrive shuffled", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "l", markdown: "- 项一\n- 项二", seq: "3" },
            { task_id: "t1", type: "p", markdown: "正文段落", seq: "1" },
            { task_id: "t1", type: "p", markdown: "![](assets/a.png)", seq: "2" }
        ]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("正文段落\n\n![](assets/a.png)\n\n- 项一\n- 项二");
    const descStmt = statements.find((stmt) => stmt.includes("custom-todo-desc-seq"));
    expect(descStmt).toBeDefined();
    expect(descStmt).toContain("WHERE a.block_id=b.id AND a.name='custom-todo-desc-seq'");
});

it("orders description seq numerically, not lexicographically", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        descs: [
            { task_id: "t1", type: "p", markdown: "十", seq: "10" },
            { task_id: "t1", type: "p", markdown: "二", seq: "2" },
            { task_id: "t1", type: "p", markdown: "九", seq: "9" },
            { task_id: "t1", type: "p", markdown: "一", seq: "1" }
        ]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("一\n\n二\n\n九\n\n十");
});

it("orders pre-seq multi-block descriptions by the immediate document order", async () => {
    fakeKernel({
        taskIds: ["t1"],
        blocks: [taskBlock("t1")],
        attrs: [DOC_ATTR],
        children: [
            { id: "title", type: "p", markdown: "写周报" },
            { id: "dh", type: "h", markdown: "## 标题" },
            { id: "dp", type: "p", markdown: "正文" },
            { id: "di", type: "p", markdown: "![](assets/a.png)" }
        ],
        // Same-second SQL rows without seq, returned out of document order.
        descs: [
            { task_id: "t1", id: "di", type: "p", markdown: "![](assets/a.png)" },
            { task_id: "t1", id: "dp", type: "p", markdown: "正文" },
            { task_id: "t1", id: "dh", type: "h", markdown: "## 标题" }
        ]
    });

    const tasks = await loadTasks("nb");

    expect(tasks[0].description).toBe("## 标题\n\n正文\n\n![](assets/a.png)");
});
