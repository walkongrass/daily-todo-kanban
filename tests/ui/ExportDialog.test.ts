import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import type { Task } from "@/model/tasks";
import ExportDialog from "@/ui/ExportDialog.svelte";

setMessages(
    {
        exportDialogTitle: "导出日记任务",
        exportDialogSubtitle: "按任务所在日记的日期筛选，导出为单个 Markdown 文件。",
        exportRangeSection: "范围",
        exportRangeAll: "全部任务",
        exportRangeCustom: "指定范围",
        exportRangeFrom: "从",
        exportRangeTo: "至",
        exportStartYear: "开始年份",
        exportStartMonth: "开始月份",
        exportEndYear: "结束年份",
        exportEndMonth: "结束月份",
        exportWholeYear: "全年",
        exportYearOption: "{year} 年",
        exportRangeInvalid: "开始年月不能晚于结束年月",
        exportRangeEmpty: "该范围内没有任务",
        exportCount: "将导出 {tasks} 个任务，来自 {notes} 篇日记",
        exportConfirm: "导出 {count} 个任务",
        exportInvalidButton: "范围无效",
        exportEmptyButton: "范围为空",
        exportLogSection: "任务进展记录",
        exportLogOrder: "排序",
        orderNewest: "最新在前",
        orderOldest: "最早在前",
        exportLogOrderLabel: "导出进展排序",
        exportIncludeAuto: "包含自动记录",
        exportIncludeAutoHint: "状态变化、进度调整时自动生成的进展",
        exportSaveSection: "保存",
        exportSaveHint: "点击导出后会弹出系统保存对话框，可选择保存位置和文件名。",
        exportFileNameLabel: "文件名",
        exportFileBase: "日记任务导出",
        exporting: "正在导出…",
        cancel: "取消",
        exportPackSection: "内容打包",
        exportPackSummary: "{files} 个文件 · 约 {size}",
        exportPackSummaryPartial: "{files} 个文件 · 大小计算中",
        exportPackPlanFailed: "统计文件失败。可重试，或直接导出为 Markdown。",
        exportPackRetry: "重试",
        exportPackMissing: "{missing} 个缺失",
        exportPackHint: "缺失不中断导出，完成后在包内「缺失文件.txt」中列出；同一文件只打包一次。",
        exportPackHtmlNote: "包内另含可直接双击打开的 HTML 分享页（无需 Markdown 软件）；Markdown 保留可再编辑。",
        exportPackCalculating: "正在统计文件…",
        exportConfirmFiles: "导出 {count} 个任务（含文件）",
        exportProgressReading: "正在读取文件 {done}/{total}…",
        exportProgressZipping: "正在生成 zip…"
    },
    "zh-CN"
);

const TODAY = "2026-12-10";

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

const TASKS = [
    task({ id: "a", start: "2025-11-18" }),
    task({ id: "b", start: "2026-12-08" }),
    task({ id: "c", start: "2026-12-09" })
];

interface DialogProps {
    open: boolean;
    tasks: Task[];
    today: string;
    onSubmit: (options: {
        range: {
            mode: "all" | "range";
            startYear: string;
            startMonth: string;
            endYear: string;
            endMonth: string;
        };
        logOrder: "desc" | "asc";
        includeAuto: boolean;
    }) => Promise<boolean>;
    onCancel: () => void;
    mobile?: boolean;
}

function baseProps(overrides: Partial<DialogProps> = {}): DialogProps {
    return {
        open: true,
        tasks: TASKS,
        today: TODAY,
        onSubmit: vi.fn().mockResolvedValue(true),
        onCancel: vi.fn(),
        ...overrides
    };
}

