import { describe, expect, it } from "vitest";
import {
    filterStripTasks,
    filterTasks,
    groupTasksByDueDate,
    groupTasksByMonth,
    groupTasksByPriority,
    groupTasksByStartDate,
    normalizeTask,
    parseTaskTitle,
    sortTasks,
    statusToMarker
} from "@/model/tasks";
import type { Task } from "@/model/tasks";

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
    it("restores escaped block-level markers in the title", () => {
        expect(parseTaskTitle("- [ ] 1\\. Review")).toEqual({
            title: "1. Review",
            marker: " "
        });
        expect(parseTaskTitle("- [x] \\- Follow up")).toEqual({
            title: "- Follow up",
            marker: "x"
        });
        expect(parseTaskTitle("- [ ] \\# Notes")).toEqual({ title: "# Notes", marker: " " });
    });
    it("keeps a backslash that does not escape a block-level marker", () => {
        expect(parseTaskTitle("- [ ] \\-5 degrees")).toEqual({
            title: "\\-5 degrees",
            marker: " "
        });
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

describe("normalizeTask progress", () => {
    it("defaults a missing progress to zero without writing it", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07" })!;
        expect(r.task.progress).toBe(0);
        expect(r.attrWrites["custom-todo-progress"]).toBeUndefined();
    });
    it("forces a done task to 100 and writes the attribute", () => {
        const r = normalizeTask({
            block: { ...block, markdown: "- [x] Write" },
            attrs: { ...attrs, "custom-todo-status": "done", "custom-todo-progress": "45" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("done");
        expect(r.task.progress).toBe(100);
        expect(r.attrWrites["custom-todo-progress"]).toBe("100");
    });
    it("does not rewrite a done task that is already at 100", () => {
        const r = normalizeTask({
            block: { ...block, markdown: "- [x] Write" },
            attrs: { ...attrs, "custom-todo-status": "done", "custom-todo-progress": "100" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.progress).toBe(100);
        expect(r.attrWrites["custom-todo-progress"]).toBeUndefined();
    });
    it("keeps manual progress on a todo task without writing it", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-status": "todo", "custom-todo-progress": "45" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.progress).toBe(45);
        expect(r.attrWrites["custom-todo-progress"]).toBeUndefined();
    });
    it("repairs invalid progress to zero and writes it", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-status": "todo", "custom-todo-progress": "abc" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.progress).toBe(0);
        expect(r.attrWrites["custom-todo-progress"]).toBe("0");
    });
    it("repairs out-of-range progress to zero and writes it", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-status": "todo", "custom-todo-progress": "101" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.progress).toBe(0);
        expect(r.attrWrites["custom-todo-progress"]).toBe("0");
    });
    it("normalizes leading zeros to the canonical integer string", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-status": "todo", "custom-todo-progress": "050" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.progress).toBe(50);
        expect(r.attrWrites["custom-todo-progress"]).toBe("50");
    });
    it("reconciling a checked marker to done forces progress 100", () => {
        const r = normalizeTask({
            block: { ...block, markdown: "- [x] Write" },
            attrs: { ...attrs, "custom-todo-status": "todo", "custom-todo-progress": "45" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("done");
        expect(r.task.progress).toBe(100);
        expect(r.attrWrites["custom-todo-progress"]).toBe("100");
    });
    it("reconciling an unchecked done task to todo forces progress zero", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-status": "done", "custom-todo-progress": "45" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("todo");
        expect(r.task.progress).toBe(0);
        expect(r.attrWrites["custom-todo-progress"]).toBe("0");
    });
});

describe("normalizeTask description", () => {
    it("keeps the supplied description verbatim", () => {
        const r = normalizeTask({
            block, attrs, docDate: "2026-12-07", description: "第一行\n第二行"
        })!;
        expect(r.task.description).toBe("第一行\n第二行");
    });
    it("defaults a missing description to an empty string", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07" })!;
        expect(r.task.description).toBe("");
    });
});

describe("filters and sorting", () => {
    const tasks = [
        { id: "a", title: "Alpha", start: "2026-12-05", end: "2026-12-08", status: "doing", priority: "1", created: "3", docId: "d1", docDate: "2026-12-05", logCount: 0, marker: " ", progress: 0, description: "" },
        { id: "b", title: "Beta", start: "2026-12-07", end: "", status: "todo", priority: "0", created: "2", docId: "d2", docDate: "2026-12-07", logCount: 2, marker: " ", progress: 0, description: "" },
        { id: "c", title: "Gamma", start: "2026-12-01", end: "", status: "doing", priority: "2", created: "1", docId: "d3", docDate: "2026-12-01", logCount: 0, marker: " ", progress: 0, description: "" },
        { id: "d", title: "Delta", start: "2026-12-10", end: "2026-12-11", status: "todo", priority: "2", created: "4", docId: "d4", docDate: "2026-12-10", logCount: 0, marker: " ", progress: 0, description: "" }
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
            { id: "e", title: "Echo", start: "2026-12-01", end: "", status: "done", priority: "2", created: "5", docId: "d5", docDate: "2026-12-01", logCount: 0, marker: "x", progress: 0, description: "" },
            { id: "f", title: "Foxtrot", start: "2026-12-01", end: "", status: "cancelled", priority: "2", created: "6", docId: "d6", docDate: "2026-12-01", logCount: 0, marker: " ", progress: 0, description: "" }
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
            { id: "e", title: "Echo", start: "2026-12-05", end: "2026-12-08", status: "done", priority: "2", created: "5", docId: "d5", docDate: "2026-12-05", logCount: 0, marker: "x", progress: 0, description: "" },
            { id: "f", title: "Foxtrot", start: "2026-12-05", end: "2026-12-08", status: "cancelled", priority: "2", created: "6", docId: "d6", docDate: "2026-12-05", logCount: 0, marker: " ", progress: 0, description: "" }
        ];
        expect(filterStripTasks([...tasks, ...extra], "d9", "2026-12-07", true).map(t => t.id))
            .toEqual(["a", "e", "f"]);
        expect(filterStripTasks([...tasks, ...extra], "d9", "2026-12-07", false).map(t => t.id))
            .toEqual(["a"]);
    });
});

describe("groupTasksByMonth", () => {
    function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
        return {
            id,
            title: id,
            start,
            end: "",
            status: "done",
            priority: "2",
            created: id,
            docId: `doc-${id}`,
            docDate: start,
            logCount: 0,
            marker: "x",
            progress: 100,
            description: "",
            ...overrides
        };
    }

    it("returns an empty array when there are no tasks", () => {
        expect(groupTasksByMonth([])).toEqual([]);
    });

    it("groups tasks by their start month, newest month first", () => {
        const groups = groupTasksByMonth([
            task("oct", "2026-10-20"),
            task("dec", "2026-12-02"),
            task("nov", "2026-11-15")
        ]);
        expect(groups.map((group) => group.month)).toEqual(["2026-12", "2026-11", "2026-10"]);
        expect(groups.map((group) => group.tasks.map((item) => item.id))).toEqual([
            ["dec"],
            ["nov"],
            ["oct"]
        ]);
    });

    it("uses the start date rather than the end date", () => {
        const groups = groupTasksByMonth([
            task("cross", "2026-11-28", { end: "2026-12-05" })
        ]);
        expect(groups.map((group) => group.month)).toEqual(["2026-11"]);
    });

    it("sorts the tasks inside a month by priority, start and creation", () => {
        const groups = groupTasksByMonth([
            task("low", "2026-12-01", { priority: "2" }),
            task("high-late", "2026-12-09", { priority: "0" }),
            task("high-early", "2026-12-03", { priority: "0", created: "a" }),
            task("mid", "2026-12-05", { priority: "1" })
        ]);
        expect(groups[0].tasks.map((item) => item.id)).toEqual([
            "high-early",
            "high-late",
            "mid",
            "low"
        ]);
    });

    it("sorts months across year boundaries", () => {
        const groups = groupTasksByMonth([
            task("dec25", "2025-12-31"),
            task("jan26", "2026-01-01")
        ]);
        expect(groups.map((group) => group.month)).toEqual(["2026-01", "2025-12"]);
    });
});

