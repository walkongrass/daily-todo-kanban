import { describe, expect, it } from "vitest";
import {
    MAX_IMAGE_BYTES,
    composeDescription,
    countImageRefs,
    descriptionTextWithoutImages,
    formatImageSize,
    imageAssetUrl,
    imageRefMarkdown,
    insertImageRef,
    parseDescriptionImages,
    parseImageRefs,
    parseStandaloneImage,
    removeImageRef,
    validateImageFile
} from "@/model/images";

const MB = 1024 * 1024;
const REF = "![](assets/a.png)";

function fileInfo(type: string, size: number, name = "x"): { type: string; size: number; name: string } {
    return { type, size, name };
}

describe("validateImageFile", () => {
    it.each(["image/png", "image/jpeg", "image/webp"])("accepts %s", (type) => {
        expect(validateImageFile(fileInfo(type, MB))).toBeNull();
    });

    it.each(["image/gif", "image/svg+xml", "image/heic", "application/pdf", ""])(
        "rejects unsupported type %j",
        (type) => {
            expect(validateImageFile(fileInfo(type, MB))).toBe("imageTypeError");
        }
    );

    it("accepts a file exactly at the 5MB limit", () => {
        expect(validateImageFile(fileInfo("image/png", MAX_IMAGE_BYTES))).toBeNull();
    });

    it("rejects a file over the 5MB limit", () => {
        expect(validateImageFile(fileInfo("image/png", MAX_IMAGE_BYTES + 1))).toBe(
            "imageSizeError"
        );
    });

    it("reports the type error first when both type and size are wrong", () => {
        expect(validateImageFile(fileInfo("image/gif", MAX_IMAGE_BYTES + 1))).toBe(
            "imageTypeError"
        );
    });
});

describe("limits", () => {
    it("keeps only the per-file size cap (no per-task image cap)", () => {
        expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
    });
});

describe("formatImageSize", () => {
    it("renders megabytes with one decimal", () => {
        expect(formatImageSize(5.2 * MB)).toBe("5.2");
        expect(formatImageSize(6 * MB)).toBe("6.0");
        expect(formatImageSize(1.25 * MB)).toBe("1.3");
    });
});

describe("imageRefMarkdown", () => {
    it("builds a markdown image reference for an asset", () => {
        expect(imageRefMarkdown("assets/a.png")).toBe("![](assets/a.png)");
        expect(imageRefMarkdown("assets/a.png", "白板")).toBe("![白板](assets/a.png)");
    });
});

describe("imageAssetUrl", () => {
    it("maps an asset path to a kernel-served URL", () => {
        expect(imageAssetUrl("assets/a.png")).toBe("/assets/a.png");
        expect(imageAssetUrl("/assets/a.png")).toBe("/assets/a.png");
    });
});

describe("insertImageRef", () => {
    it("inserts into empty text without padding", () => {
        expect(insertImageRef("", 0, "assets/a.png")).toEqual({
            text: "![](assets/a.png)",
            cursor: REF.length
        });
    });

    it("appends at the end of the text on its own line", () => {
        expect(insertImageRef("第一行", 3, "assets/a.png")).toEqual({
            text: "第一行\n![](assets/a.png)",
            cursor: "第一行\n".length + REF.length
        });
    });

    it("prepends at the start of the text on its own line", () => {
        expect(insertImageRef("第一行", 0, "assets/a.png")).toEqual({
            text: "![](assets/a.png)\n第一行",
            cursor: REF.length
        });
    });

    it("pads both sides when the cursor sits inside a line", () => {
        expect(insertImageRef("abcdef", 3, "assets/a.png")).toEqual({
            text: "abc\n![](assets/a.png)\ndef",
            cursor: 3 + 1 + REF.length
        });
    });

    it("uses the existing newlines around the cursor", () => {
        expect(insertImageRef("abc\ndef", 3, "assets/a.png")).toEqual({
            text: "abc\n![](assets/a.png)\ndef",
            cursor: 3 + 1 + REF.length
        });
        expect(insertImageRef("abc\ndef", 4, "assets/a.png")).toEqual({
            text: "abc\n![](assets/a.png)\ndef",
            cursor: 4 + REF.length
        });
    });

    it("clamps a cursor beyond the text to the end", () => {
        expect(insertImageRef("abc", 99, "assets/a.png")).toEqual({
            text: "abc\n![](assets/a.png)",
            cursor: "abc\n".length + REF.length
        });
    });
});