describe("ExportDialog", () => {
    it("defaults to all tasks and shows live counts and file name", () => {
        const { getByTestId, getByText } = render(ExportDialog, {
            props: baseProps()
        });

        expect(
            (getByTestId("export-range-all") as HTMLInputElement).checked
        ).toBe(true);
        expect(getByText("将导出 3 个任务，来自 3 篇日记")).toBeTruthy();
        expect(getByTestId("export-filename").textContent).toBe(
            "日记任务导出-2026-12-10.md"
        );
        expect(getByTestId("export-confirm-button").textContent).toContain(
            "导出 3 个任务"
        );
    });

    it("filters by the selected month pair", async () => {
        const { getByTestId, getByText } = render(ExportDialog, {
            props: baseProps()
        });

        await fireEvent.click(getByTestId("export-range-custom"));
        expect(getByTestId("export-range-details")).toBeTruthy();
        await fireEvent.change(getByTestId("export-start-year"), {
            target: { value: "2025" }
        });
        await fireEvent.change(getByTestId("export-start-month"), {
            target: { value: "11" }
        });
        await fireEvent.change(getByTestId("export-end-year"), {
            target: { value: "2025" }
        });
        await fireEvent.change(getByTestId("export-end-month"), {
            target: { value: "12" }
        });

        expect(getByText("将导出 1 个任务，来自 1 篇日记")).toBeTruthy();
        expect(getByTestId("export-filename").textContent).toBe(
            "日记任务导出-2025-11_2025-12.md"
        );
        expect(getByTestId("export-confirm-button").textContent).toContain(
            "导出 1 个任务"
        );
    });

    it("disables export for an invalid range", async () => {
        const { getByTestId, getByText } = render(ExportDialog, {
            props: baseProps()
        });

        await fireEvent.click(getByTestId("export-range-custom"));
        await fireEvent.change(getByTestId("export-start-year"), {
            target: { value: "2026" }
        });
        await fireEvent.change(getByTestId("export-start-month"), {
            target: { value: "06" }
        });
        await fireEvent.change(getByTestId("export-end-year"), {
            target: { value: "2025" }
        });
        await fireEvent.change(getByTestId("export-end-month"), {
            target: { value: "01" }
        });

        expect(getByText("开始年月不能晚于结束年月")).toBeTruthy();
        expect(
            (getByTestId("export-confirm-button") as HTMLButtonElement).disabled
        ).toBe(true);
        expect(getByTestId("export-confirm-button").textContent).toContain(
            "范围无效"
        );
    });

    it("disables export for an empty range", async () => {
        const { getByTestId, getByText } = render(ExportDialog, {
            props: baseProps()
        });

        await fireEvent.click(getByTestId("export-range-custom"));
        await fireEvent.change(getByTestId("export-start-month"), {
            target: { value: "01" }
        });
        await fireEvent.change(getByTestId("export-end-month"), {
            target: { value: "01" }
        });

        expect(getByText("该范围内没有任务")).toBeTruthy();
        expect(
            (getByTestId("export-confirm-button") as HTMLButtonElement).disabled
        ).toBe(true);
        expect(getByTestId("export-confirm-button").textContent).toContain(
            "范围为空"
        );
    });

    it("submits the selected options", async () => {
        const onSubmit = vi.fn().mockResolvedValue(true);
        const { getByTestId } = render(ExportDialog, {
            props: baseProps({ onSubmit })
        });

        await fireEvent.click(getByTestId("export-order-asc"));
        await fireEvent.click(getByTestId("export-include-auto"));
        await fireEvent.click(getByTestId("export-confirm-button"));

        expect(onSubmit).toHaveBeenCalledWith(
            {
                range: {
                    mode: "all",
                    startYear: "2026",
                    startMonth: "01",
                    endYear: "2026",
                    endMonth: "12"
                },
                logOrder: "asc",
                includeAuto: true
            },
            expect.objectContaining({
                signal: expect.anything(),
                onProgress: expect.any(Function)
            })
        );
    });

    it("offers the task years plus the current year, newest first", async () => {
        const { getByTestId } = render(ExportDialog, {
            props: baseProps()
        });
        await fireEvent.click(getByTestId("export-range-custom"));
        const select = getByTestId("export-start-year") as HTMLSelectElement;
        expect([...select.options].map((option) => option.textContent)).toEqual([
            "2026 年",
            "2025 年"
        ]);
    });

    it("cancels on the cancel button and renders nothing when closed", async () => {
        const onCancel = vi.fn();
        const { getByTestId, unmount } = render(ExportDialog, {
            props: baseProps({ onCancel })
        });
        await fireEvent.click(getByTestId("export-cancel-button"));
        expect(onCancel).toHaveBeenCalledTimes(1);
        unmount();

        const closed = render(ExportDialog, {
            props: baseProps({ open: false })
        });
        expect(closed.queryByTestId("export-dialog")).toBeNull();
    });
});

const PLAN = { refCount: 2, fileCount: 1, missingCount: 1, bytes: 12345, sizeKnown: true };

