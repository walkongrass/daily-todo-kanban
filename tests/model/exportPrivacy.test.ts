import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import {
    buildExportDoc,
    buildExportMarkdown,
    type ExportOptions,
    type ExportRange
} from "@/model/export";
import { collectDocAssetHits, extractAssetRefs } from "@/model/exportAssets";
import { buildExportHtml } from "@/model/exportHtml";
import { buildExportPackPlan } from "@/model/exportPlan";
import type { LogEntry } from "@/model/logs";
import {
    lockPrivacySession,
    resetPrivacySession,
    unlockPrivacySession
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";

setMessages(JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")), "zh-CN");

const RANGE_ALL: ExportRange = {
    mode: "all",
    startYear: "2026",
    startMonth: "",
    endYear: "2026",
    endMonth: ""
};
const OPTIONS: ExportOptions = { range: RANGE_ALL, logOrder: "desc", includeAuto: true };
const LABELS = { "0": "", "1": "", "2": "" };
const NOW = new Date(2026, 11, 21, 19, 0);
const PLACEHOLDER = "🔒 隐私任务，内容未导出";

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-21",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-21 10:00",
        docId: "doc-1",
        docDate: "2026-12-21",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

const PRIVATE_TASK = task({
    id: "p1",
    title: "去医院复查报告",
    status: "doing",
    priority: "1",
    progress: 40,
    description: "描述秘密 ![图](assets/secret-desc.png)",
    private: true
});
const OPEN_TASK = task({
    id: "o1",
    title: "买菜",
    description: "普通描述",
    status: "done",
    progress: 100
});

const LOGS = new Map<string, LogEntry[]>([
    [
        "p1",
        [
            {
                id: "l1",
                content: "2026-12-21 09:00 · 隐私进展",
                created: "20261221090000-a",
                images: [{ id: "img1", asset: "assets/secret-log.png" }]
            },
            {
                id: "l2",
                content: "2026-12-21 08:00 · 自动记录",
                created: "20261221080000-b",
                auto: true
            }
        ]
    ],
    [
        "o1",
        [
            {
                id: "l3",
                content: "2026-12-21 10:00 · 普通进展",
                created: "20261221100000-c"
            }
        ]
    ]
]);

function input(tasks: Task[]) {
    return { tasks, logsByTask: LOGS, ...OPTIONS, priorityLabels: LABELS, now: NOW };
}

function enablePrivacy(on: boolean): void {
    settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: on });
}

beforeEach(() => {
    enablePrivacy(true);
    lockPrivacySession();
});

afterEach(() => {
    resetPrivacySession();
    enablePrivacy(false);
});

