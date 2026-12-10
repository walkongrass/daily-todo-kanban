import { describe, expect, it } from "vitest";
import {
    collectDocAssetHits, diffAssetRefs, encodeAssetPath, extractAssetRefs, parseAssetDestination
} from "@/model/exportAssets";
import type { ExportDoc } from "@/model/export";

describe("parseAssetDestination", () => {
    it("normalizes encoding, angle brackets and a leading slash", () => {
        expect(parseAssetDestination("assets/a.png")).toEqual({ path: "assets/a.png", leadingSlash: false });
        expect(parseAssetDestination("/assets/a%20b.pdf")).toEqual({ path: "assets/a b.pdf", leadingSlash: true });
        expect(parseAssetDestination("<assets/报告 2026.pdf>")).toEqual({ path: "assets/报告 2026.pdf", leadingSlash: false });
        expect(parseAssetDestination("https://x/y.png")).toBeNull();
        expect(parseAssetDestination("assets/../secret")).toBeNull();
        expect(parseAssetDestination("assets\\x.png")).toBeNull();
        expect(parseAssetDestination("assets/%E0%A4%A")).toBeNull(); // malformed encoding
    });

    it("encodes path segments for URLs and attributes", () => {
        expect(encodeAssetPath('assets/a"b&c#d.pdf')).toBe("assets/a%22b%26c%23d.pdf");
        expect(encodeAssetPath("assets/报告 2026.pdf")).toBe("assets/%E6%8A%A5%E5%91%8A%202026.pdf");
    });
});

describe("extractAssetRefs", () => {
    it("extracts images and links, dedupes decoded paths, ignores code", () => {
        const md = [
            "![](assets/a.png)",
            "[报表](assets/%E6%8A%A5%E8%A1%A8.pdf)",
            "![](/assets/a.png)",
            "```",
            "![](assets/ghost.png)",
            "```",
            "`![](assets/inline-ghost.png)`",
            "[外链](https://example.com/x.png)"
        ].join("\n");
        expect(extractAssetRefs(md)).toEqual(["assets/a.png", "assets/报表.pdf"]);
    });
});

describe("collectDocAssetHits / diffAssetRefs", () => {
    it("attributes description and progress references", () => {
        const doc = {
            title: "t", exportedAtLine: "", rangeLine: "", summaryLine: "",
            days: [{
                date: "2026-12-10" as any,
                tasks: [{
                    task: { id: "t1", title: "写周报" } as any,
                    meta: "",
                    description: "![](assets/a.png)\n[表](assets/b.pdf)",
                    logs: [{ content: "[图](assets/c.png)", images: ["assets/d.png"] }]
                }]
            }]
        } as ExportDoc;
        expect(collectDocAssetHits(doc)).toEqual([
            { path: "assets/a.png", taskId: "t1", taskTitle: "写周报", location: "description" },
            { path: "assets/b.pdf", taskId: "t1", taskTitle: "写周报", location: "description" },
            { path: "assets/c.png", taskId: "t1", taskTitle: "写周报", location: "progress" },
            { path: "assets/d.png", taskId: "t1", taskTitle: "写周报", location: "progress" }
        ]);
        expect(diffAssetRefs(["assets/a.png", "assets/title-only.png"], collectDocAssetHits(doc)))
            .toEqual(["assets/title-only.png"]);
    });
});