it("maps status to marker", () => {
    expect(statusToMarker("done")).toBe("x");
    expect(statusToMarker("todo")).toBe(" ");
    expect(statusToMarker("doing")).toBe(" ");
    expect(statusToMarker("cancelled")).toBe(" ");
});

describe("normalizeTask reminders", () => {
    it("parses a reminder timestamp and sent flag", () => {
        const r = normalizeTask({
            block,
            attrs: {
                ...attrs,
                "custom-todo-remind": "2026-12-09 09:00",
                "custom-todo-remind-sent": "1"
            },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remind).toBe("2026-12-09 09:00");
        expect(r.task.remindSent).toBe(true);
    });

    it("clears an invalid reminder stamp", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-remind": "2026-13-40 25:99" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remind).toBeUndefined();
        expect(r.attrWrites["custom-todo-remind"]).toBeNull();
    });

    it("clears an orphan sent flag when no reminder is set", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-remind-sent": "1" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remindSent).toBeUndefined();
        expect(r.attrWrites["custom-todo-remind-sent"]).toBeNull();
    });

    it("parses the reminder acknowledgment stamp", () => {
        const r = normalizeTask({
            block,
            attrs: {
                ...attrs,
                "custom-todo-remind": "2026-12-09 09:00",
                "custom-todo-remind-ack": "2026-12-09 09:00"
            },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remindAck).toBe("2026-12-09 09:00");
        expect(r.attrWrites["custom-todo-remind-ack"]).toBeUndefined();
    });

    it("keeps an acknowledgment stamp after the reminder is cleared", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-remind-ack": "2026-12-09 09:00" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remindAck).toBe("2026-12-09 09:00");
        expect(r.task.remind).toBeUndefined();
    });

    it("clears an invalid acknowledgment stamp", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-remind-ack": "yesterday" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.remindAck).toBeUndefined();
        expect(r.attrWrites["custom-todo-remind-ack"]).toBeNull();
    });
});

