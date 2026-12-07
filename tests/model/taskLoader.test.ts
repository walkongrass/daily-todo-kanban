import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { loadTasks } from "@/model/tasks";

let batchCalls: any[] = [];
let statements: string[] = [];

beforeEach(() => {
    batchCalls = [];
    statements = [];
});

function fakeKernel(overrides: { taskIds?: string[]; blocks?: any[]; attrs?: any[]; logs?: any[] }) {
    configureApi(async (url, body: any) => {
        if (url === "/api/attr/batchSetBlockAttrs") {
            batchCalls.push(body.blockAttrs);
            return { code: 0, msg: "", data: null };
        }
        if (url !== "/api/query/sql") throw new Error(`unexpected ${url}`);
        const stmt: string = body.stmt;
        statements.push(stmt);
        if (stmt.includes("FROM attributes a") && stmt.includes("custom-todo")) {
            return { code: 0, msg: "", data: (overrides.taskIds ?? []).map(id => ({ id })) };
        }
        if (stmt.includes("FROM blocks WHERE id IN")) {
            return { code: 0, msg: "", data: overrides.blocks ?? [] };
        }
        if (stmt.includes("FROM attributes") && stmt.includes("name LIKE 'custom-todo%'")) {
            return { code: 0, msg: "", data: overrides.attrs ?? [] };
        }
        if (stmt.includes("custom-todo-log")) {
            return { code: 0, msg: "", data: overrides.logs ?? [] };
        }
        throw new Error(`unexpected sql: ${stmt}`);
    });
}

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

    expect(statements).toHaveLength(4);
    for (const stmt of statements) {
        expect(stmt).toMatch(/\bLIMIT 1000000\b/);
    }
});
