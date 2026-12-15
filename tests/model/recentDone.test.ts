import { beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import {
    completionDate,
    completionLabel,
    groupRecentDone,
    isRecentDone,
    partitionRecentDone,
    sortRecentDone
} from "@/model/recentDone";
import type { Task } from "@/model/tasks";

function task(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `任务 ${id}`,
        start: "2026-12-10",
        end: "",
        status: "done",
        priority: "2",
        created: "2026-12-10 10:00",
        docId: "doc-1",
        docDate: "2026-12-10",
        logCount: 0,
        marker: "x",
        progress: 100,
        description: "",
        ...overrides
    };
}

const TODAY = "2026-12-15";

beforeEach(() => {
    setMessages(
        {
            recentDoneToday: "今天 {time} 完成",
            recentDoneYesterday: "昨天 {time} 完成",
            recentDoneDate: "{date} 完成",
            recentDoneTodayNoTime: "今天完成",
            recentDoneYesterdayNoTime: "昨天完成",
            recentDoneHeading: "最近完成",
            recentDoneRange: "近 7 天",
            recentDoneJustNow: "刚完成"
        },
        "zh-CN"
    );
});

describe("completionDate", () => {
    it("uses the done-at date when present", () => {
        expect(completionDate(task("a", { doneAt: "2026-12-14 18:20", end: "2026-12-01" }))).toBe(
            "2026-12-14"
        );
    });

    it("falls back to the legacy end date when done-at is missing", () => {
        expect(completionDate(task("a", { end: "2026-12-13" }))).toBe("2026-12-13");
    });

    it("returns an empty string when neither date is usable", () => {
        expect(completionDate(task("a"))).toBe("");
        expect(completionDate(task("a", { end: "not-a-date" }))).toBe("");
    });

    it("treats an invalid done-at as missing and falls back to end", () => {
        expect(completionDate(task("a", { doneAt: "bad", end: "2026-12-13" }))).toBe(
            "2026-12-13"
        );
        expect(completionDate(task("a", { doneAt: "2026-12-15 25:99" }))).toBe("2026-12-15");
    });
});

describe("isRecentDone", () => {
    it("includes today and today-6, and excludes today-7", () => {
        expect(isRecentDone(task("a", { doneAt: "2026-12-15 00:00" }), TODAY)).toBe(true);
        expect(isRecentDone(task("a", { doneAt: "2026-12-15 23:59" }), TODAY)).toBe(true);
        expect(isRecentDone(task("a", { doneAt: "2026-12-09 00:00" }), TODAY)).toBe(true);
        expect(isRecentDone(task("a", { doneAt: "2026-12-08 23:59" }), TODAY)).toBe(false);
    });

    it("excludes future completion dates", () => {
        expect(isRecentDone(task("a", { doneAt: "2026-12-16 09:00" }), TODAY)).toBe(false);
        expect(isRecentDone(task("a", { end: "2026-12-20" }), TODAY)).toBe(false);
    });

    it("prefers done-at over end when deciding the window", () => {
        // done-at is outside the window even though end is today
        expect(
            isRecentDone(task("a", { doneAt: "2026-12-08 10:00", end: "2026-12-15" }), TODAY)
        ).toBe(false);
        // done-at is recent even though the legacy end is old
        expect(
            isRecentDone(task("a", { doneAt: "2026-12-15 10:00", end: "2026-10-01" }), TODAY)
        ).toBe(true);
    });

    it("uses the legacy end date as a date-only completion date", () => {
        expect(isRecentDone(task("a", { end: "2026-12-15" }), TODAY)).toBe(true);
        expect(isRecentDone(task("a", { end: "2026-12-09" }), TODAY)).toBe(true);
        expect(isRecentDone(task("a", { end: "2026-12-08" }), TODAY)).toBe(false);
    });

    it("never treats a task without a completion date as recent", () => {
        expect(isRecentDone(task("a"), TODAY)).toBe(false);
    });
});

