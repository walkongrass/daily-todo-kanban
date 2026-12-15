import { describe, expect, it } from "vitest";
import {
    extractMarkdownImages,
    markdownToPreviewText,
    readDescriptionFromBlocks
} from "@/model/markdownText";

describe("markdownToPreviewText", () => {
    it("strips heading, quote and list prefixes while keeping line breaks", () => {
        const md = [
            "## 本周计划",
            "",
            "- 完成联调",
            "- 补充用例",
            "",
            "1. 先发测试包",
            "2. 再发布",
            "",
            "> 记得复盘"
        ].join("\n");
        expect(markdownToPreviewText(md)).toBe(
            ["本周计划", "完成联调", "补充用例", "先发测试包", "再发布", "记得复盘"].join("\n")
        );
    });

    it("unwraps inline marks, turns links into their text and drops image references", () => {
        const md =
            "**粗体** 与 *斜体* 和 `code` 和 ~~删除~~ 见 [计划](https://example.com/p)\n\n![图](assets/a.png)\n文字";
        expect(markdownToPreviewText(md)).toBe("粗体 与 斜体 和 code 和 删除 见 计划\n文字");
    });

    it("removes fence markers but keeps the code lines as plain text", () => {
        const md = "```js\nconst a = 1;\n```";
        expect(markdownToPreviewText(md)).toBe("const a = 1;");
    });

    it("returns an empty string for image-only content", () => {
        expect(markdownToPreviewText("![](assets/a.png)\n![](assets/b.png)")).toBe("");
    });
});

describe("extractMarkdownImages", () => {
    it("lists unique asset image paths in order", () => {
        expect(
            extractMarkdownImages(
                "说明 ![图](assets/a.png) ![二](assets/b.jpg)\n![图](assets/a.png)"
            )
        ).toEqual([
            { alt: "图", asset: "assets/a.png" },
            { alt: "二", asset: "assets/b.jpg" }
        ]);
    });

    it("ignores references inside fenced code blocks and inline code", () => {
        const md = [
            "```md",
            "![示例](assets/code.png)",
            "```",
            "`![行内](assets/inline.png)`",
            "![真图](assets/real.png)"
        ].join("\n");
        expect(extractMarkdownImages(md)).toEqual([
            { alt: "真图", asset: "assets/real.png" }
        ]);
    });

    it("ignores plain links and external images", () => {
        expect(
            extractMarkdownImages("[文件](assets/doc.pdf) ![外链](https://x/y.png)")
        ).toEqual([]);
    });
});

describe("readDescriptionFromBlocks", () => {
    it("keeps legacy single-paragraph descriptions by unescaping them", () => {
        expect(
            readDescriptionFromBlocks([
                { type: "p", markdown: "1\\. 旧格式描述\n\\- 第二行" }
            ])
        ).toBe("1. 旧格式描述\n- 第二行");
    });

    it("joins new multi-block descriptions with blank lines", () => {
        expect(
            readDescriptionFromBlocks([
                { type: "h", markdown: "## 标题" },
                { type: "p", markdown: "**粗体** 段落" },
                { type: "l", markdown: "- 项一\n- 项二" }
            ])
        ).toBe("## 标题\n\n**粗体** 段落\n\n- 项一\n- 项二");
    });

    it("treats a single non-paragraph block as new-format markdown", () => {
        expect(
            readDescriptionFromBlocks([{ type: "l", markdown: "- 项一\n- 项二" }])
        ).toBe("- 项一\n- 项二");
    });

    it("drops blank blocks", () => {
        expect(
            readDescriptionFromBlocks([
                { type: "p", markdown: "第一段" },
                { type: "p", markdown: "   " },
                { type: "p", markdown: "第二段" }
            ])
        ).toBe("第一段\n\n第二段");
    });
});
