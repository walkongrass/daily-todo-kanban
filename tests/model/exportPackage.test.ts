import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { buildExportPackage, missingListText } from "@/model/exportPackage";
import type { ExportPackPlan } from "@/model/exportPlan";
import type { AssetRefHit } from "@/model/exportAssets";
import type { ExportDoc } from "@/model/export";

setMessages({
    exportMissingFileName: "缺失文件.txt",
    exportMissingListTitle: "缺失文件",
    exportMissingRefDescription: "描述",
    exportMissingRefProgress: "进展"
}, "zh-CN");

const HITS: AssetRefHit[] = [
    { path: "assets/gone.png", taskId: "t1", taskTitle: "写周报", location: "description" },
    { path: "assets/gone.png", taskId: "t1", taskTitle: "写周报", location: "progress" }
];

const DOC: ExportDoc = {
    title: "t",
    exportedAtLine: "",
    rangeLine: "",
    summaryLine: "",
    days: []
};

const PLAN: ExportPackPlan = {
    doc: DOC, markdown: "# 导出\n", refs: ["assets/a.png", "assets/gone.png"],
    hits: HITS, unmatched: []
};

it("lists missing files with task and location", () => {
    const text = missingListText(HITS, ["assets/title-only.png"]);
    expect(text).toContain("assets/gone.png — 写周报（描述）");
    expect(text).toContain("assets/gone.png — 写周报（进展）");
    expect(text).toContain("assets/title-only.png");
});

it("packs md, html, existing assets and the missing list", async () => {
    const fetchAsset = vi.fn(async (path: string) => {
        if (path === "assets/gone.png") throw new Error("404");
        return new TextEncoder().encode("png");
    });
    const pkg = await buildExportPackage({
        plan: PLAN, baseName: "日记任务导出-2026-12-10", fetchAsset,
        onProgress: vi.fn()
    });
    expect(pkg.fileName).toBe("日记任务导出-2026-12-10.zip");
    expect(pkg.fileCount).toBe(1);
    expect(pkg.missingCount).toBe(1); // distinct missing paths; missingHits keeps both locations
    const files = unzipSync(pkg.zip);
    expect(Object.keys(files).sort()).toEqual([
        "日记任务导出-2026-12-10.html",
        "日记任务导出-2026-12-10.md",
        "assets/a.png",
        "缺失文件.txt"
    ].sort());
    expect(new TextDecoder().decode(files["缺失文件.txt"])).toContain("assets/gone.png");
});

it("still returns a zip when every asset is missing", async () => {
    const pkg = await buildExportPackage({
        plan: { ...PLAN, refs: ["assets/gone.png"] },
        baseName: "b", fetchAsset: async () => { throw new Error("404"); }
    });
    const files = unzipSync(pkg.zip);
    expect(Object.keys(files).sort()).toEqual(["b.html", "b.md", "缺失文件.txt"].sort());
    expect(pkg.fileCount).toBe(0);
});

it("propagates abort from the fetch", async () => {
    const controller = new AbortController();
    const pkg = buildExportPackage({
        plan: PLAN, baseName: "b", signal: controller.signal,
        fetchAsset: async () => { controller.abort(); throw new DOMException("x", "AbortError"); }
    });
    await expect(pkg).rejects.toMatchObject({ name: "AbortError" });
});
