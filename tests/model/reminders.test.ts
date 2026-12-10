import { describe, expect, it } from "vitest";
import { dueReminders, formatReminderStamp, reminderUnseen } from "@/model/reminders";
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

describe("reminderUnseen", () => {
    it("shows a reminder due exactly now", () => {
        expect(reminderUnseen(task({ remind: "2026-12-09 09:00" }), NOW)).toBe(true);
    });

    it("shows a past-due reminder that was not acknowledged", () => {
        expect(reminderUnseen(task({ remind: "2026-12-08 18:00" }), NOW)).toBe(true);
    });

    it("hides a future reminder (no advance notice)", () => {
        expect(reminderUnseen(task({ remind: "2026-12-09 09:01" }), NOW)).toBe(false);
    });

    it("hides tasks without a reminder", () => {
        expect(reminderUnseen(task(), NOW)).toBe(false);
        expect(reminderUnseen(task({ remind: "" }), NOW)).toBe(false);
    });

    it("hides done and cancelled tasks", () => {
        const done = task({ status: "done", remind: "2026-12-08 18:00" });
        const cancelled = task({ status: "cancelled", remind: "2026-12-08 18:00" });
        expect(reminderUnseen(done, NOW)).toBe(false);
        expect(reminderUnseen(cancelled, NOW)).toBe(false);
    });

    it("hides a reminder acknowledged for the current stamp", () => {
        const acked = task({ remind: "2026-12-08 18:00", remindAck: "2026-12-08 18:00" });
        expect(reminderUnseen(acked, NOW)).toBe(false);
    });

    it("shows again after the reminder time changes", () => {
        const moved = task({ remind: "2026-12-09 08:30", remindAck: "2026-12-08 18:00" });
        expect(reminderUnseen(moved, NOW)).toBe(true);
    });

    it("does not backfill reminders due before the icon baseline", () => {
        const old = task({ remind: "2026-12-08 18:00" });
        expect(reminderUnseen(old, NOW, "2026-12-09 09:00")).toBe(false);
        expect(reminderUnseen(old, NOW)).toBe(true);
        expect(reminderUnseen(old, NOW, "")).toBe(true);
    });

    it("shows reminders due after the icon baseline", () => {
        const fresh = task({ remind: "2026-12-09 08:30" });
        expect(reminderUnseen(fresh, NOW, "2026-12-01 00:00")).toBe(true);
    });
});
