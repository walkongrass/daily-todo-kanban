import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateTaskInput } from "@/model/taskActions";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Priority } from "@/model/tasks";
import CreateTaskDialog from "@/ui/CreateTaskDialog.svelte";

interface DialogProps {
    open: boolean;
    today: string;
    defaultPriority: Priority;
    onSubmit: (input: CreateTaskInput) => void;
    onCancel: () => void;
}

function baseProps(overrides: Partial<DialogProps> = {}): DialogProps {
    return {
        open: true,
        today: "2026-12-07",
        defaultPriority: "2",
        onSubmit: vi.fn(),
        onCancel: vi.fn(),
        ...overrides
    };
}

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

describe("CreateTaskDialog", () => {
    it("renders the form with today's date and the default priority", () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });

        expect(getByTestId("title-input")).toBeTruthy();
        expect(getByTestId("description-input")).toBeTruthy();
        expect((getByTestId("start-input") as HTMLInputElement).value).toBe("2026-12-07");
        expect((getByTestId("end-input") as HTMLInputElement).value).toBe("");
        expect((getByTestId("priority-select") as HTMLSelectElement).value).toBe("2");
        expect(getByTestId("submit-button")).toBeTruthy();
    });

    it("renders custom priority names", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        const select = getByTestId("priority-select") as HTMLSelectElement;

        expect(select.options[0].textContent).toBe("紧急");
        expect(select.options[1].textContent).toBe("高");
        expect(select.options[2].textContent).toBe("普通");
    });

    it("renders nothing while closed", () => {
        const { queryByTestId } = render(CreateTaskDialog, {
            props: baseProps({ open: false })
        });

        expect(queryByTestId("title-input")).toBeNull();
        expect(queryByTestId("submit-button")).toBeNull();
    });

    it("focuses the title input whenever the dialog opens", async () => {
        const { getByTestId, rerender } = render(CreateTaskDialog, {
            props: baseProps({ open: false })
        });

        await rerender({ ...baseProps(), open: true });

        const title = getByTestId("title-input");
        await waitFor(() => expect(document.activeElement).toBe(title));
    });

    it("rejects an empty title without calling onSubmit", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });

        await fireEvent.click(getByTestId("submit-button"));

        expect(getByTestId("form-error")).toBeTruthy();
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("submits the exact input for a valid task", async () => {
        const onSubmit = vi.fn();
        const { getByTestId, queryByTestId } = render(CreateTaskDialog, {
            props: baseProps({ onSubmit })
        });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.change(getByTestId("priority-select"), { target: { value: "1" } });
        await fireEvent.click(getByTestId("submit-button"));

        expect(onSubmit).toHaveBeenCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "",
            priority: "1",
            description: ""
        });
        expect(queryByTestId("form-error")).toBeNull();
    });

    it("submits the description with the create input", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, {
            props: baseProps({ onSubmit })
        });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.input(getByTestId("description-input"), {
            target: { value: "第一行\n第二行" }
        });
        await fireEvent.click(getByTestId("submit-button"));

        expect(onSubmit).toHaveBeenCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "",
            priority: "2",
            description: "第一行\n第二行"
        });
    });

    it("resets the description when the dialog is reopened", async () => {
        const { getByTestId, rerender } = render(CreateTaskDialog, {
            props: baseProps()
        });

        await fireEvent.input(getByTestId("description-input"), {
            target: { value: "草稿" }
        });
        await rerender({ open: false });
        await rerender({ open: true });

        expect((getByTestId("description-input") as HTMLTextAreaElement).value).toBe("");
    });

    it("rejects an end date before the start date", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.input(getByTestId("end-input"), { target: { value: "2026-12-06" } });
        await fireEvent.click(getByTestId("submit-button"));

        expect(getByTestId("form-error")).toBeTruthy();
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("calls onCancel when cancel is clicked", async () => {
        const onCancel = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onCancel }) });

        await fireEvent.click(getByTestId("cancel-button"));

        expect(onCancel).toHaveBeenCalledTimes(1);
    });
});

describe("CreateTaskDialog reminder", () => {
    it("disables the reminder until an end date is set", () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        expect((getByTestId("create-remind") as HTMLSelectElement).disabled).toBe(true);
        expect(getByTestId("create-remind-hint").textContent).toContain(
            "先设置结束日期"
        );
    });

    it("submits the chosen 09:00 reminder with the task", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.input(getByTestId("end-input"), { target: { value: "2026-12-09" } });
        await fireEvent.change(getByTestId("create-remind"), {
            target: { value: "due" }
        });
        await fireEvent.click(getByTestId("submit-button"));

        expect(onSubmit).toHaveBeenCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "2026-12-09",
            priority: "2",
            description: "",
            remind: "2026-12-09 09:00"
        });
    });
});

describe("CreateTaskDialog reminder shortcut", () => {
    it("focuses the end date input from the disabled-reminder shortcut", async () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        // The dialog focuses the title once it opens; wait for that first so
        // the shortcut's focus is not overwritten by it.
        await waitFor(() =>
            expect(document.activeElement).toBe(getByTestId("title-input"))
        );
        await fireEvent.click(getByTestId("create-remind-set-end"));
        expect(document.activeElement).toBe(getByTestId("end-input"));
    });
});
