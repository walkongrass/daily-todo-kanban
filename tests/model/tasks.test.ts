import { describe, expect, it } from "vitest";
import { filterStripTasks, filterTasks, normalizeTask, parseTaskTitle, sortTasks, statusToMarker } from "@/model/tasks";

const block = {
    id: "t1", parent_id: "l1", root_id: "d1", box: "nb", path: "/d1.sy",
    type: "i", content: "Write", markdown: "- [ ] Write", created: "20261207100000"
};
const attrs = {
    "custom-todo": "1", "custom-todo-start": "2026-12-05",
    "custom-todo-status": "doing", "custom-todo-priority": "1"
};

describe("parseTaskTitle", () => {
    it("parses checked and unchecked task list items", () => {
        expect(parseTaskTitle("- [ ] Write")).toEqual({ title: "Write", marker: " " });
        expect(parseTaskTitle("- [x] Done")).toEqual({ title: "Done", marker: "x" });
        expect(parseTaskTitle("- [X] Done")).toEqual({ title: "Done", marker: "x" });
    });
    it("returns null for non-task list items", () => {
        expect(parseTaskTitle("- plain item")).toBeNull();
        expect(parseTaskTitle("[ ] not a list")).toBeNull();
    });
    it("takes only the first markdown line as the title", () => {
        expect(parseTaskTitle("- [ ] Write\n\n  progress child")).toEqual({ title: "Write", marker: " " });
    });
});

