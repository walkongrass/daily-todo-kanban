import { describe, expect, it } from "vitest";
import type { Task } from "@/model/tasks";
import { buildTimelineRows, groupTasksByDay, groupTasksByYear } from "@/model/timeline";

function task(id: string, start: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `Task ${id}`,
        start,
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-01-01 00:00",
        docId: `doc-${id}`,
        docDate: start,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function day(date: string) {
    return { date, tasks: [] as Task[] };
}

describe("groupTasksByDay", () => {
    it("groups by start date, newest first, priority-sorted within a day", () => {
        const groups = groupTasksByDay([
            task("a", "2026-12-07", { priority: "2" }),
            task("b", "2026-12-08", { priority: "0" }),
            task("c", "2026-12-07", { priority: "0" })
        ]);
        expect(groups.map((group) => group.date)).toEqual(["2026-12-08", "2026-12-07"]);
        expect(groups[1].tasks.map((item) => item.id)).toEqual(["c", "a"]);
    });
});

describe("buildTimelineRows", () => {
    it("returns no rows for no days", () => {
        expect(buildTimelineRows([])).toEqual([]);
    });

    it("packs 20 days into four serpentine rows of five", () => {
        const days = Array.from({ length: 20 }, (_, index) =>
            day(`2026-12-${String(20 - index).padStart(2, "0")}`)
        );
        const rows = buildTimelineRows(days);
        expect(rows.map((row) => row.days.length)).toEqual([5, 5, 5, 5]);
        expect(rows.map((row) => row.ltr)).toEqual([true, false, true, false]);
    });

    it("splits seven days into two rows", () => {
        const days = Array.from({ length: 7 }, (_, index) =>
            day(`2026-12-${String(10 - index).padStart(2, "0")}`)
        );
        expect(buildTimelineRows(days).map((row) => row.days.length)).toEqual([4, 3]);
    });
});

describe("groupTasksByYear", () => {
    it("groups years and months newest first with counts", () => {
        expect(
            groupTasksByYear([
                task("a", "2026-12-01"),
                task("b", "2026-12-08"),
                task("c", "2026-11-03"),
                task("d", "2027-01-04")
            ])
        ).toEqual([
            { year: "2027", count: 1, months: [{ month: "01", count: 1 }] },
            {
                year: "2026",
                count: 3,
                months: [
                    { month: "12", count: 2 },
                    { month: "11", count: 1 }
                ]
            }
        ]);
    });
});
