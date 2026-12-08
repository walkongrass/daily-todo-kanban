import { beforeEach, describe, expect, it } from "vitest";
import { configureApi, type BlockRow } from "@/api";
import { moveTaskBlock } from "@/model/dailyNote";
import { normalizeTask, type Task } from "@/model/tasks";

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
    marker: " ",
    progress: 0,
    description: ""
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
        // Every statement carries an explicit LIMIT so the kernel cannot
        // silently apply its own search-limit cap.
        for (const call of callsTo("/api/query/sql")) {
            expect(call.body.stmt).toMatch(/\bLIMIT \d+\b/);
        }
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
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok({});
            },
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
        let taskChildren = [
            { id: "log1", type: "p" },
            { id: "log2", type: "p" }
        ];
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                if (stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok(taskChildren);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                if (body.id === "t1") {
                    return ok({ "custom-todo-created": "2026-12-01 09:00" });
                }
                expect(["log1", "log2"]).toContain(body.id);
                return ok({ "custom-todo-log": "1" });
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body.parentID).toBe("newId");
                expect(["log1", "log2"]).toContain(body.id);
                taskChildren = taskChildren.filter((child) => child.id !== body.id);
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
                        "custom-todo-priority": "1",
                        "custom-todo-progress": "0",
                        "custom-todo-created": "2026-12-01 09:00"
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
        // Both log blocks are moved before the old task is deleted.
        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toEqual([
            "l1",
            "t1",
            "log1",
            "log2"
        ]);
        // The placeholder is cleaned up and the old task is deleted.
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1", "t1"]);
        // Marks are enumerated through immediate APIs, never the lagged index.
        expect(
            callsTo("/api/query/sql").some((call) => call.body.stmt.includes("custom-todo-log"))
        ).toBe(false);
        expect(
            callsTo("/api/query/sql").some((call) => call.body.stmt.includes("custom-todo-desc"))
        ).toBe(false);
        // Enumerate logs + descriptions, then re-check both before deleting.
        expect(
            callsTo("/api/block/getChildBlocks").filter((call) => call.body.id === "t1")
        ).toHaveLength(4);
    });

    it("escapes block-level title markers when rebuilding and still matches the new item", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) => {
                if (body.data === "- [ ] 1\\. Review") {
                    return appendOk("l3");
                }
                expect(body.data).toBe("- [ ] __daily_todo_placeholder__");
                return appendOk("l2");
            },
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok([]);
                if (body.id === "l3") {
                    // A merged list: the appended item must be found by its
                    // restored title, not by position.
                    return ok([
                        { id: "sibling", type: "i", markdown: "- [ ] Other" },
                        { id: "newId", type: "i", markdown: "- [ ] 1\\. Review" }
                    ]);
                }
                return ok([]);
            },
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/block/moveBlock": () => {
                throw new Error("move failed");
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(
            moveTaskBlock({ ...TASK, title: "1. Review" }, "d2", "2026-12-09")
        ).resolves.toEqual({ strategy: "rebuild", taskId: "newId" });

        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toContain(
            "- [ ] 1\\. Review"
        );
    });

    it("matches the merged appended item when the stored title still has a typed escape", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) => {
                if (body.data === "- [ ] 1\\. Review") {
                    return appendOk("l3");
                }
                expect(body.data).toBe("- [ ] __daily_todo_placeholder__");
                return appendOk("l2");
            },
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok([]);
                if (body.id === "l3") {
                    return ok([
                        { id: "sibling", type: "i", markdown: "- [ ] Other" },
                        { id: "newId", type: "i", markdown: "- [ ] 1\\. Review" }
                    ]);
                }
                return ok([]);
            },
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/block/moveBlock": () => {
                throw new Error("move failed");
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(
            moveTaskBlock({ ...TASK, title: "1\\. Review" }, "d2", "2026-12-09")
        ).resolves.toEqual({ strategy: "rebuild", taskId: "newId" });
    });

    it("rejects before deleting the old task when a progress log cannot be moved", async () => {
        const taskChildren = [
            { id: "log1", type: "p" },
            { id: "log2", type: "p" }
        ];
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok(taskChildren);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) =>
                body.id === "t1" ? ok({}) : ok({ "custom-todo-log": "1" }),
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1" || body.id === "log2") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "log1", parentID: "newId" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        // The failed log must surface and the old task (with the failed log)
        // must survive; references are not transferred and nothing is deleted.
        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(/log2/);
        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toEqual([
            "l1",
            "t1",
            "log1",
            "log2"
        ]);
        expect(callsTo("/api/block/transferBlockRef")).toHaveLength(0);
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1"]);
        // Logs and descriptions are both enumerated before moving; no
        // post-migration re-check runs once a move failure is known.
        expect(
            callsTo("/api/block/getChildBlocks").filter((call) => call.body.id === "t1")
        ).toHaveLength(2);
    });

    it("moves a log found by immediate enumeration even when no SQL result contains it", async () => {
        // The lagged index may not list a just-added log; the rebuild must
        // still migrate it before deleting the old task.
        let taskChildren = [{ id: "log1", type: "p" }];
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
                // Only structural lookups are answered; no log rows at all.
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok(taskChildren);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                if (body.id === "t1") {
                    return ok({});
                }
                expect(body).toEqual({ id: "log1" });
                return ok({ "custom-todo-log": "1" });
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "log1", parentID: "newId" });
                taskChildren = [];
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "rebuild",
            taskId: "newId"
        });
        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toContain("log1");
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1", "t1"]);
        expect(
            callsTo("/api/query/sql").some((call) => call.body.stmt.includes("custom-todo-log"))
        ).toBe(false);
    });

    it("keeps the old task when a marked log remains after migration", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                // The log is still enumerated after the move was acknowledged.
                if (body.id === "t1") return ok([{ id: "log1", type: "p" }]);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) =>
                body.id === "t1" ? ok({}) : ok({ "custom-todo-log": "1" }),
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "log1", parentID: "newId" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            /progress logs remain after migration/
        );
        expect(callsTo("/api/block/transferBlockRef")).toHaveLength(0);
        // Only the placeholder cleanup ran; the old task survives with its log.
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1"]);
    });

    it("keeps a done task checked when rebuilding so the loader does not reopen it", async () => {
        const doneTask: Task = {
            ...TASK,
            title: "Ship release",
            status: "done",
            marker: "x",
            end: "",
            progress: 100
        };
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [x] Ship release" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok([]);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok({});
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "newId",
                    attrs: {
                        "custom-todo": "1",
                        "custom-todo-start": "2026-12-09",
                        "custom-todo-end": null,
                        "custom-todo-status": "done",
                        "custom-todo-priority": "1",
                        "custom-todo-progress": "100"
                    }
                });
                return ok(null);
            },
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(doneTask, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "rebuild",
            taskId: "newId"
        });
        expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toContain(
            "- [x] Ship release"
        );

        // The loader must see the rebuilt item as done, with no status repair.
        const created: BlockRow = {
            id: "newId",
            parent_id: "l3",
            root_id: "d2",
            box: "nb",
            path: "/daily/2026-12-09",
            type: "i",
            content: " Ship release",
            markdown: "- [x] Ship release",
            created: "20261207120000-abcdefg"
        };
        const normalized = normalizeTask({
            block: created,
            attrs: {
                "custom-todo": "1",
                "custom-todo-start": "2026-12-09",
                "custom-todo-status": "done",
                "custom-todo-priority": "1"
            },
            docDate: "2026-12-09"
        });
        expect(normalized?.task.status).toBe("done");
        expect(normalized?.attrWrites["custom-todo-status"]).toBeUndefined();
    });

    it("deletes only the placeholder when the target list has other items", async () => {
        fakeKernel({
            "/api/query/sql": (body) =>
                body.stmt.includes("COUNT(*)") ? ok([{ count: 2 }]) : ok([{ parent_id: "l1" }]),
            "/api/block/appendBlock": (body) => {
                expect(body.data).toBe("- [ ] __daily_todo_placeholder__");
                return appendOk("l2");
            },
            "/api/block/getChildBlocks": (body) => {
                expect(body).toEqual({ id: "l2" });
                return ok([
                    { id: "sib1", type: "i", content: " sibling", markdown: "- [ ] sibling" },
                    {
                        id: "ph1",
                        type: "i",
                        content: " __daily_todo_placeholder__",
                        markdown: "- [ ] __daily_todo_placeholder__"
                    }
                ]);
            },
            "/api/block/moveBlock": (body) => {
                expect(body).toEqual({ id: "t1", parentID: "l2" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null)
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "shared-list",
            taskId: "t1"
        });
        // The sibling item must never be deleted.
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1"]);
    });

    it("writes attrs to the appended item, not a sibling, when the rebuild list is merged", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) {
                    return ok([{ count: 1 }]);
                }
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") {
                    return ok([{ id: "ph1", type: "i" }]);
                }
                if (body.id === "t1") {
                    return ok([]);
                }
                return ok([
                    { id: "sib1", type: "i", markdown: "- [ ] Existing sibling" },
                    { id: "newId", type: "i", markdown: "- [ ] Write report" }
                ]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok({});
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": (body) => {
                expect(body.id).toBe("newId");
                return ok(null);
            },
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "rebuild",
            taskId: "newId"
        });
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.id)).toEqual(["newId"]);
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1", "t1"]);
    });

    it("migrates descriptions with logs, copies progress and the old created attribute", async () => {
        let taskChildren = [
            { id: "log1", type: "p" },
            { id: "desc1", type: "p" }
        ];
        const task: Task = { ...TASK, progress: 42 };
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok(taskChildren);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                if (body.id === "t1") {
                    return ok({ "custom-todo-created": "2026-12-01 09:00" });
                }
                if (body.id === "log1") return ok({ "custom-todo-log": "1" });
                if (body.id === "desc1") return ok({ "custom-todo-desc": "1" });
                return ok({});
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body.parentID).toBe("newId");
                expect(["log1", "desc1"]).toContain(body.id);
                taskChildren = taskChildren.filter((child) => child.id !== body.id);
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
                        "custom-todo-priority": "1",
                        "custom-todo-progress": "42",
                        "custom-todo-created": "2026-12-01 09:00"
                    }
                });
                return ok(null);
            },
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(task, "d2", "2026-12-09")).resolves.toEqual({
            strategy: "rebuild",
            taskId: "newId"
        });

        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toEqual([
            "l1",
            "t1",
            "log1",
            "desc1"
        ]);
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "ph1",
            "t1"
        ]);
        // The compact block timestamp in `task.created` must never be
        // copied into the human-readable created attribute.
        const written = callsTo("/api/attr/setBlockAttrs")[0].body.attrs;
        expect(JSON.stringify(written)).not.toContain("20261207090000-abcdefg");
        expect(
            callsTo("/api/query/sql").some((call) => call.body.stmt.includes("custom-todo-desc"))
        ).toBe(false);
    });

    it("rejects before deleting the old task when a description cannot be moved", async () => {
        const taskChildren = [
            { id: "log1", type: "p" },
            { id: "desc1", type: "p" }
        ];
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                if (body.id === "t1") return ok(taskChildren);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                if (body.id === "t1") return ok({});
                if (body.id === "log1") return ok({ "custom-todo-log": "1" });
                if (body.id === "desc1") return ok({ "custom-todo-desc": "1" });
                return ok({});
            },
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1" || body.id === "desc1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "log1", parentID: "newId" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        // The failed description must surface and the old task (with that
        // description) must survive; references are not transferred and the
        // old task is not deleted.
        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            /task descriptions.*desc1/
        );
        expect(callsTo("/api/block/moveBlock").map((call) => call.body.id)).toEqual([
            "l1",
            "t1",
            "log1",
            "desc1"
        ]);
        expect(callsTo("/api/block/transferBlockRef")).toHaveLength(0);
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1"]);
        // Logs and descriptions were enumerated; no re-check runs after the
        // move failure.
        expect(
            callsTo("/api/block/getChildBlocks").filter((call) => call.body.id === "t1")
        ).toHaveLength(2);
    });

    it("keeps the old task when a description remains after migration", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
                return ok([{ parent_id: "l1" }]);
            },
            "/api/block/appendBlock": (body) =>
                body.data === "- [ ] Write report" ? appendOk("l3") : appendOk("l2"),
            "/api/block/getChildBlocks": (body) => {
                if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
                // The description is still enumerated after the move was
                // acknowledged.
                if (body.id === "t1") return ok([{ id: "desc1", type: "p" }]);
                return ok([{ id: "newId", type: "i" }]);
            },
            "/api/attr/getBlockAttrs": (body) =>
                body.id === "t1" ? ok({}) : ok({ "custom-todo-desc": "1" }),
            "/api/block/moveBlock": (body) => {
                if (body.id === "l1" || body.id === "t1") {
                    throw new Error(`move failed: ${body.id}`);
                }
                expect(body).toEqual({ id: "desc1", parentID: "newId" });
                return ok(null);
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/transferBlockRef": () => ok(null)
        });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            /task descriptions remain after migration/
        );
        expect(callsTo("/api/block/transferBlockRef")).toHaveLength(0);
        // Only the placeholder cleanup ran; the old task survives with its
        // description.
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual(["ph1"]);
    });

    it("throws when the task list parent cannot be found", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });

        await expect(moveTaskBlock(TASK, "d2", "2026-12-09")).rejects.toThrow(
            "task list parent not found"
        );
        expect(callsTo("/api/block/moveBlock")).toHaveLength(0);
    });
});