describe("normalizeTask", () => {
    it("projects start from the containing daily note", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07" })!;
        expect(r.task.start).toBe("2026-12-07");
        expect(r.attrWrites["custom-todo-start"]).toBe("2026-12-07");
    });
    it("marks done when the document checkbox is checked", () => {
        const r = normalizeTask({ block: { ...block, markdown: "- [x] Write" }, attrs, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("done");
        expect(r.attrWrites["custom-todo-status"]).toBe("done");
    });
    it("treats the kernel's uppercase [X] marker as checked", () => {
        const r = normalizeTask({ block: { ...block, markdown: "- [X] Write" }, attrs, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("done");
        expect(r.task.marker).toBe("x");
    });
    it("derives the title from markdown, not content", () => {
        const r = normalizeTask({
            block: { ...block, content: " Writechild text", markdown: "- [ ] Write" },
            attrs, docDate: "2026-12-07"
        })!;
        expect(r.task.title).toBe("Write");
    });
    it("reverts done to todo when the checkbox is unchecked", () => {
        const r = normalizeTask({ block, attrs: { ...attrs, "custom-todo-status": "done" }, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("todo");
        expect(r.attrWrites["custom-todo-status"]).toBe("todo");
    });
    it("repairs missing and invalid attrs", () => {
        const r = normalizeTask({ block, attrs: { "custom-todo": "1" }, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("todo");
        expect(r.task.priority).toBe("2");
        expect(r.attrWrites["custom-todo-priority"]).toBe("2");
        expect(r.attrWrites["custom-todo-status"]).toBe("todo");
    });
    it("clears an end date before start", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-end": "2026-12-01" }, docDate: "2026-12-07"
        })!;
        expect(r.task.end).toBe("");
        expect(r.attrWrites["custom-todo-end"]).toBeNull();
    });
    it("returns null for a block without a task marker", () => {
        expect(normalizeTask({ block: { ...block, markdown: "- plain" }, attrs, docDate: "2026-12-07" })).toBeNull();
    });
    it("keeps a valid end date without rewriting it", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-end": "2026-12-10" }, docDate: "2026-12-07"
        })!;
        expect(r.task.end).toBe("2026-12-10");
        expect(r.attrWrites["custom-todo-end"]).toBeUndefined();
    });
    it("reconciles a checked cancelled task to done", () => {
        const r = normalizeTask({
            block: { ...block, markdown: "- [X] Write" },
            attrs: { ...attrs, "custom-todo-status": "cancelled" }, docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("done");
        expect(r.attrWrites["custom-todo-status"]).toBe("done");
    });
    it("replaces invalid status and priority values", () => {
        const r = normalizeTask({
            block, attrs: { "custom-todo": "1", "custom-todo-status": "blocked", "custom-todo-priority": "9" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("todo");
        expect(r.task.priority).toBe("2");
        expect(r.attrWrites["custom-todo-status"]).toBe("todo");
        expect(r.attrWrites["custom-todo-priority"]).toBe("2");
    });
    it("fills the remaining task fields from the block and doc", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07", logCount: 3 })!;
        expect(r.task.id).toBe("t1");
        expect(r.task.docId).toBe("d1");
        expect(r.task.docDate).toBe("2026-12-07");
        expect(r.task.logCount).toBe(3);
        expect(r.task.created).toBe("20261207100000");
    });
    it("defaults logCount to zero", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07" })!;
        expect(r.task.logCount).toBe(0);
    });
});

describe("filters and sorting", () => {
    const tasks = [
        { id: "a", title: "Alpha", start: "2026-12-05", end: "2026-12-08", status: "doing", priority: "1", created: "3", docId: "d1", docDate: "2026-12-05", logCount: 0, marker: " " },
        { id: "b", title: "Beta", start: "2026-12-07", end: "", status: "todo", priority: "0", created: "2", docId: "d2", docDate: "2026-12-07", logCount: 2, marker: " " },
        { id: "c", title: "Gamma", start: "2026-12-01", end: "", status: "doing", priority: "2", created: "1", docId: "d3", docDate: "2026-12-01", logCount: 0, marker: " " },
        { id: "d", title: "Delta", start: "2026-12-10", end: "2026-12-11", status: "todo", priority: "2", created: "4", docId: "d4", docDate: "2026-12-10", logCount: 0, marker: " " }
    ] as any;

    it("filters by today, week, overdue, priority and search", () => {
        expect(filterTasks(tasks, { scope: "today", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a", "b"]);
        expect(filterTasks(tasks, { scope: "week", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a", "b", "d"]);
        expect(filterTasks(tasks, { scope: "overdue", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["c"]);
        expect(filterTasks(tasks, { scope: "all", priority: "0", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["b"]);
        expect(filterTasks(tasks, { scope: "all", priority: "all", search: "alp", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a"]);
    });
    it("ignores whitespace-only and case-insensitive search text", () => {
        expect(filterTasks(tasks, { scope: "all", priority: "all", search: "  ", today: "2026-12-07" })).toHaveLength(4);
        expect(filterTasks(tasks, { scope: "all", priority: "all", search: "ALPHA", today: "2026-12-07" })).toHaveLength(1);
    });
    it("excludes done and cancelled tasks from the overdue scope", () => {
        const withFinished = [
            ...tasks,
            { id: "e", title: "Echo", start: "2026-12-01", end: "", status: "done", priority: "2", created: "5", docId: "d5", docDate: "2026-12-01", logCount: 0, marker: "x" },
            { id: "f", title: "Foxtrot", start: "2026-12-01", end: "", status: "cancelled", priority: "2", created: "6", docId: "d6", docDate: "2026-12-01", logCount: 0, marker: " " }
        ];
        expect(filterTasks(withFinished, { scope: "overdue", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["c"]);
    });
    it("sorts by priority then start then created", () => {
        expect(sortTasks(tasks).map(t => t.id)).toEqual(["b", "a", "c", "d"]);
    });
    it("does not mutate the input array when sorting", () => {
        const original = tasks.map((t: any) => t.id);
        sortTasks(tasks);
        expect(tasks.map((t: any) => t.id)).toEqual(original);
    });
    it("filters cross-day tasks for the strip", () => {
        expect(filterStripTasks(tasks, "d9", "2026-12-07", false).map(t => t.id)).toEqual(["a"]);
        expect(filterStripTasks(tasks, "d1", "2026-12-07", false)).toEqual([]);
    });
    it("includes finished tasks in the strip when asked", () => {
        const extra = [
            { id: "e", title: "Echo", start: "2026-12-05", end: "2026-12-08", status: "done", priority: "2", created: "5", docId: "d5", docDate: "2026-12-05", logCount: 0, marker: "x" },
            { id: "f", title: "Foxtrot", start: "2026-12-05", end: "2026-12-08", status: "cancelled", priority: "2", created: "6", docId: "d6", docDate: "2026-12-05", logCount: 0, marker: " " }
        ];
        expect(filterStripTasks([...tasks, ...extra], "d9", "2026-12-07", true).map(t => t.id))
            .toEqual(["a", "e", "f"]);
        expect(filterStripTasks([...tasks, ...extra], "d9", "2026-12-07", false).map(t => t.id))
            .toEqual(["a"]);
    });
});

it("maps status to marker", () => {
    expect(statusToMarker("done")).toBe("x");
    expect(statusToMarker("todo")).toBe(" ");
    expect(statusToMarker("doing")).toBe(" ");
    expect(statusToMarker("cancelled")).toBe(" ");
});
