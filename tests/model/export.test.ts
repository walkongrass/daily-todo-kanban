import { describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { setMessages } from "@/i18n";
import {
    buildExportDoc,
    buildExportMarkdown,
    countExportNotes,
    exportBaseName,
    exportFileName,
    exportRangeLabel,
    exportYearOptions,
    filterTasksByRange,
    groupTasksByStartDate,
    isExportRangeInvalid,
    rangeMonthBounds,
    renderExportMarkdown
} from "@/model/export";
import type { ExportRange } from "@/model/export";
import { collectDocAssetHits } from "@/model/exportAssets";
import { buildExportHtml } from "@/model/exportHtml";
import { loadLogsForTasks, type LogEntry } from "@/model/logs";
import { loadTasks, type Task } from "@/model/tasks";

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

const RANGE_ALL: ExportRange = {
    mode: "all",
    startYear: "2026",
    startMonth: "",
    endYear: "2026",
    endMonth: ""
};

describe("export range helpers", () => {
    it("returns null bounds for all tasks and normalizes empty months", () => {
        expect(rangeMonthBounds(RANGE_ALL)).toBeNull();
        expect(
            rangeMonthBounds({
                mode: "range",
                startYear: "2025",
                startMonth: "",
                endYear: "2026",
                endMonth: ""
            })
        ).toEqual({ start: "2025-01", end: "2026-12" });
        expect(
            rangeMonthBounds({
                mode: "range",
                startYear: "2025",
                startMonth: "11",
                endYear: "2025",
                endMonth: "12"
            })
        ).toEqual({ start: "2025-11", end: "2025-12" });
    });

    it("detects a start month later than the end month", () => {
        expect(
            isExportRangeInvalid({
                mode: "range",
                startYear: "2026",
                startMonth: "06",
                endYear: "2025",
                endMonth: "01"
            })
        ).toBe(true);
        expect(
            isExportRangeInvalid({
                mode: "range",
                startYear: "2025",
                startMonth: "11",
                endYear: "2025",
                endMonth: "12"
            })
        ).toBe(false);
        expect(isExportRangeInvalid(RANGE_ALL)).toBe(false);
    });

    it("filters tasks by inclusive start-month range", () => {
        const tasks = [
            task({ id: "a", start: "2025-10-31" }),
            task({ id: "b", start: "2025-11-01" }),
            task({ id: "c", start: "2025-12-31" }),
            task({ id: "d", start: "2026-01-01" })
        ];
        expect(filterTasksByRange(tasks, RANGE_ALL)).toHaveLength(4);
        expect(
            filterTasksByRange(tasks, {
                mode: "range",
                startYear: "2025",
                startMonth: "11",
                endYear: "2025",
                endMonth: "12"
            }).map((t) => t.id)
        ).toEqual(["b", "c"]);
        expect(
            filterTasksByRange(tasks, {
                mode: "range",
                startYear: "2025",
                startMonth: "",
                endYear: "2025",
                endMonth: ""
            }).map((t) => t.id)
        ).toEqual(["a", "b", "c"]);
        expect(
            filterTasksByRange(tasks, {
                mode: "range",
                startYear: "2026",
                startMonth: "06",
                endYear: "2025",
                endMonth: "01"
            })
        ).toEqual([]);
    });

    it("counts distinct daily-note dates and lists task years descending", () => {
        const tasks = [
            task({ start: "2025-11-18" }),
            task({ start: "2026-12-08" }),
            task({ start: "2026-12-08" })
        ];
        expect(countExportNotes(tasks)).toBe(2);
        expect(exportYearOptions(tasks, "2026-12-10")).toEqual(["2026", "2025"]);
    });

    it("builds the file name from the range", () => {
        expect(exportFileName(RANGE_ALL, "2026-12-10")).toBe(
            "日记任务导出-2026-12-10.md"
        );
        expect(
            exportFileName(
                {
                    mode: "range",
                    startYear: "2025",
                    startMonth: "11",
                    endYear: "2025",
                    endMonth: ""
                },
                "2026-12-10"
            )
        ).toBe("日记任务导出-2025-11_2025-12.md");
    });

    it("labels the range for the document header", () => {
        expect(exportRangeLabel(RANGE_ALL)).toBe("全部任务");
        expect(
            exportRangeLabel({
                mode: "range",
                startYear: "2025",
                startMonth: "11",
                endYear: "2025",
                endMonth: "12"
            })
        ).toBe("2025-11 → 2025-12");
    });
});

describe("groupTasksByStartDate", () => {
    it("groups by start date ascending and sorts inside each group", () => {
        const groups = groupTasksByStartDate([
            task({ id: "late", start: "2026-12-10", priority: "2" }),
            task({ id: "p0", start: "2026-12-08", priority: "0" }),
            task({ id: "p1", start: "2026-12-08", priority: "1" })
        ]);
        expect(groups.map((group) => group.date)).toEqual([
            "2026-12-08",
            "2026-12-10"
        ]);
        expect(groups[0].tasks.map((t) => t.id)).toEqual(["p0", "p1"]);
    });
});

describe("buildExportMarkdown", () => {
    const NOW = new Date(2026, 11, 10, 21, 30);

    it("renders the header, ascending day groups, metadata and logs", () => {
        const tasks = [
            task({
                id: "done",
                title: "清理旧版导出格式",
                start: "2025-11-18",
                end: "2025-11-19",
                status: "done",
                priority: "1",
                progress: 100
            }),
            task({
                id: "doing",
                title: "完善任务导出功能",
                start: "2026-12-09",
                end: "2026-12-12",
                status: "doing",
                priority: "0",
                progress: 60,
                description: "第一行\n第二行"
            })
        ];
        const logs = new Map<string, LogEntry[]>([
            [
                "done",
                [
                    {
                        id: "l1",
                        content: "2025-11-18 11:30 · 完成旧结构清理",
                        created: "20251118113000-a"
                    }
                ]
            ],
            [
                "doing",
                [
                    {
                        id: "l2",
                        content: "2026-12-09 09:20 · 梳理导出文档结构",
                        created: "20261209092000-b"
                    },
                    {
                        id: "l3",
                        content: "2026-12-09 08:30 · 状态：未开始 → 进行中",
                        created: "20261209083000-c",
                        auto: true
                    }
                ]
            ]
        ]);
        const markdown = buildExportMarkdown({
            tasks,
            logsByTask: logs,
            range: RANGE_ALL,
            logOrder: "desc",
            includeAuto: false,
            priorityLabels: { "0": "", "1": "", "2": "" },
            now: NOW
        });

        expect(markdown).toBe(
            "# 日记任务导出\n\n" +
                "导出时间：2026-12-10 21:30\n" +
                "范围：全部任务\n" +
                "共 2 个任务：进行中 1 · 已完成 1\n\n" +
                "## 2025-11-18\n\n" +
                "- [x] 清理旧版导出格式\n" +
                "    - 状态：已完成 · 优先级：P1 中 · 起止：2025-11-18 → 2025-11-19\n" +
                "    - 进展：\n" +
                "        - 2025-11-18 11:30 · 完成旧结构清理\n\n" +
                "## 2026-12-09\n\n" +
                "- [ ] 完善任务导出功能\n" +
                "    - 状态：进行中 · 优先级：P0 高 · 起止：2026-12-09 → 2026-12-12 · 进度：60%\n" +
                "    - 描述：第一行\n      第二行\n" +
                "    - 进展：\n" +
                "        - 2026-12-09 09:20 · 梳理导出文档结构\n"
        );
    });

    it("exports log images as nested items after their log line", () => {
        const markdown = buildExportMarkdown({
            tasks: [task({ id: "t1", start: "2026-12-08" })],
            logsByTask: new Map([
                [
                    "t1",
                    [
                        {
                            id: "m",
                            content: "2026-12-08 10:00 · 手动",
                            created: "1",
                            images: [
                                { id: "img1", asset: "assets/a.png" },
                                { id: "img2", asset: "assets/b.png" }
                            ]
                        }
                    ]
                ]
            ]),
            range: RANGE_ALL,
            logOrder: "asc",
            includeAuto: true,
            priorityLabels: { "0": "", "1": "", "2": "" },
            now: NOW
        });
        expect(markdown).toContain(
            "        - 2026-12-08 10:00 · 手动\n" +
                "          - ![](assets/a.png)\n" +
                "          - ![](assets/b.png)\n"
        );
    });

    it("includes automatic logs in the selected order", () => {
        const markdown = buildExportMarkdown({
            tasks: [task({ id: "t1", start: "2026-12-08" })],
            logsByTask: new Map([
                [
                    "t1",
                    [
                        {
                            id: "m",
                            content: "2026-12-08 10:00 · 手动",
                            created: "1"
                        },
                        {
                            id: "a",
                            content: "2026-12-08 11:00 · 自动",
                            created: "2",
                            auto: true
                        }
                    ]
                ]
            ]),
            range: RANGE_ALL,
            logOrder: "asc",
            includeAuto: true,
            priorityLabels: { "0": "", "1": "", "2": "" },
            now: NOW
        });
        expect(markdown).toContain(
            "        - 2026-12-08 10:00 · 手动\n        - 2026-12-08 11:00 · 自动\n"
        );
    });

    it("omits description, progress and log sections when empty", () => {
        const markdown = buildExportMarkdown({
            tasks: [
                task({
                    id: "t1",
                    start: "2026-12-08",
                    status: "todo",
                    progress: 0
                })
            ],
            logsByTask: new Map(),
            range: RANGE_ALL,
            logOrder: "desc",
            includeAuto: false,
            priorityLabels: { "0": "", "1": "", "2": "" },
            now: NOW
        });
        expect(markdown).toContain(
            "    - 状态：未开始 · 优先级：P2 低 · 日期：2026-12-08\n"
        );
        expect(markdown).not.toContain("描述：");
        expect(markdown).not.toContain("进度：");
        expect(markdown).not.toContain("进展：");
    });

    it("filters tasks and labels a custom range", () => {
        const markdown = buildExportMarkdown({
            tasks: [
                task({ id: "a", start: "2025-11-18" }),
                task({ id: "b", start: "2026-12-08" })
            ],
            logsByTask: new Map(),
            range: {
                mode: "range",
                startYear: "2025",
                startMonth: "11",
                endYear: "2025",
                endMonth: "12"
            },
            logOrder: "desc",
            includeAuto: false,
            priorityLabels: { "0": "", "1": "", "2": "" },
            now: NOW
        });
        expect(markdown).toContain("范围：2025-11 → 2025-12");
        expect(markdown).toContain("共 1 个任务：未开始 1");
        expect(markdown).toContain("## 2025-11-18");
        expect(markdown).not.toContain("2026-12-08");
    });
});

it("builds a doc model with filtered, ordered task views", () => {
    const logs = new Map<string, LogEntry[]>([["t1", [
        { id: "l1", content: "第一条", created: "1", images: [{ id: "i1", asset: "assets/a.png" }] },
        { id: "l2", content: "自动", created: "2", auto: true }
    ]]]);
    const doc = buildExportDoc({
        tasks: [task({ id: "t1", title: "写周报", description: "第一行\n第二行" })],
        logsByTask: logs,
        range: RANGE_ALL,
        logOrder: "desc",
        includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" } as any,
        now: new Date(2026, 11, 10, 21, 30)
    });
    expect(doc.days).toHaveLength(1);
    expect(doc.days[0].tasks[0].meta).toContain("状态：未开始");
    expect(doc.days[0].tasks[0].description).toBe("第一行\n第二行");
    expect(doc.days[0].tasks[0].logs).toEqual([{ content: "第一条", images: ["assets/a.png"] }]);
    expect(renderExportMarkdown(doc)).toBe(buildExportMarkdown({
        tasks: [task({ id: "t1", title: "写周报", description: "第一行\n第二行" })],
        logsByTask: logs, range: RANGE_ALL, logOrder: "desc", includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" } as any,
        now: new Date(2026, 11, 10, 21, 30)
    }));
});

it("builds base names and keeps the md extension", () => {
    expect(exportBaseName(RANGE_ALL, "2026-12-10")).toBe("日记任务导出-2026-12-10");
    expect(exportFileName(RANGE_ALL, "2026-12-10")).toBe("日记任务导出-2026-12-10.md");
});

it("exports rich log entries as a timestamp line plus indented markdown body", () => {
    const logs = new Map<string, LogEntry[]>([
        [
            "t1",
            [
                {
                    id: "l1",
                    content: "2026-12-07 14:30",
                    created: "1",
                    body: "**完成联调**\n\n- 项一\n- 项二",
                    parts: []
                },
                { id: "l2", content: "2026-12-07 09:00 · 旧格式", created: "0", images: [] }
            ]
        ]
    ]);
    const markdown = buildExportMarkdown({
        tasks: [task()],
        logsByTask: logs,
        range: RANGE_ALL,
        logOrder: "asc",
        includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" } as any,
        now: new Date(2026, 11, 10, 21, 30)
    });
    expect(markdown).toContain(
        [
            "        - 2026-12-07 14:30",
            "          **完成联调**",
            "",
            "          - 项一",
            "          - 项二",
            "        - 2026-12-07 09:00 · 旧格式"
        ].join("\n")
    );
});

describe("completion stamp in export", () => {
    it("does not export custom-todo-done-at", () => {
        const markdown = buildExportMarkdown({
            tasks: [
                task({
                    status: "done",
                    progress: 100,
                    marker: "x",
                    end: "2026-12-07",
                    doneAt: "2026-12-07 11:05"
                })
            ],
            logsByTask: new Map(),
            range: RANGE_ALL,
            logOrder: "asc",
            includeAuto: false,
            priorityLabels: { "0": "", "1": "", "2": "" } as any,
            now: new Date(2026, 11, 10, 21, 30)
        });
        expect(markdown).not.toContain("11:05");
        expect(markdown).not.toContain("doneAt");
        expect(markdown).not.toContain("done-at");
    });
});

describe("export with heading-nested rich blocks", () => {
    it("renders a heading description and heading progress body through the SQL tree loader", async () => {
        // SiYuan's SQL index gives a heading ownership of the sibling blocks
        // after it (parent_id = heading id), so the SQL fake only returns rows
        // for queries that walk the parent_id tree. A plain parent_id filter
        // would see just the heading and drop the rest.
        const descBlocks = [
            { id: "d1", type: "h", markdown: "## 本周结论", seq: "1" },
            { id: "d2", type: "p", markdown: "**核心** 段落", seq: "2" },
            { id: "d3", type: "p", markdown: "![](assets/desc.png)", seq: "3" }
        ];
        const parts = [
            { id: "ph", markdown: "## 第一次进展", log_id: "log1", seq: "1" },
            { id: "pp", markdown: "段落正文", log_id: "log1", seq: "2" },
            { id: "pi", markdown: "![](assets/log.png)", log_id: "log1", seq: "3" }
        ];
        configureApi(async (url, body: any) => {
            if (url === "/api/attr/batchSetBlockAttrs") {
                return { code: 0, msg: "", data: null };
            }
            if (url !== "/api/query/sql") {
                throw new Error(`unexpected ${url}`);
            }
            const stmt: string = body.stmt;
            const ok = (data: any) => ({ code: 0, msg: "", data });
            const usesTree = stmt.includes("WITH RECURSIVE sub(task_id, block_id, depth)");
            if (stmt.includes("SELECT a.block_id AS id FROM attributes a")) {
                return ok([{ id: "t1" }]);
            }
            if (stmt.includes("SELECT id, parent_id, root_id, box, path, type, content, markdown, created FROM blocks WHERE id IN")) {
                return ok([
                    {
                        id: "t1",
                        parent_id: "l1",
                        root_id: "d1",
                        box: "nb",
                        path: "/d.sy",
                        type: "i",
                        content: "写周报",
                        markdown: "- [ ] 写周报",
                        created: "20261207100000"
                    }
                ]);
            }
            if (stmt.includes("FROM attributes") && stmt.includes("name LIKE 'custom-todo%'")) {
                return ok([
                    { block_id: "d1", name: "custom-dailynote-20261207", value: "20261207" },
                    { block_id: "t1", name: "custom-todo-status", value: "doing" },
                    { block_id: "t1", name: "custom-todo-priority", value: "2" },
                    { block_id: "t1", name: "custom-todo-start", value: "2026-12-07" }
                ]);
            }
            if (stmt.includes("custom-todo-log") && stmt.includes("COUNT(*)")) {
                return ok(usesTree ? [{ task_id: "t1", count: 1 }] : []);
            }
            if (stmt.includes("custom-todo-desc")) {
                const rows = descBlocks.map((block) => ({ task_id: "t1", ...block }));
                // Same-second rows arrive in arbitrary SQL order; seq restores it.
                return ok(usesTree ? [...rows].reverse() : rows.slice(0, 1));
            }
            if (!usesTree) {
                return ok([]);
            }
            if (stmt.includes("custom-todo-log-part")) {
                return ok(parts);
            }
            if (stmt.includes("custom-todo-image-log")) {
                return ok([]);
            }
            return ok([
                {
                    task_id: "t1",
                    id: "log1",
                    content: "2026-12-07 14:30",
                    created: "2",
                    auto: null
                }
            ]);
        });

        const tasks = await loadTasks("nb");
        expect(tasks[0].description).toBe(
            "## 本周结论\n\n**核心** 段落\n\n![](assets/desc.png)"
        );
        expect(tasks[0].logCount).toBe(1);
        const logsByTask = await loadLogsForTasks(tasks.map((task) => task.id));
        expect(logsByTask.get("t1")?.[0].body).toBe(
            "## 第一次进展\n\n段落正文\n\n![](assets/log.png)"
        );

        const input = {
            tasks,
            logsByTask,
            range: RANGE_ALL,
            logOrder: "asc" as const,
            includeAuto: false,
            priorityLabels: { "0": "", "1": "", "2": "" } as any,
            now: new Date(2026, 11, 10, 21, 30)
        };

        const markdown = buildExportMarkdown(input);
        expect(markdown).toContain("## 本周结论");
        expect(markdown).toContain("**核心** 段落");
        expect(markdown).toContain("![](assets/desc.png)");
        expect(markdown).toContain("        - 2026-12-07 14:30");
        expect(markdown).toContain("          ## 第一次进展");
        expect(markdown).toContain("          段落正文");
        expect(markdown).toContain("          ![](assets/log.png)");

        const doc = buildExportDoc(input);
        const html = buildExportHtml(doc);
        expect(html).toContain("<h2>本周结论</h2>");
        expect(html).toContain("<strong>核心</strong> 段落");
        expect(html).toContain("<h2>第一次进展</h2>");
        expect(html).toContain("段落正文");

        const hits = collectDocAssetHits(doc);
        expect(hits.map((hit) => `${hit.location}:${hit.path}`)).toEqual([
            "description:assets/desc.png",
            "progress:assets/log.png"
        ]);
    });
});