describe("normalizeTask completion stamp", () => {
    const doneBlock = { ...block, markdown: "- [x] Write" };

    it("reads a valid completion stamp on a done task", () => {
        const r = normalizeTask({
            block: doneBlock,
            attrs: {
                ...attrs,
                "custom-todo-status": "done",
                "custom-todo-done-at": "2026-12-15 11:05"
            },
            docDate: "2026-12-07"
        })!;
        expect(r.task.doneAt).toBe("2026-12-15 11:05");
        expect(r.attrWrites["custom-todo-done-at"]).toBeUndefined();
    });

    it("treats a malformed completion stamp as missing and clears it", () => {
        const r = normalizeTask({
            block: doneBlock,
            attrs: {
                ...attrs,
                "custom-todo-status": "done",
                "custom-todo-done-at": "2026-12-15"
            },
            docDate: "2026-12-07"
        })!;
        expect(r.task.doneAt).toBeUndefined();
        expect(r.attrWrites["custom-todo-done-at"]).toBeNull();
        expect(r.attrWrites["custom-todo-status"]).toBeUndefined();
    });

    it("ignores and clears a stale completion stamp on a non-done task", () => {
        const r = normalizeTask({
            block,
            attrs: {
                ...attrs,
                "custom-todo-done-at": "2026-12-15 11:05"
            },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("doing");
        expect(r.task.doneAt).toBeUndefined();
        expect(r.attrWrites["custom-todo-done-at"]).toBeNull();
    });

    it("leaves legacy done tasks without a completion stamp untouched", () => {
        const r = normalizeTask({
            block: doneBlock,
            attrs: { ...attrs, "custom-todo-status": "done" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.doneAt).toBeUndefined();
        expect(r.attrWrites["custom-todo-done-at"]).toBeUndefined();
    });

    it("does not invent a completion stamp when the checkbox was ticked in the note", () => {
        const r = normalizeTask({
            block: doneBlock,
            attrs: { ...attrs, "custom-todo-status": "todo" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.status).toBe("done");
        expect(r.task.doneAt).toBeUndefined();
        expect(r.attrWrites["custom-todo-done-at"]).toBeUndefined();
    });
});

describe("meeting backlink", () => {
    it("reads custom-todo-meeting into task.meetingId", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-meeting": "callout-1" },
            docDate: "2026-12-05"
        })!;
        expect(r.task.meetingId).toBe("callout-1");
    });
});

describe("meeting isolation", () => {
    it("ignores a meeting callout even if it reaches the task loader", () => {
        expect(
            normalizeTask({
                block: {
                    ...block,
                    type: "callout",
                    markdown: "> [!NOTE]\n> 10:00–11:00 周会"
                },
                attrs: { "custom-calendar-account": "a1", "custom-calendar-uid": "u1" },
                docDate: "2026-12-11"
            })
        ).toBeNull();
    });
});

describe("column display grouping", () => {
    function task(id: string, overrides: Partial<Task> = {}): Task {
        return {
            id,
            title: id,
            start: "2026-12-07",
            end: "",
            status: "todo",
            priority: "1",
            created: "2026-12-07 10:00",
            docId: `doc-${id}`,
            docDate: "2026-12-07",
            logCount: 0,
            marker: " ",
            progress: 0,
            description: "",
            ...overrides
        };
    }

    it("groups by priority in P0→P2 order, hiding empty priorities", () => {
        const groups = groupTasksByPriority([
            task("p2a", { priority: "2", start: "2026-12-09" }),
            task("p0", { priority: "0", start: "2026-12-10" }),
            task("p2b", { priority: "2", start: "2026-12-08" })
        ]);
        expect(groups.map((group) => (group.kind === "priority" ? group.priority : "?"))).toEqual([
            "0",
            "2"
        ]);
        expect(groups[0].tasks.map((entry) => entry.id)).toEqual(["p0"]);
        // Within a priority: start date, then creation time.
        expect(groups[1].tasks.map((entry) => entry.id)).toEqual(["p2b", "p2a"]);
    });

    it("groups by start date ascending, past first", () => {
        const groups = groupTasksByStartDate([
            task("later", { start: "2026-12-20", priority: "2" }),
            task("earlier-p2", { start: "2026-12-01", priority: "2", created: "2026-12-02" }),
            task("earlier-p0", { start: "2026-12-01", priority: "0", created: "2026-12-01" })
        ]);
        expect(groups.map((group) => (group.kind === "start" ? group.date : "?"))).toEqual([
            "2026-12-01",
            "2026-12-20"
        ]);
        // Within a date: priority, then creation time.
        expect(groups[0].tasks.map((entry) => entry.id)).toEqual(["earlier-p0", "earlier-p2"]);
    });

    it("groups by due date ascending and puts tasks without a due date last", () => {
        const groups = groupTasksByDueDate([
            task("none-a", { end: "", priority: "2" }),
            task("due-late", { end: "2026-12-31", priority: "2" }),
            task("due-early", { end: "2026-12-05", priority: "0" }),
            task("none-b", { end: "", priority: "0", start: "2026-12-01" })
        ]);
        expect(
            groups.map((group) => (group.kind === "due" ? group.date : group.kind))
        ).toEqual(["2026-12-05", "2026-12-31", "noDue"]);
        // Within a due group: priority, start, created.
        expect(groups[2].tasks.map((entry) => entry.id)).toEqual(["none-b", "none-a"]);
    });

    it("returns no groups for an empty list", () => {
        expect(groupTasksByPriority([])).toEqual([]);
        expect(groupTasksByStartDate([])).toEqual([]);
        expect(groupTasksByDueDate([])).toEqual([]);
    });
});

describe("normalizeTask private mark", () => {
    it("reads custom-todo-private=1 into private: true", () => {
        const r = normalizeTask({
            block,
            attrs: { ...attrs, "custom-todo-private": "1" },
            docDate: "2026-12-07"
        })!;
        expect(r.task.private).toBe(true);
    });

    it("omits private for a missing or non-'1' value without repairing or deleting it", () => {
        for (const raw of [undefined, "", "0", "true", "yes", "2"]) {
            const nextAttrs = raw === undefined ? { ...attrs } : { ...attrs, "custom-todo-private": raw };
            const r = normalizeTask({ block, attrs: nextAttrs, docDate: "2026-12-07" })!;
            expect(r.task.private).toBeUndefined();
            expect("private" in r.task).toBe(false);
            // The unknown / non-matching attribute is neither rewritten nor cleared.
            expect(r.attrWrites["custom-todo-private"]).toBeUndefined();
        }
    });

    it("keeps the private mark on done and cancelled tasks and adds no other repair", () => {
        for (const status of ["done", "cancelled"] as const) {
            const r = normalizeTask({
                block,
                attrs: { ...attrs, "custom-todo-status": status, "custom-todo-private": "1" },
                docDate: "2026-12-07"
            })!;
            expect(r.task.private).toBe(true);
            expect(r.attrWrites["custom-todo-private"]).toBeUndefined();
        }
    });
});
