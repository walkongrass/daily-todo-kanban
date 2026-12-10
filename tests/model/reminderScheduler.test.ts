import { describe, expect, it, vi } from "vitest";
import { fireDueReminders } from "@/model/reminderScheduler";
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
        remind: "2026-12-09 09:00",
        ...overrides
    };
}

const NOW = new Date(2026, 11, 9, 9, 0, 0);

describe("fireDueReminders", () => {
    it("marks and notifies each due reminder once", async () => {
        const markSent = vi.fn(async () => {});
        const notify = vi.fn(async () => {});
        const due = task();

        const fired = await fireDueReminders({
            tasks: [due],
            now: NOW,
            markSent,
            notify
        });

        expect(fired).toEqual(["t1"]);
        expect(markSent).toHaveBeenCalledWith("t1");
        expect(notify).toHaveBeenCalledWith(due);
    });

    it("does nothing for future or already-sent reminders", async () => {
        const markSent = vi.fn(async () => {});
        const notify = vi.fn(async () => {});
        const future = task({ id: "a", remind: "2026-12-09 10:00" });
        const sent = task({ id: "b", remind: "2026-12-09 08:00", remindSent: true });

        const fired = await fireDueReminders({
            tasks: [future, sent],
            now: NOW,
            markSent,
            notify
        });

        expect(fired).toEqual([]);
        expect(markSent).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it("keeps going when one reminder fails and reports the error", async () => {
        const markSent = vi.fn(async (id: string) => {
            if (id === "bad") throw new Error("kernel down");
        });
        const notify = vi.fn(async () => {});
        const bad = task({ id: "bad" });
        const good = task({ id: "good" });
        const onError = vi.fn();

        const fired = await fireDueReminders({
            tasks: [bad, good],
            now: NOW,
            markSent,
            notify,
            onError
        });

        expect(fired).toEqual(["good"]);
        expect(onError).toHaveBeenCalledWith(bad, expect.any(Error));
        expect(notify).toHaveBeenCalledTimes(1);
    });
});
