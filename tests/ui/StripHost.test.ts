import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { Task } from "@/model/tasks";
import { taskState } from "@/stores/taskStore";
import StripHost from "@/ui/StripHost.svelte";

setMessages({
    crossDayTasks: "跨日任务",
    priority0: "P0 高",
    priority1: "P1 中",
    priority2: "P2 低",
    logs: "进展",
    openSource: "打开源日记"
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
        docId: "doc-0",
        docDate: "2026-12-05",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

interface HostProps {
    docId: string;
    docDate: string;
    includeDone: boolean;
    collapsed: boolean;
    onToggleCollapse: () => void;
    onToggleDone: (taskId: string, done: boolean) => void;
    onOpenTask: (taskId: string) => void;
}

function baseProps(overrides: Partial<HostProps> = {}): HostProps {
    return {
        docId: "d1",
        docDate: "2026-12-07",
        includeDone: false,
        collapsed: false,
        onToggleCollapse: vi.fn(),
        onToggleDone: vi.fn(),
        onOpenTask: vi.fn(),
        ...overrides
    };
}

function setTasks(tasks: Task[]): void {
    taskState.set({ tasks, loading: false, error: "" });
}

beforeEach(() => setTasks([]));
afterEach(() => setTasks([]));

describe("StripHost", () => {
    it("shows only cross-day tasks for the current document", () => {
        setTasks([
            task("cross", { title: "跨日任务", docId: "doc-0", end: "2026-12-08" }),
            task("same-doc", { title: "本文档任务", docId: "d1", end: "2026-12-08" }),
            task("same-day", { title: "同日任务", docId: "doc-2", start: "2026-12-07" })
        ]);

        const { getByText, queryByText } = render(StripHost, { props: baseProps() });

        expect(getByText("跨日任务")).toBeTruthy();
        expect(queryByText("本文档任务")).toBeNull();
        expect(queryByText("同日任务")).toBeNull();
        expect(getByText("跨日任务").closest('[data-testid="strip"]')?.textContent).toContain(
            "跨日任务 · 1"
        );
    });

    it("updates live when the task store changes", async () => {
        setTasks([task("t1", { title: "第一项" })]);
        const { getByText, queryByText } = render(StripHost, { props: baseProps() });
        expect(getByText("第一项")).toBeTruthy();
        expect(queryByText("第二项")).toBeNull();

        setTasks([task("t1", { title: "第一项" }), task("t2", { title: "第二项" })]);
        await tick();

        expect(getByText("第二项")).toBeTruthy();
        expect(getByText("第二项").closest('[data-testid="strip"]')?.textContent).toContain(
            "跨日任务 · 2"
        );
    });

    it("renders nothing when there are no cross-day tasks", () => {
        setTasks([task("t1", { docId: "d1" })]);
        const { container } = render(StripHost, { props: baseProps() });
        expect(container.textContent?.trim()).toBe("");
    });

    it("hides done tasks unless includeDone is set", () => {
        setTasks([task("t1", { title: "已完成跨日", status: "done", marker: "x" })]);

        const hidden = render(StripHost, { props: baseProps() });
        expect(hidden.queryByText("已完成跨日")).toBeNull();
        hidden.unmount();

        const shown = render(StripHost, { props: baseProps({ includeDone: true }) });
        expect(shown.getByText("已完成跨日")).toBeTruthy();
    });

    it("passes interaction callbacks through to the strip", async () => {
        setTasks([task("t1", { title: "写季度总结", status: "todo" })]);
        const onOpenTask = vi.fn();
        const onToggleDone = vi.fn();
        const { getByText, getByTestId } = render(StripHost, {
            props: baseProps({ onOpenTask, onToggleDone })
        });

        await fireEvent.click(getByText("写季度总结"));
        expect(onOpenTask).toHaveBeenCalledWith("t1");

        await fireEvent.click(getByTestId("strip-checkbox-t1"));
        expect(onToggleDone).toHaveBeenCalledWith("t1", true);
    });
});
