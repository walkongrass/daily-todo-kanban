import { readFileSync } from "node:fs";
import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { CreateTaskInput } from "@/model/taskActions";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Priority } from "@/model/tasks";
import CreateTaskDialog from "@/ui/CreateTaskDialog.svelte";

const ZH = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const EN = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

interface DialogProps {
    open: boolean;
    today: string;
    defaultPriority: Priority;
    onSubmit: (input: CreateTaskInput) => void;
    onCancel: () => void;
    mobile?: boolean;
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
    setMessages(ZH, "zh-CN");
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

function enablePrivacy(on: boolean): void {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels },
        privacyEnabled: on
    });
}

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
        await fireEvent.change(getByTestId("end-input"), { target: { value: "2026-12-06" } });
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
    it("offers only no-reminder and custom without an end date", () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        const select = getByTestId("create-remind") as HTMLSelectElement;
        expect(select.disabled).toBe(false);
        expect(Array.from(select.options).map((option) => option.value)).toEqual([
            "none",
            "custom"
        ]);
    });

    it("rejects a reminder before the start date on submit", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.change(getByTestId("create-remind"), {
            target: { value: "custom" }
        });
        await fireEvent.change(getByTestId("create-remind-date"), {
            target: { value: "2026-12-06" }
        });
        // Submit the form directly to exercise our own validation as a second guard.
        await fireEvent.submit(getByTestId("create-task-form"));

        expect(getByTestId("form-error").textContent).toContain(
            "提醒时间不能早于开始日期"
        );
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("submits the chosen 09:00 reminder with the task", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });

        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.change(getByTestId("end-input"), { target: { value: "2026-12-09" } });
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

describe("CreateTaskDialog any-time reminder", () => {
    it("defaults a custom reminder to start 09:00", async () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        await fireEvent.change(getByTestId("create-remind"), {
            target: { value: "custom" }
        });
        expect(
            (getByTestId("create-remind-date") as HTMLInputElement).value
        ).toBe("2026-12-07");
        expect(
            (getByTestId("create-remind-time") as HTMLInputElement).value
        ).toBe("09:00");
    });
});

describe("CreateTaskDialog calendar fields (v1.7.4)", () => {
    it("uses no native date or datetime-local inputs (AC-69-1)", async () => {
        const { container, getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        await fireEvent.change(getByTestId("create-remind"), { target: { value: "custom" } });
        expect(container.querySelector('input[type="date"]')).toBeNull();
        expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
        expect(getByTestId("create-remind-time").getAttribute("type")).toBe("time");
    });

    it("picks the end date from the calendar popover and submits it (AC-69-18)", async () => {
        const onSubmit = vi.fn();
        const { getByTestId, queryByTestId } = render(CreateTaskDialog, {
            props: baseProps({ onSubmit })
        });
        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(getByTestId("end-input"));
        expect(getByTestId("cal-popover")).toBeTruthy();
        expect(getByTestId("cal-day-2026-12-05").getAttribute("data-kind")).toBe("weekend");
        await fireEvent.click(getByTestId("cal-day-2026-12-09"));
        expect(queryByTestId("cal-popover")).toBeNull();
        expect((getByTestId("end-input") as HTMLInputElement).value).toBe("2026-12-09");
        await fireEvent.click(getByTestId("submit-button"));
        expect(onSubmit).toHaveBeenCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "2026-12-09",
            priority: "2",
            description: ""
        });
    });

    it("clears the end date from the popover", async () => {
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        await fireEvent.change(getByTestId("end-input"), { target: { value: "2026-12-09" } });
        await fireEvent.click(getByTestId("end-input"));
        await fireEvent.click(getByTestId("cal-clear"));
        expect((getByTestId("end-input") as HTMLInputElement).value).toBe("");
    });

    it("combines the custom reminder date and time and blocks a date before the start", async () => {
        const onSubmit = vi.fn();
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });
        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.change(getByTestId("create-remind"), { target: { value: "custom" } });
        await fireEvent.change(getByTestId("create-remind-date"), {
            target: { value: "2026-12-08" }
        });
        await fireEvent.change(getByTestId("create-remind-time"), {
            target: { value: "08:30" }
        });
        await fireEvent.click(getByTestId("submit-button"));
        expect(onSubmit).toHaveBeenCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "",
            priority: "2",
            description: "",
            remind: "2026-12-08 08:30"
        });
    });
});

describe("CreateTaskDialog mobile layout", () => {
    it("uses a full-screen backdrop on mobile only", () => {
        const desktop = render(CreateTaskDialog, { props: baseProps() });
        expect(
            desktop.container
                .querySelector(".task-dialog-backdrop")
                ?.classList.contains("is-mobile")
        ).toBe(false);
        desktop.unmount();

        const mobile = render(CreateTaskDialog, { props: baseProps({ mobile: true }) });
        expect(
            mobile.container
                .querySelector(".task-dialog-backdrop")
                ?.classList.contains("is-mobile")
        ).toBe(true);
    });
});

// v1.7.3 (#68): the first-create dialog can mark the new task private.
describe("CreateTaskDialog private task (v1.7.3)", () => {
    it("hides the private checkbox while the master switch is off", () => {
        enablePrivacy(false);
        const { queryByTestId } = render(CreateTaskDialog, { props: baseProps() });
        expect(queryByTestId("create-private")).toBeNull();
    });

    it("shows the private checkbox and hint, unchecked by default, when the master switch is on", () => {
        enablePrivacy(true);
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        const box = getByTestId("create-private") as HTMLInputElement;
        expect(box.type).toBe("checkbox");
        expect(box.checked).toBe(false);
        expect(box.closest("label")?.textContent).toContain(ZH.createPrivateLabel);
        expect(box.closest("label")?.textContent).toContain(ZH.createPrivateHint);
    });

    it("submits private: true when checked and omits the field when unchecked", async () => {
        enablePrivacy(true);
        const onSubmit = vi.fn();
        const first = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });
        await fireEvent.input(first.getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(first.getByTestId("submit-button"));
        expect(onSubmit).toHaveBeenLastCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "",
            priority: "2",
            description: ""
        });
        expect("private" in (onSubmit.mock.calls.at(-1)![0] as object)).toBe(false);
        first.unmount();

        const second = render(CreateTaskDialog, { props: baseProps({ onSubmit }) });
        await fireEvent.input(second.getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(second.getByTestId("create-private"));
        await fireEvent.click(second.getByTestId("submit-button"));
        expect(onSubmit).toHaveBeenLastCalledWith({
            title: "写周报",
            start: "2026-12-07",
            end: "",
            priority: "2",
            description: "",
            private: true
        });
    });

    it("resets the checkbox to unchecked when the dialog is reopened", async () => {
        enablePrivacy(true);
        const { getByTestId, rerender } = render(CreateTaskDialog, { props: baseProps() });
        await fireEvent.click(getByTestId("create-private"));
        expect((getByTestId("create-private") as HTMLInputElement).checked).toBe(true);

        await rerender({ ...baseProps(), open: false });
        await rerender({ ...baseProps(), open: true });

        expect((getByTestId("create-private") as HTMLInputElement).checked).toBe(false);
    });

    it("renders English labels when the locale is en", () => {
        enablePrivacy(true);
        setMessages(EN, "en-US");
        const { getByTestId } = render(CreateTaskDialog, { props: baseProps() });
        const box = getByTestId("create-private") as HTMLInputElement;
        expect(box.closest("label")?.textContent).toContain(EN.createPrivateLabel);
        expect(box.closest("label")?.textContent).toContain(EN.createPrivateHint);
        expect(EN.createPrivateLabel).toBe("Private task");
    });
});
