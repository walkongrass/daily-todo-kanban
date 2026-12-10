import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { setMessages } from "@/i18n";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import Strip from "@/ui/Strip.svelte";

vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 9, 9, 0, 0))
}));

setMessages({
    crossDayTasks: "跨日任务",
    priority0: "P0 高",
    priority1: "P1 中",
    priority2: "P2 低",
    logs: "进展",
    openSource: "打开源日记",
    reminderDueIcon: "提醒时间到了"
});

function task(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        title: `task-${id}`,
        start: "2026-12-05",
        end: "2026-12-08",
        status: "doing",
        priority: "2",
        created: "2026-12-05 10:00",
        docId: `doc-${id}`,
        docDate: "2026-12-05",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

interface StripProps {
    tasks: Task[];
    collapsed: boolean;
    date: string;
    onToggleCollapse: () => void;
    onToggleDone: (taskId: string, done: boolean) => void;
    onOpenTask: (taskId: string) => void;
}

function baseProps(overrides: Partial<StripProps> = {}): StripProps {
    return {
        tasks: [
            task("t1", {
                title: "写季度总结",
                start: "2026-12-05",
                end: "2026-12-08",
                priority: "1",
                logCount: 3
            }),
            task("t2", {
                title: "准备评审",
                start: "2026-12-06",
                end: "2026-12-07",
                priority: "0",
                logCount: 1
            })
        ],
        collapsed: false,
        date: "2026-12-07",
        onToggleCollapse: vi.fn(),
        onToggleDone: vi.fn(),
        onOpenTask: vi.fn(),
        ...overrides
    };
}

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

describe("Strip", () => {
    it("renders the cross-day header with a count", () => {
        const { getByTestId } = render(Strip, { props: baseProps() });
        expect(getByTestId("strip").textContent).toContain("跨日任务 · 2");
    });

    it("renders each task's title, date range, priority and log count", () => {
        const { getByTestId, getByText } = render(Strip, { props: baseProps() });

        expect(getByText("写季度总结")).toBeTruthy();
        expect(getByTestId("strip-task-t1").textContent).toContain("12-05 → 12-08");
        expect(getByTestId("strip-task-t1").textContent).toContain("P1 中");
        expect(getByTestId("strip-task-t1").textContent).toContain("3");
        expect(getByTestId("strip-task-t1").textContent).toContain("进展");

        expect(getByTestId("strip-task-t2").textContent).toContain("准备评审");
        expect(getByTestId("strip-task-t2").textContent).toContain("12-06 → 12-07");
        expect(getByTestId("strip-task-t2").textContent).toContain("P0 高");
    });

    it("renders custom priority names", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByTestId } = render(Strip, { props: baseProps() });

        expect(getByTestId("strip-task-t1").textContent).toContain("高");
        expect(getByTestId("strip-task-t2").textContent).toContain("紧急");
    });

    it("renders each task's progress percentage", () => {
        const { getByTestId } = render(Strip, {
            props: baseProps({
                tasks: [
                    task("t1", { title: "写季度总结", progress: 45 }),
                    task("t2", { title: "准备评审", progress: 0 })
                ]
            })
        });

        expect(getByTestId("strip-progress-t1").textContent).toBe("45%");
        expect(getByTestId("strip-progress-t2").textContent).toBe("0%");
    });

    it("calls onOpenTask when a task title is clicked", async () => {
        const onOpenTask = vi.fn();
        const { getByText } = render(Strip, { props: baseProps({ onOpenTask }) });

        await fireEvent.click(getByText("写季度总结"));
        expect(onOpenTask).toHaveBeenCalledWith("t1");
    });

    it("calls onOpenTask from the open button", async () => {
        const onOpenTask = vi.fn();
        const { getByTestId } = render(Strip, { props: baseProps({ onOpenTask }) });

        await fireEvent.click(getByTestId("strip-open-t2"));
        expect(onOpenTask).toHaveBeenCalledWith("t2");
    });

    it("reports the new checked state when a checkbox is toggled", async () => {
        const onToggleDone = vi.fn();
        const { getByTestId } = render(Strip, {
            props: baseProps({
                tasks: [
                    task("t1", { title: "未完成", status: "todo" }),
                    task("t2", { title: "已完成", status: "done", marker: "x" })
                ],
                onToggleDone
            })
        });

        const unchecked = getByTestId("strip-checkbox-t1") as HTMLInputElement;
        expect(unchecked.checked).toBe(false);
        await fireEvent.click(unchecked);
        expect(onToggleDone).toHaveBeenCalledWith("t1", true);

        const checked = getByTestId("strip-checkbox-t2") as HTMLInputElement;
        expect(checked.checked).toBe(true);
        await fireEvent.click(checked);
        expect(onToggleDone).toHaveBeenCalledWith("t2", false);
    });

    it("calls onToggleCollapse and hides the rows locally", async () => {
        const onToggleCollapse = vi.fn();
        const { getByTestId, queryByText } = render(Strip, {
            props: baseProps({ onToggleCollapse })
        });

        await fireEvent.click(getByTestId("strip-toggle"));
        expect(onToggleCollapse).toHaveBeenCalledTimes(1);
        expect(queryByText("写季度总结")).toBeNull();
        expect(getByTestId("strip").textContent).toContain("跨日任务 · 2");

        await fireEvent.click(getByTestId("strip-toggle"));
        expect(onToggleCollapse).toHaveBeenCalledTimes(2);
        expect(queryByText("写季度总结")).toBeTruthy();
    });

    it("starts collapsed when the collapsed prop is true", () => {
        const { getByTestId, queryByTestId } = render(Strip, {
            props: baseProps({ collapsed: true })
        });

        expect(getByTestId("strip").textContent).toContain("跨日任务 · 2");
        expect(queryByTestId("strip-task-t1")).toBeNull();
    });

    it("renders titles as text, never as HTML", () => {
        const { getByTestId } = render(Strip, {
            props: baseProps({
                tasks: [task("t1", { title: "<b>粗体</b>" })]
            })
        });

        const row = getByTestId("strip-task-t1");
        expect(row.textContent).toContain("<b>粗体</b>");
        expect(row.querySelector("b")).toBeNull();
    });
});

describe("Strip reminder bell", () => {
    it("shows the bell for a due reminder that was not acknowledged", () => {
        const { getByTestId } = render(Strip, {
            props: baseProps({
                tasks: [task("t1", { remind: "2026-12-08 18:00" })]
            })
        });

        const bell = getByTestId("strip-reminder-t1");
        expect(bell.getAttribute("aria-label")).toBe("提醒时间到了");
        expect(bell.getAttribute("title")).toBe("提醒时间到了");
    });

    it("hides the bell for future and acknowledged reminders", () => {
        const { queryByTestId } = render(Strip, {
            props: baseProps({
                tasks: [
                    task("t1", { remind: "2026-12-09 10:00" }),
                    task("t2", { remind: "2026-12-08 18:00", remindAck: "2026-12-08 18:00" })
                ]
            })
        });

        expect(queryByTestId("strip-reminder-t1")).toBeNull();
        expect(queryByTestId("strip-reminder-t2")).toBeNull();
    });
});
