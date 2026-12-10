import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { buildExportPackPlan, formatBytes, probeExportAssets } from "@/model/exportPlan";

setMessages(
    {
        exportFileBase: "日记任务导出",
        exportRangeAll: "全部任务",
        exportDocTitle: "日记任务导出",
        exportedAt: "导出时间：{time}",
        exportRangeLine: "范围：{range}",
        exportSummary: "共 {count} 个任务：{breakdown}",
        exportMetaStatus: "状态：{status}",
        exportMetaPriority: "优先级：{priority}",
        exportMetaDate: "日期：{date}",
        exportMetaSpan: "起止：{start} → {end}",
        exportMetaProgress: "进度：{progress}%",
        exportDescription: "描述：{text}",
        exportLogsHeading: "进展：",
        columnTodo: "未开始",
        columnDoing: "进行中",
        columnDone: "已完成",
        columnCancelled: "已取消",
        priority0: "P0 高",
        priority1: "P1 中",
        priority2: "P2 低",
        noTasks: "暂无任务"
    },
    "zh-CN"
);

const PLAN_INPUT = { tasks: [], logsByTask: new Map(), range: { mode: "all" as const, startYear: "2026", startMonth: "", endYear: "2026", endMonth: "" }, logOrder: "desc" as const, includeAuto: false, priorityLabels: { "0": "", "1": "", "2": "" } as any };

it("formats byte sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
});

it("builds refs, hits and unmatched from the doc", () => {
    const plan = buildExportPackPlan({
        ...PLAN_INPUT,
        tasks: [{ id: "t1", title: "写周报", start: "2026-12-07", end: "", status: "todo", priority: "2", created: "", docId: "d", docDate: "2026-12-07", logCount: 0, marker: " ", progress: 0, description: "![](assets/a.png)" } as any],
        logsByTask: new Map([["t1", [{ id: "l", content: "见 [报表](assets/b.pdf)", created: "1" }]]]),
        now: new Date(2026, 11, 10, 21, 30)
    });
    expect(plan.refs).toEqual(["assets/a.png", "assets/b.pdf"]);
    expect(plan.hits.map((h) => h.path)).toEqual(["assets/a.png", "assets/b.pdf"]);
    expect(plan.unmatched).toEqual([]);
});

it("aggregates probes and marks unknown sizes", async () => {
    const probe = vi.fn(async (path: string) =>
        path === "assets/big.png" ? { status: "ok" as const, size: 2048 } :
        path === "assets/gone.png" ? { status: "missing" as const } : { status: "unknown" as const });
    const summary = await probeExportAssets(["assets/big.png", "assets/gone.png", "assets/odd.png"], probe);
    expect(summary).toEqual({ refCount: 3, fileCount: 1, missingCount: 1, bytes: 2048, sizeKnown: false });
});

it("propagates abort", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeExportAssets(["assets/a.png"], async () => ({ status: "ok", size: 1 }), { signal: controller.signal }))
        .rejects.toMatchObject({ name: "AbortError" });
});
