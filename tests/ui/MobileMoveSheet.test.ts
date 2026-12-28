import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { Task } from "@/model/tasks";
import MobileMoveSheet from "@/ui/MobileMoveSheet.svelte";

setMessages(
    {
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        mobileCurrentStatus: "当前",
        mobileEditDates: "编辑日期",
        startDate: "开始日期",
        endDate: "结束日期",
        cancel: "取消",
        save: "保存",
        errorEndBeforeStart: "结束日期不能早于开始日期",
        errorStartRequired: "请选择有效的开始日期"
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

describe("MobileMoveSheet", () => {
    it("lists the four statuses and marks the current one", () => {
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task({ status: "doing" }),
                onSelectStatus: vi.fn(),
                onChangeDates: vi.fn(),
                onCancel: vi.fn()
            }
        });

        for (const status of ["todo", "doing", "done", "cancelled"]) {
            expect(getByTestId(`move-status-${status}`)).not.toBeNull();
        }
        expect(getByTestId("move-status-doing").textContent).toContain("当前");
    });

    it("reports the selected status", async () => {
        const onSelectStatus = vi.fn();
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task(),
                onSelectStatus,
                onChangeDates: vi.fn(),
                onCancel: vi.fn()
            }
        });

        await fireEvent.click(getByTestId("move-status-done"));
        expect(onSelectStatus).toHaveBeenCalledWith("t1", "done");
    });

    it("edits the date range and rejects an end before the start", async () => {
        const onChangeDates = vi.fn();
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task(),
                onSelectStatus: vi.fn(),
                onChangeDates,
                onCancel: vi.fn()
            }
        });

        await fireEvent.click(getByTestId("move-edit-dates"));
        await fireEvent.change(getByTestId("move-start-date"), {
            target: { value: "2026-12-10" }
        });
        await fireEvent.change(getByTestId("move-end-date"), {
            target: { value: "2026-12-08" }
        });
        expect(getByTestId("move-save-dates").hasAttribute("disabled")).toBe(true);
        expect(getByTestId("move-date-error").textContent).toContain(
            "结束日期不能早于开始日期"
        );

        await fireEvent.change(getByTestId("move-end-date"), {
            target: { value: "2026-12-12" }
        });
        expect(getByTestId("move-save-dates").hasAttribute("disabled")).toBe(false);
        await fireEvent.click(getByTestId("move-save-dates"));
        expect(onChangeDates).toHaveBeenCalledWith("t1", "2026-12-10", "2026-12-12");
    });

    it("requires a start date", async () => {
        const onChangeDates = vi.fn();
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task({ start: "" }),
                onSelectStatus: vi.fn(),
                onChangeDates,
                onCancel: vi.fn()
            }
        });

        await fireEvent.click(getByTestId("move-edit-dates"));
        expect((getByTestId("move-start-date") as HTMLInputElement).value).toBe("");
        expect(getByTestId("move-save-dates").hasAttribute("disabled")).toBe(true);
        expect(getByTestId("move-date-error").textContent).toContain(
            "请选择有效的开始日期"
        );
        // A required start date cannot be cleared through the field contract.
        await fireEvent.change(getByTestId("move-start-date"), { target: { value: "" } });
        expect((getByTestId("move-start-date") as HTMLInputElement).value).toBe("");
        expect(onChangeDates).not.toHaveBeenCalled();
    });

    it("uses the calendar popover for the mobile date fields (v1.7.4)", async () => {
        const onChangeDates = vi.fn();
        const { getByTestId, queryByTestId, container } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task(),
                onSelectStatus: vi.fn(),
                onChangeDates,
                onCancel: vi.fn()
            }
        });

        await fireEvent.click(getByTestId("move-edit-dates"));
        expect(container.querySelector('input[type="date"]')).toBeNull();
        await fireEvent.click(getByTestId("move-end-date"));
        expect(getByTestId("cal-popover")).toBeTruthy();
        expect(getByTestId("cal-day-2026-12-12")).toBeTruthy();
        await fireEvent.click(getByTestId("cal-day-2026-12-12"));
        expect(queryByTestId("cal-popover")).toBeNull();
        expect((getByTestId("move-end-date") as HTMLInputElement).value).toBe("2026-12-12");
        await fireEvent.click(getByTestId("move-save-dates"));
        expect(onChangeDates).toHaveBeenCalledWith("t1", "2026-12-07", "2026-12-12");
    });

    it("closes through cancel without changing anything", async () => {
        const onCancel = vi.fn();
        const onChangeDates = vi.fn();
        const onSelectStatus = vi.fn();
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task(),
                onSelectStatus,
                onChangeDates,
                onCancel
            }
        });

        await fireEvent.click(getByTestId("move-cancel"));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onChangeDates).not.toHaveBeenCalled();
        expect(onSelectStatus).not.toHaveBeenCalled();
    });

    it("renders nothing when closed", () => {
        const { queryByTestId } = render(MobileMoveSheet, {
            props: {
                open: false,
                task: task(),
                onSelectStatus: vi.fn(),
                onChangeDates: vi.fn(),
                onCancel: vi.fn()
            }
        });
        expect(queryByTestId("mobile-move-sheet")).toBeNull();
    });
});