describe("removeImageRef", () => {
    it("removes a standalone reference line with its newline", () => {
        expect(removeImageRef("第一行\n![](assets/a.png)\n第二行", "assets/a.png")).toEqual({
            text: "第一行\n第二行",
            removed: true
        });
    });

    it("removes the leading line when the reference is first", () => {
        expect(removeImageRef("![](assets/a.png)\n第二行", "assets/a.png")).toEqual({
            text: "第二行",
            removed: true
        });
    });

    it("removes a trailing reference line", () => {
        expect(removeImageRef("第一行\n![](assets/a.png)", "assets/a.png")).toEqual({
            text: "第一行",
            removed: true
        });
    });

    it("removes a reference embedded in text without dropping the line", () => {
        expect(removeImageRef("说明 ![](assets/a.png) 结尾", "assets/a.png")).toEqual({
            text: "说明 结尾",
            removed: true
        });
    });

    it("removes only the first matching reference", () => {
        expect(
            removeImageRef("![](assets/a.png)\n![](assets/a.png)", "assets/a.png")
        ).toEqual({
            text: "![](assets/a.png)",
            removed: true
        });
    });

    it("reports false when the asset is not present", () => {
        expect(removeImageRef("只有文字", "assets/a.png")).toEqual({
            text: "只有文字",
            removed: false
        });
    });
});

describe("parseDescriptionImages", () => {
    it("returns standalone references only, with line and alt", () => {
        const text = "说明\n![](assets/a.png)\n文字 ![](assets/b.png) 行内\n![白板](assets/c.webp)";
        expect(parseDescriptionImages(text)).toEqual([
            { line: 1, alt: "", asset: "assets/a.png" },
            { line: 3, alt: "白板", asset: "assets/c.webp" }
        ]);
    });

    it("tolerates surrounding whitespace on the reference line", () => {
        expect(parseDescriptionImages("  ![](assets/a.png)  ")).toEqual([
            { line: 0, alt: "", asset: "assets/a.png" }
        ]);
    });

    it("returns an empty list for plain text", () => {
        expect(parseDescriptionImages("纯文字\n没有图片")).toEqual([]);
    });
});

describe("composeDescription", () => {
    it("places image references after the text, one per line", () => {
        expect(
            composeDescription("说明", [
                { alt: "", asset: "assets/a.png" },
                { alt: "图", asset: "assets/b.jpg" }
            ])
        ).toBe("说明\n![](assets/a.png)\n![图](assets/b.jpg)");
    });

    it("uses only the references when the text is blank", () => {
        expect(composeDescription("   ", [{ alt: "", asset: "assets/a.png" }])).toBe(
            "![](assets/a.png)"
        );
    });

    it("uses only the trimmed text when there are no images", () => {
        expect(composeDescription("  说明  ", [])).toBe("说明");
    });

    it("returns an empty string when both are empty", () => {
        expect(composeDescription("   ", [])).toBe("");
    });
});

describe("descriptionTextWithoutImages", () => {
    it("removes standalone image lines and keeps the text lines", () => {
        expect(
            descriptionTextWithoutImages("文字一\n![](assets/a.png)\n文字二")
        ).toBe("文字一\n文字二");
    });

    it("keeps mixed lines with inline references", () => {
        expect(descriptionTextWithoutImages("看这行 ![](assets/a.png) 保留")).toBe(
            "看这行 ![](assets/a.png) 保留"
        );
    });

    it("returns an empty string when only images remain", () => {
        expect(
            descriptionTextWithoutImages("![](assets/a.png)\n![](assets/b.png)")
        ).toBe("");
    });
});

describe("countImageRefs", () => {
    it("counts standalone references", () => {
        expect(
            countImageRefs("![](assets/a.png)\n文字\n![](assets/b.png)")
        ).toBe(2);
    });

    it("ignores inline references", () => {
        expect(countImageRefs("文字 ![](assets/a.png)")).toBe(0);
    });
});

describe("parseStandaloneImage", () => {
    it("parses a block whose whole content is one image", () => {
        expect(parseStandaloneImage("![](assets/a.png)")).toEqual({
            alt: "",
            asset: "assets/a.png"
        });
        expect(parseStandaloneImage(" ![图](assets/b.jpg) ")).toEqual({
            alt: "图",
            asset: "assets/b.jpg"
        });
    });

    it("returns null for text or multiple images", () => {
        expect(parseStandaloneImage("说明")).toBeNull();
        expect(parseStandaloneImage("![](assets/a.png)\n![](assets/b.png)")).toBeNull();
    });
});

describe("parseImageRefs", () => {
    it("lists every image reference in order, standalone or inline", () => {
        expect(
            parseImageRefs("说明 ![](assets/a.png) 结尾\n![图](assets/b.jpg)\n文字")
        ).toEqual([
            { alt: "", asset: "assets/a.png", index: 3 },
            { alt: "图", asset: "assets/b.jpg", index: 24 }
        ]);
    });

    it("ignores non-asset and malformed references", () => {
        expect(parseImageRefs("![](https://example.com/a.png) ![x](assets/) ![y](assets/ok.webp)")).toEqual([
            { alt: "y", asset: "assets/ok.webp", index: 45 }
        ]);
    });

    it("returns an empty list when there are no image references", () => {
        expect(parseImageRefs("只有文字")).toEqual([]);
    });
});