describe("sortRecentDone", () => {
    it("orders by completion time descending", () => {
        const tasks = [
            task("early", { doneAt: "2026-12-15 09:20" }),
            task("late", { doneAt: "2026-12-15 11:05" }),
            task("mid", { doneAt: "2026-12-14 18:20" })
        ];
        expect(sortRecentDone(tasks).map((t) => t.id)).toEqual(["late", "early", "mid"]);
    });

    it("compares legacy dates at 00:00 against done-at times", () => {
        const legacy = task("legacy", { end: "2026-12-15" });
        const stamped = task("stamped", { doneAt: "2026-12-15 00:01" });
        const previousDay = task("previous", { doneAt: "2026-12-14 23:59" });
        expect(sortRecentDone([legacy, previousDay, stamped]).map((t) => t.id)).toEqual([
            "stamped",
            "legacy",
            "previous"
        ]);
    });

    it("breaks ties by created descending and keeps the original order last", () => {
        const tasks = [
            task("older", { doneAt: "2026-12-15 11:05", created: "2026-12-10 09:00" }),
            task("newer", { doneAt: "2026-12-15 11:05", created: "2026-12-12 09:00" }),
            task("first", { doneAt: "2026-12-15 11:05", created: "2026-12-12 09:00" })
        ];
        expect(sortRecentDone(tasks).map((t) => t.id)).toEqual(["newer", "first", "older"]);
    });

    it("does not mutate the input array", () => {
        const tasks = [
            task("a", { doneAt: "2026-12-15 09:00" }),
            task("b", { doneAt: "2026-12-15 10:00" })
        ];
        sortRecentDone(tasks);
        expect(tasks.map((t) => t.id)).toEqual(["a", "b"]);
    });
});

describe("groupRecentDone and partitionRecentDone", () => {
    it("keeps only recent tasks, sorted newest first", () => {
        const tasks = [
            task("old", { doneAt: "2026-12-08 10:00" }),
            task("late", { doneAt: "2026-12-15 11:05" }),
            task("none"),
            task("legacy", { end: "2026-12-14" })
        ];
        expect(groupRecentDone(tasks, TODAY).map((t) => t.id)).toEqual(["late", "legacy"]);
    });

    it("splits recent and rest without overlap, keeping rest order", () => {
        const restA = task("restA", { doneAt: "2026-12-01 10:00" });
        const recent = task("recent", { doneAt: "2026-12-15 10:00" });
        const noDate = task("noDate");
        const restB = task("restB", { doneAt: "2026-11-01 10:00" });
        const split = partitionRecentDone([restA, recent, noDate, restB], TODAY);
        expect(split.recent.map((t) => t.id)).toEqual(["recent"]);
        expect(split.rest.map((t) => t.id)).toEqual(["restA", "noDate", "restB"]);
    });

    it("counts stay mutually exclusive", () => {
        const tasks = [
            task("a", { doneAt: "2026-12-15 10:00" }),
            task("b", { doneAt: "2026-12-09 08:00" }),
            task("c", { doneAt: "2026-12-08 08:00" }),
            task("d")
        ];
        const split = partitionRecentDone(tasks, TODAY);
        expect(split.recent.length + split.rest.length).toBe(tasks.length);
        expect(split.recent.map((t) => t.id)).toEqual(["a", "b"]);
        expect(split.rest.map((t) => t.id)).toEqual(["c", "d"]);
    });
});

describe("completionLabel", () => {
    it("labels today and yesterday completions with the time", () => {
        expect(completionLabel(task("a", { doneAt: "2026-12-15 11:05" }), TODAY)).toBe(
            "今天 11:05 完成"
        );
        expect(completionLabel(task("a", { doneAt: "2026-12-14 18:20" }), TODAY)).toBe(
            "昨天 18:20 完成"
        );
    });

    it("labels earlier completions with the date only", () => {
        expect(completionLabel(task("a", { doneAt: "2026-12-13 09:00" }), TODAY)).toBe(
            "12月13日 完成"
        );
        expect(completionLabel(task("a", { doneAt: "2026-12-09 09:00" }), TODAY)).toBe(
            "12月9日 完成"
        );
    });

    it("includes the year for a different calendar year", () => {
        expect(
            completionLabel(task("a", { doneAt: "2025-12-31 23:10" }), "2026-01-02")
        ).toBe("2025年12月31日 完成");
    });

    it("omits the time for legacy tasks without done-at", () => {
        expect(completionLabel(task("a", { end: "2026-12-15" }), TODAY)).toBe("今天完成");
        expect(completionLabel(task("a", { end: "2026-12-14" }), TODAY)).toBe("昨天完成");
        expect(completionLabel(task("a", { end: "2026-12-11" }), TODAY)).toBe("12月11日 完成");
    });

    it("returns an empty string without a completion date", () => {
        expect(completionLabel(task("a"), TODAY)).toBe("");
    });
});