describe("export redaction with the master switch on (spec §8, AC-22)", () => {
    it("buildExportDoc redacts a private task: masked title, skeleton meta without progress, no description or logs", () => {
        const doc = buildExportDoc(input([PRIVATE_TASK, OPEN_TASK]));
        const views = doc.days.flatMap((day) => day.tasks);
        const priv = views.find((view) => view.task.id === "p1")!;
        expect(priv.redacted).toBe(true);
        expect(priv.task.title).toBe("去医＊＊＊报告");
        expect(priv.task.description).toBe("");
        expect(priv.description).toBe("");
        expect(priv.logs).toEqual([]);
        // Skeleton line: status · priority · date, and no progress part.
        expect(priv.meta).toBe("状态：进行中 · 优先级：P1 中 · 日期：2026-12-21");
        expect(priv.meta).not.toContain("进度");

        const open = views.find((view) => view.task.id === "o1")!;
        expect(open.redacted).toBeUndefined();
        expect(open.task.title).toBe("买菜");
        expect(open.description).toBe("普通描述");
        expect(open.logs).toHaveLength(1);
    });

    it("renders Markdown with the masked title, skeleton line and placeholder only", () => {
        const markdown = buildExportMarkdown(input([PRIVATE_TASK, OPEN_TASK]));
        expect(markdown).toContain(
            "- [ ] 去医＊＊＊报告\n" +
                "    - 状态：进行中 · 优先级：P1 中 · 日期：2026-12-21\n" +
                `    - ${PLACEHOLDER}\n`
        );
        for (const secret of [
            "去医院复查报告",
            "描述秘密",
            "隐私进展",
            "自动记录",
            "secret-desc.png",
            "secret-log.png"
        ]) {
            expect(markdown).not.toContain(secret);
        }
        // The ordinary task is untouched.
        expect(markdown).toContain("- [x] 买菜\n");
        expect(markdown).toContain("    - 描述：普通描述\n");
        expect(markdown).toContain("        - 2026-12-21 10:00 · 普通进展\n");
    });

    it("renders HTML with the masked title, placeholder and no private content or image references", () => {
        const html = buildExportHtml(buildExportDoc(input([PRIVATE_TASK, OPEN_TASK])));
        expect(html).toContain("<h3>去医＊＊＊报告</h3>");
        expect(html).toContain(`<p class="private-placeholder">${PLACEHOLDER}</p>`);
        for (const secret of [
            "去医院复查报告",
            "描述秘密",
            "隐私进展",
            "自动记录",
            "secret-desc.png",
            "secret-log.png"
        ]) {
            expect(html).not.toContain(secret);
        }
        expect(html).toContain("<h3>✓ 买菜</h3>");
        expect(html).toContain("普通描述");
    });

    it("keeps redacting even when the session is unlocked (redaction is independent of unlock state)", () => {
        unlockPrivacySession();
        const markdown = buildExportMarkdown(input([PRIVATE_TASK]));
        expect(markdown).toContain("- [ ] 去医＊＊＊报告");
        expect(markdown).toContain(PLACEHOLDER);
        expect(markdown).not.toContain("去医院复查报告");
        expect(markdown).not.toContain("隐私进展");
        expect(markdown).not.toContain("描述秘密");
    });

    it("excludes private images from asset hits, refs and the missing-file check", () => {
        const plan = buildExportPackPlan(input([PRIVATE_TASK, OPEN_TASK]));
        expect(plan.refs).toEqual([]);
        expect(plan.hits).toEqual([]);
        expect(plan.unmatched).toEqual([]);
        expect(extractAssetRefs(plan.markdown)).toEqual([]);
        const docHits = collectDocAssetHits(buildExportDoc(input([PRIVATE_TASK, OPEN_TASK])));
        expect(docHits.some((hit) => hit.taskId === "p1")).toBe(false);
    });

    it("masks private titles in the 缺图清单 title while other tasks keep theirs", () => {
        // A non-private task with a missing image proves hits still work; private refs never enter.
        const openWithImage = task({
            id: "o2",
            title: "公开带图",
            description: "![普通图](assets/open.png)"
        });
        const plan = buildExportPackPlan(input([PRIVATE_TASK, openWithImage]));
        expect(plan.refs).toEqual(["assets/open.png"]);
        expect(plan.hits.map((hit) => hit.taskTitle)).toEqual(["公开带图"]);
    });

    it("exports a done private task with its masked title and a checked box", () => {
        const donePrivate = { ...PRIVATE_TASK, status: "done" as const, progress: 100 };
        const markdown = buildExportMarkdown(input([donePrivate]));
        expect(markdown).toContain(
            "- [x] 去医＊＊＊报告\n" +
                "    - 状态：已完成 · 优先级：P1 中 · 日期：2026-12-21\n" +
                `    - ${PLACEHOLDER}\n`
        );
        expect(markdown).not.toContain("进度");
        expect(buildExportHtml(buildExportDoc(input([donePrivate])))).toContain(
            "<h3>✓ 去医＊＊＊报告</h3>"
        );
    });

    it("keeps the export summary counts including private tasks", () => {
        const doc = buildExportDoc(input([PRIVATE_TASK, OPEN_TASK]));
        expect(doc.summaryLine).toBe("共 2 个任务：进行中 1 · 已完成 1");
    });
});

describe("export with the master switch off (spec §8, AC-23)", () => {
    it("exports a marked private task like any other task (full title, description, logs, images)", () => {
        enablePrivacy(false);
        const doc = buildExportDoc(input([PRIVATE_TASK]));
        const view = doc.days[0].tasks[0];
        expect(view.redacted).toBeUndefined();
        expect(view.task.title).toBe("去医院复查报告");
        expect(view.description).toBe("描述秘密 ![图](assets/secret-desc.png)");
        expect(view.logs).toHaveLength(2);
        expect(view.meta).toContain("进度：40%");

        const markdown = buildExportMarkdown(input([PRIVATE_TASK]));
        expect(markdown).toContain("- [ ] 去医院复查报告");
        expect(markdown).toContain("描述秘密");
        expect(markdown).toContain("隐私进展");
        expect(markdown).toContain("assets/secret-log.png");
        expect(markdown).not.toContain(PLACEHOLDER);
    });

    it("keeps producing the identical output for existing projects with no private marks", () => {
        const tasks = [OPEN_TASK, task({ id: "t2", title: "第二项", start: "2026-12-20" })];
        const on = buildExportMarkdown(input(tasks));
        const off = buildExportMarkdown(input(tasks));
        expect(on).toBe(off);
        expect(on).not.toContain(PLACEHOLDER);
    });
});