it("shows package stats, zip name and the files button", async () => {
    const onPlan = vi.fn().mockResolvedValue(PLAN);
    const { getByTestId, getByText } = render(ExportDialog, {
        props: baseProps({ onPlan, onSubmit: vi.fn().mockResolvedValue(true) } as any)
    });
    await waitFor(() => expect(getByText("1 个文件 · 约 12.1 KB")).toBeTruthy());
    expect(getByText("1 个缺失")).toBeTruthy();
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.zip");
    expect(getByTestId("export-confirm-button").textContent).toContain("含文件");
});

it("shows a calculating size instead of a full number when sizes are unknown", async () => {
    const onPlan = vi.fn().mockResolvedValue({ ...PLAN, sizeKnown: false });
    const { getByText, queryByText } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    await waitFor(() => expect(getByText("1 个文件 · 大小计算中")).toBeTruthy());
    expect(queryByText(/约 /)).toBeNull();
});

it("counts unknown-size files as existing in the partial summary", async () => {
    const onPlan = vi.fn().mockResolvedValue({
        refCount: 3, fileCount: 1, missingCount: 1, bytes: 1234, sizeKnown: false
    });
    const { getByText } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    await waitFor(() => expect(getByText("2 个文件 · 大小计算中")).toBeTruthy());
});

it("keeps the old md behavior without onPlan", () => {
    const { getByTestId } = render(ExportDialog, { props: baseProps() });
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.md");
});

it("disables export while the plan is loading", async () => {
    let resolvePlan!: (value: typeof PLAN) => void;
    const onPlan = vi.fn().mockReturnValue(new Promise((resolve) => { resolvePlan = resolve; }));
    const { getByTestId } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(onPlan).toHaveBeenCalled());
    resolvePlan(PLAN);
    await waitFor(() => expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false));
});

it("shows a plan error with retry and falls back to the md name", async () => {
    const onPlan = vi.fn().mockRejectedValueOnce(new Error("logs unavailable")).mockResolvedValueOnce(PLAN);
    const { getByTestId, getByText } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    await waitFor(() => expect(getByText(/统计文件失败/)).toBeTruthy());
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.md");
    expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false);
    await fireEvent.click(getByText("重试"));
    await waitFor(() => expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.zip"));
    expect(onPlan).toHaveBeenCalledTimes(2);
});

it("passes an abort signal and shows reading/zipping progress", async () => {
    let hooks: any;
    const onSubmit = vi.fn(async (_o: any, h: any) => { hooks = h; h.onProgress({ stage: "reading", done: 1, total: 2 }); return new Promise(() => {}); });
    const { getByTestId, getByText } = render(ExportDialog, { props: baseProps({ onPlan: vi.fn().mockResolvedValue(PLAN), onSubmit } as any) });
    await waitFor(() => expect(getByText(/个文件/)).toBeTruthy());
    await fireEvent.click(getByTestId("export-confirm-button"));
    await waitFor(() => expect(getByText("正在读取文件 1/2…")).toBeTruthy());
    hooks.onProgress({ stage: "zipping" });
    await waitFor(() => expect(getByText("正在生成 zip…")).toBeTruthy());
    expect(hooks.signal).toBeInstanceOf(AbortSignal);
});

it("aborts the running export from the cancel button", async () => {
    let hooks: any;
    const onSubmit = vi.fn(async (_o: any, h: any) => { hooks = h; return new Promise(() => {}); });
    const onCancel = vi.fn();
    const { getByTestId } = render(ExportDialog, { props: baseProps({ onPlan: vi.fn().mockResolvedValue(PLAN), onSubmit, onCancel } as any) });
    await waitFor(() => expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.zip"));
    await fireEvent.click(getByTestId("export-confirm-button"));
    await fireEvent.click(getByTestId("export-cancel-button"));
    expect(hooks.signal.aborted).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
});

describe("ExportDialog mobile layout", () => {
    it("uses a full-screen backdrop on mobile only", () => {
        const desktop = render(ExportDialog, { props: baseProps() });
        expect(
            desktop.container
                .querySelector(".export-dialog-backdrop")
                ?.classList.contains("is-mobile")
        ).toBe(false);
        desktop.unmount();

        const mobile = render(ExportDialog, { props: baseProps({ mobile: true }) });
        expect(
            mobile.container
                .querySelector(".export-dialog-backdrop")
                ?.classList.contains("is-mobile")
        ).toBe(true);
    });
});
