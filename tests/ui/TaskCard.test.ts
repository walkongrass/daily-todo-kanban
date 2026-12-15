import { fireEvent, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
        reminderDueIcon: "提醒时间到了",
        recentDoneJustNow: "刚完成"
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

    it("strips inline references from the preview text and shows them as thumbnails", () => {
        const { getByTestId, getAllByTestId } = render(TaskCard, {
            props: {
                task: task({ description: "看这行 ![](assets/inline.png) 保留" })
            }
        });

        const text = getByTestId("task-description-t1").textContent ?? "";
        expect(text).toContain("看这行");
        expect(text).toContain("保留");
        expect(text).not.toContain("![](");
        expect(getAllByTestId("card-desc-thumb")).toHaveLength(1);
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

describe("TaskCard mobile interactions", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("renders the completion circle only on mobile and keeps desktop cards unchanged", () => {
        const desktop = render(TaskCard, { props: { task: task() } });
        const desktopCard = desktop.container.querySelector(".task-card") as HTMLElement;
        expect(desktop.container.querySelector('[data-testid="card-done-t1"]')).toBeNull();
        expect(desktopCard.getAttribute("draggable")).toBe("true");

        const mobile = render(TaskCard, { props: { task: task(), mobile: true } });
        const mobileCard = mobile.container.querySelector(".task-card") as HTMLElement;
        expect(
            mobile.container.querySelector('[data-testid="card-done-t1"]')
        ).not.toBeNull();
        expect(mobileCard.getAttribute("draggable")).toBeNull();
    });

    it("toggles completion from the circle without opening the detail", async () => {
        const onToggleDone = vi.fn();
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), mobile: true, onToggleDone, onOpenDetail }
        });

        await fireEvent.click(getByTestId("card-done-t1"));
        expect(onToggleDone).toHaveBeenCalledWith("t1", true);
        expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("asks to restore the task when the circle is tapped on a done card", async () => {
        const onToggleDone = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: {
                task: task({ status: "done" }),
                mobile: true,
                onToggleDone
            }
        });

        await fireEvent.click(getByTestId("card-done-t1"));
        expect(onToggleDone).toHaveBeenCalledWith("t1", false);
    });

    it("opens the detail on a mobile tap", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), mobile: true, onOpenDetail }
        });

        await fireEvent.click(getByTestId("task-t1"));
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("fires the long-press callback after 500ms and suppresses the follow-up click", async () => {
        const onLongPress = vi.fn();
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), mobile: true, onLongPress, onOpenDetail }
        });
        const card = getByTestId("task-t1");

        await fireEvent.pointerDown(card, { clientX: 10, clientY: 10 });
        vi.advanceTimersByTime(500);
        expect(onLongPress).toHaveBeenCalledWith("t1");

        await fireEvent.click(card);
        expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("does not long-press when the finger moves more than 10px", async () => {
        const onLongPress = vi.fn();
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), mobile: true, onLongPress, onOpenDetail }
        });
        const card = getByTestId("task-t1");

        await fireEvent.pointerDown(card, { clientX: 10, clientY: 10 });
        await fireEvent.pointerMove(card, { clientX: 30, clientY: 10 });
        vi.advanceTimersByTime(500);
        expect(onLongPress).not.toHaveBeenCalled();

        await fireEvent.click(card);
        expect(onOpenDetail).toHaveBeenCalledWith("t1");
    });

    it("cancels the press when the board scrolls", async () => {
        const onLongPress = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), mobile: true, onLongPress }
        });

        await fireEvent.pointerDown(getByTestId("task-t1"), { clientX: 10, clientY: 10 });
        await fireEvent.scroll(window);
        vi.advanceTimersByTime(500);
        expect(onLongPress).not.toHaveBeenCalled();
    });

    it("keeps desktop clicks on the delegated path", async () => {
        const onOpenDetail = vi.fn();
        const { getByTestId } = render(TaskCard, {
            props: { task: task(), onOpenDetail }
        });

        await fireEvent.click(getByTestId("task-t1"));
        expect(onOpenDetail).not.toHaveBeenCalled();
    });
});

describe("TaskCard markdown preview", () => {
    it("strips markdown syntax in the card preview text", () => {
        const { getByTestId } = render(TaskCard, {
            props: {
                task: task({
                    description:
                        "## 标题\n\n**粗体** 与 [链接](https://x)\n\n- 项一\n```js\nconst a = 1;\n```"
                })
            }
        });
        expect(getByTestId("task-description-t1").textContent).toBe(
            "标题\n粗体 与 链接\n项一\nconst a = 1;"
        );
    });
});

describe("TaskCard recent done states", () => {
    it("marks a recent-done card and shows its completion label", () => {
        const { getByTestId } = render(TaskCard, {
            props: {
                task: task({ status: "done", progress: 100, marker: "x" }),
                recentDone: true,
                completionLabel: "今天 11:05 完成"
            }
        });
        const card = getByTestId("task-t1");
        expect(card.getAttribute("data-recent-done")).toBe("1");
        expect(getByTestId("recent-done-label-t1").textContent).toContain("今天 11:05 完成");
    });

    it("does not mark a card as recent-done by default", () => {
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: {
                task: task({ status: "done", progress: 100, marker: "x" }),
                completionLabel: "12月1日 完成"
            }
        });
        expect(getByTestId("task-t1").getAttribute("data-recent-done")).toBeNull();
        expect(getByTestId("recent-done-label-t1").textContent).toContain("12月1日 完成");
    });

    it("hides the completion label when no completion date is known", () => {
        const { queryByTestId } = render(TaskCard, {
            props: { task: task({ status: "done", progress: 100, marker: "x" }) }
        });
        expect(queryByTestId("recent-done-label-t1")).toBeNull();
    });

    it("shows the just-completed tag and highlight only while justDone is set", () => {
        const first = render(TaskCard, {
            props: {
                task: task({ id: "t1", status: "done", progress: 100, marker: "x" }),
                recentDone: true,
                justDone: true
            }
        });
        expect(first.getByTestId("task-t1").classList.contains("is-just-done")).toBe(true);
        expect(first.getByTestId("just-done-tag").textContent).toBe("刚完成");
        first.unmount();

        const second = render(TaskCard, {
            props: {
                task: task({ id: "t1", status: "done", progress: 100, marker: "x" }),
                recentDone: true,
                justDone: false
            }
        });
        expect(second.getByTestId("task-t1").classList.contains("is-just-done")).toBe(false);
        expect(second.queryByTestId("just-done-tag")).toBeNull();
    });
});
