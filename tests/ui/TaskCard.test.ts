import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import TaskCard from "@/ui/TaskCard.svelte";

// Fixed wall clock so the reminder bell is deterministic in tests.
vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 9, 9, 0, 0))
}));

setMessages(
    {
        progress: "进度",
        logs: "进展",
        imageMissing: "图片不存在：{asset}",
        reminderDueIcon: "提醒时间到了"
    },
    "zh-CN"
);

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-07 10:00",
        docId: "doc-1",
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

describe("TaskCard description images", () => {
    it("strips standalone image references from the text preview and shows a thumbnail", () => {
        const { getByTestId, getAllByTestId } = render(TaskCard, {
            props: {
                task: task({ description: "验收：到期提醒编辑\n![](assets/a.png)" })
            }
        });

        expect(getByTestId("task-description-t1").textContent).toBe("验收：到期提醒编辑");
        const thumbs = getAllByTestId("card-desc-thumb");
        expect(thumbs).toHaveLength(1);
        expect(thumbs[0].querySelector("img")?.getAttribute("src")).toBe("/assets/a.png");
    });

    it("shows at most three thumbnails in order plus a non-interactive +N hint", () => {
        const description = [
            "![](assets/1.png)",
            "文字",
            "![](assets/2.png)",
            "![](assets/3.png)",
            "![](assets/4.png)"
        ].join("\n");
        const { getAllByTestId, getByTestId } = render(TaskCard, {
            props: { task: task({ description }) }
        });

        const thumbs = getAllByTestId("card-desc-thumb");
        expect(
            thumbs.map((thumb) => thumb.querySelector("img")?.getAttribute("src"))
        ).toEqual(["/assets/1.png", "/assets/2.png", "/assets/3.png"]);
        expect(thumbs.some((thumb) => thumb.tagName === "BUTTON")).toBe(false);
        expect(thumbs.some((thumb) => thumb.querySelector("button") !== null)).toBe(false);

        const more = getByTestId("card-desc-thumb-more");
        expect(more.textContent).toBe("+1");
        expect(more.tagName).not.toBe("BUTTON");
    });

    it("keeps mixed lines with inline references as text", () => {
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: {
                task: task({ description: "看这行 ![](assets/inline.png) 保留" })
            }
        });

        expect(getByTestId("task-description-t1").textContent).toContain(
            "![](assets/inline.png)"
        );
        expect(queryByTestId("card-desc-thumb")).toBeNull();
    });

    it("shows thumbnails without an empty text line when the description has only images", () => {
        const { queryByTestId, getAllByTestId } = render(TaskCard, {
            props: { task: task({ description: "![](assets/a.png)" }) }
        });

        expect(queryByTestId("task-description-t1")).toBeNull();
        expect(getAllByTestId("card-desc-thumb")).toHaveLength(1);
    });

    it("shows a missing placeholder when a thumbnail fails to load", async () => {
        const { getByTestId, getAllByTestId } = render(TaskCard, {
            props: { task: task({ description: "![](assets/gone.png)" }) }
        });

        const img = getAllByTestId("card-desc-thumb")[0].querySelector(
            "img"
        ) as HTMLImageElement;
        await fireEvent.error(img);

        expect(getByTestId("card-desc-thumb-missing").textContent).toContain(
            "图片不存在：assets/gone.png"
        );
    });

    it("renders no thumbnail row when the description has no images", () => {
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: { task: task({ description: "纯文字描述" }) }
        });

        expect(getByTestId("task-description-t1").textContent).toBe("纯文字描述");
        expect(queryByTestId("card-desc-images")).toBeNull();
    });
});

describe("TaskCard reminder bell", () => {
    it("shows the bell for a due reminder that was not acknowledged", () => {
        const { getByTestId } = render(TaskCard, {
            props: { task: task({ remind: "2026-12-09 08:30" }) }
        });

        const bell = getByTestId("card-reminder-t1");
        expect(bell.getAttribute("title")).toBe("提醒时间到了");
        expect(bell.getAttribute("aria-label")).toBe("提醒时间到了");
        expect(bell.querySelector("svg")).not.toBeNull();
    });

    it("hides the bell for a future reminder", () => {
        const { queryByTestId } = render(TaskCard, {
            props: { task: task({ remind: "2026-12-09 09:01" }) }
        });
        expect(queryByTestId("card-reminder-t1")).toBeNull();
    });

    it("hides the bell once the reminder is acknowledged", () => {
        const { queryByTestId } = render(TaskCard, {
            props: {
                task: task({ remind: "2026-12-09 08:30", remindAck: "2026-12-09 08:30" })
            }
        });
        expect(queryByTestId("card-reminder-t1")).toBeNull();
    });

    it("hides the bell for finished tasks even when due", () => {
        const { queryByTestId } = render(TaskCard, {
            props: { task: task({ status: "done", remind: "2026-12-09 08:30" }) }
        });
        expect(queryByTestId("card-reminder-t1")).toBeNull();
    });

    it("hides the bell when the reminder master switch is off", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            reminderEnabled: false,
            priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
        });
        const { queryByTestId } = render(TaskCard, {
            props: { task: task({ remind: "2026-12-09 08:30" }) }
        });
        expect(queryByTestId("card-reminder-t1")).toBeNull();
    });

    it("does not backfill reminders due before the icon baseline", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            reminderIconSince: "2026-12-09 09:00",
            priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
        });
        const { queryByTestId } = render(TaskCard, {
            props: { task: task({ remind: "2026-12-08 18:00" }) }
        });
        expect(queryByTestId("card-reminder-t1")).toBeNull();
    });
});
