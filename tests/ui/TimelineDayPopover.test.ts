import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import TimelineDayPopover from "@/ui/TimelineDayPopover.svelte";

setMessages(
    {
        filterToday: "今天",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        timelineCloseDay: "关闭任务展开层",
        timelineItemCount: "{count} 项"
    },
    "zh_CN"
);

function task(id: string, title: string): Task {
    return {
        id,
        title,
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-01-01 00:00",
        docId: `doc-${id}`,
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: ""
    };
}

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

describe("TimelineDayPopover", () => {
    it("renders custom priority names", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByRole } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", meetings: [], tasks: [task("a", "Alpha")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose: vi.fn(),
                onOpenTask: vi.fn()
            }
        });

        expect(getByRole("dialog").textContent).toContain("普通");
    });

    it("lists every task and opens one", async () => {
        const onOpenTask = vi.fn();
        const { getByRole, getByText } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", meetings: [], tasks: [task("a", "Alpha"), task("b", "Beta")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose: vi.fn(),
                onOpenTask
            }
        });
        expect(getByRole("dialog")).toBeTruthy();
        expect(getByText("Alpha")).toBeTruthy();
        expect(getByText("Beta")).toBeTruthy();
        await fireEvent.click(getByText("Alpha"));
        expect(onOpenTask).toHaveBeenCalledWith("a");
    });

    it("names the dialog after the day", () => {
        const { getByRole } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", meetings: [], tasks: [task("a", "Alpha")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose: vi.fn(),
                onOpenTask: vi.fn()
            }
        });
        const dialog = getByRole("dialog");
        expect(dialog.getAttribute("aria-labelledby")).toBe("timeline-pop-day-date");
        expect(dialog.textContent).toContain("12月7日");
    });

    it("closes from the close button, the backdrop, and Escape", async () => {
        const onClose = vi.fn();
        const { getByRole, getByTestId } = render(TimelineDayPopover, {
            props: {
                group: { date: "2026-12-07", meetings: [], tasks: [task("a", "Alpha")] },
                today: "2026-12-07",
                anchor: { left: 200, top: 100, bottom: 140 },
                onClose,
                onOpenTask: vi.fn()
            }
        });
        await fireEvent.click(getByRole("button", { name: "关闭任务展开层" }));
        expect(onClose).toHaveBeenCalledTimes(1);
        await fireEvent.click(getByTestId("timeline-popover-backdrop"));
        expect(onClose).toHaveBeenCalledTimes(2);
        await fireEvent.keyDown(document, { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(3);
    });
});
