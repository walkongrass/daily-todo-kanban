import { describe, expect, it } from "vitest";
import { dueReminders, formatReminderStamp } from "@/model/reminders";
import type { Task } from "@/model/tasks";

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-07",
        end: "2026-12-09",
        status: "todo",
        priority: "2",
        created: "20261207100000-abc",
        docId: "d1",
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

const NOW = new Date(2026, 11, 9, 9, 0, 0); // 2026-12-09 09:00 local

describe("formatReminderStamp", () => {
    it("formats local time with zero padding", () => {
        expect(formatReminderStamp(new Date(2026, 0, 5, 7, 3))).toBe("2026-01-05 07:03");
        expect(formatReminderStamp(NOW)).toBe("2026-12-09 09:00");
    });
});

describe("dueReminders", () => {
    it("returns a reminder due exactly now", () => {
        const due = task({ remind: "2026-12-09 09:00" });
        expect(dueReminders([due], NOW)).toEqual([due]);
    });

    it("returns past-due unsent reminders", () => {
        const due = task({ remind: "2026-12-08 18:00" });
        expect(dueReminders([due], NOW)).toEqual([due]);
    });

    it("skips future reminders", () => {
        const later = task({ remind: "2026-12-09 09:01" });
        expect(dueReminders([later], NOW)).toEqual([]);
    });

    it("skips already-sent reminders", () => {
        const sent = task({ remind: "2026-12-08 18:00", remindSent: true });
        expect(dueReminders([sent], NOW)).toEqual([]);
    });

    it("skips done and cancelled tasks", () => {
        const done = task({ status: "done", remind: "2026-12-08 18:00" });
        const cancelled = task({ status: "cancelled", remind: "2026-12-08 18:00" });
        expect(dueReminders([done, cancelled], NOW)).toEqual([]);
    });

    it("includes doing tasks and skips tasks without a reminder", () => {
        const doing = task({ id: "a", status: "doing", remind: "2026-12-08 18:00" });
        const none = task({ id: "b" });
        expect(dueReminders([doing, none], NOW)).toEqual([doing]);
    });
});
