import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { moveTaskBlock } from "@/model/dailyNote";
import type { Task } from "@/model/tasks";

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
const callsTo = (url: string): RecordedCall[] => calls.filter((call) => call.url === url);

const TASK: Task = {
    id: "t1",
    title: "Write report",
    start: "2026-12-07",
    end: "2026-12-09",
    status: "doing",
    priority: "1",
    created: "20261207090000-abcdefg",
    docId: "d1",
    docDate: "2026-12-07",
    logCount: 2,
    marker: " "
};

describe("moveTaskBlock", () => {
    it("moves the whole list block when it contains only this task", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("COUNT(*)")) {
                    expect(stmt).toContain("parent_id='l1'");
                    expect(stmt).toContain("type='i'");
                    return ok([{ count: 1 }]);
                }
                expect(stmt).toContain("SELECT parent_id FROM blocks");
                expect(stmt).toContain("id='t1'");
                expect(stmt).toContain("type='i'");
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/moveBlock": (body) => {
                expect(body).toEqual({ id: "l1", parentID: "d2" });
                return ok(null);
            }
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "list",
            taskId: "t1"
        });
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("moves the task item into a placeholder list when the source list is shared", async () => {
        fakeKernel({
            "/api/query/sql": (body) =>
                body.stmt.includes("COUNT(*)") ? ok([{ count: 2 }]) : ok([{ parent_id: "l1" }]),
            "/api/block/appendBlock": (body) => {
                expect(body).toEqual({
                    parentID: "d2",
                    dataType: "markdown",
                    data: "- [ ] __daily_todo_placeholder__"
                });
                return appendOk("l2");
            },
            "/api/block/getChildBlocks": (body) => {
                expect(body).toEqual({ id: "l2" });
                return ok([{ id: "ph1", type: "i", content: "__daily_todo_placeholder__" }]);
            },
            "/api/block/moveBlock": (body) => {
                expect(body).toEqual({ id: "t1", parentID: "l2" });
                return ok(null);
            },
            "/api/block/deleteBlock": (body) => {
                expect(body).toEqual({ id: "ph1" });
                return ok(null);
            }
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "shared-list",
            taskId: "t1"
        });
        expect(callsTo("/api/block/appendBlock")).toHaveLength(1);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("cleans up the placeholder and never writes attrs when the shared-list move fails", async () => {
        fakeKernel({
            "/api/query/sql": (body) =>
                body.stmt.includes("COUNT(*)") ? ok([{ count: 2 }]) : ok([{ parent_id: "l1" }]),
            "/api/block/appendBlock": (body) =>
                body.data.includes("__daily_todo_placeholder__") ? appendOk("l2") : appendOk("l3"),
            "/api/block/getChildBlocks": (body) =>
                body.id === "l2" ? ok([{ id: "ph1", type: "i" }]) : ok([]),
            "/api/block/moveBlock": (body) => {
                expect(body).toEqual({ id: "t1", parentID: "l2" });
                throw new Error("move failed");
            },
            "/api/block/deleteBlock": () => ok(null)
        });

        // The shared path failed, so the rebuild is attempted; its item lookup
        // fails too and that final failure must surface, not be swallowed.
        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            "new task list item not found"
        );
        expect(callsTo("/api/block/deleteBlock").some((call) => call.body.id === "ph1")).toBe(true);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
        expect(callsTo("/api/block/transferBlockRef")).toHaveLength(0);
    });

    it("rebuilds the task in the target note when both move strategies fail", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("custom-todo-log")) {
                    return ok([{ id: "log1" }, { id: "log2" }]);
                }
                if (stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) =>
                body.id === "l2" ? ok([{ id: "ph1", type: "i" }]) : ok([{ id: "newId", type: "i" }]),
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1" || body.id === "log2") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "log1", parentID: "newId" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "newId",
                    attrs: {
                        "custom-todo": "1",
                        "custom-todo-start": "2026-12-09",
                        "custom-todo-end": "2026-12-09",
                        "custom-todo-status": "doing",
                        "custom-todo-priority": "1"
                    }
                });
                return ok(null);
            },
            "/api/block/transferBlockRef": (body) => {
                expect(body).toEqual({ fromID: "t1", toID: "newId", reloadUI: false });
                return ok(null);
            }
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "rebuild",
            taskId: "newId"
        });

        // The new task list item is created from the title.
        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toContain(
            "- [ ] Write report"
        );
        // Both log blocks are moved; the second failure is ignored.
        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toEqual([
            "l1",
            "t1",
            "log1",
            "log2"
        ]);
        // The placeholder is cleaned up and the old task is deleted.
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1", "t1"]);
        expect(
            callsTo("/api/query/sql").some((call) => call.body.stmt.includes("custom-todo-log"))
        ).toBe(true);
    });

    it("throws when the task list parent cannot be found", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            "task list parent not found"
        );
        expect(callsTo("/api/block/moveBlock")).toHaveLength(0);
    });
});
