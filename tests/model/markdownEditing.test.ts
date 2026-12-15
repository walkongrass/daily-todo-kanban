import { describe, expect, it } from "vitest";
import { applyMarkdownCommand } from "@/model/markdownEditing";

function run(
    command: "heading" | "bold" | "italic" | "ul" | "ol" | "link",
    value: string,
    start: number,
    end: number,
    linkText?: string
) {
    return applyMarkdownCommand(command, value, start, end, linkText === undefined ? {} : { linkText });
}

describe("applyMarkdownCommand — bold", () => {
    it("inserts an empty pair with the caret in the middle when there is no selection", () => {
        expect(run("bold", "abc", 1, 1)).toEqual({ text: "a****bc", start: 3, end: 3 });
    });

    it("wraps a selection in ** and keeps the text selected", () => {
        expect(run("bold", "hello", 0, 5)).toEqual({ text: "**hello**", start: 2, end: 7 });
    });

    it("removes wrappers when the selection itself carries them", () => {
        expect(run("bold", "**hi**", 0, 6)).toEqual({ text: "hi", start: 0, end: 2 });
    });

    it("removes wrappers when the selection sits inside them", () => {
        expect(run("bold", "**hi**", 2, 4)).toEqual({ text: "hi", start: 0, end: 2 });
    });
});

describe("applyMarkdownCommand — italic", () => {
    it("inserts a single * pair with the caret in the middle when there is no selection", () => {
        expect(run("italic", "abc", 1, 1)).toEqual({ text: "a**bc", start: 2, end: 2 });
    });

    it("wraps a selection in single * and keeps it selected", () => {
        expect(run("italic", "hi", 0, 2)).toEqual({ text: "*hi*", start: 1, end: 3 });
    });

    it("removes wrappers when the selection carries single stars", () => {
        expect(run("italic", "*hi*", 0, 4)).toEqual({ text: "hi", start: 0, end: 2 });
    });

    it("removes wrappers when the selection sits inside single stars", () => {
        expect(run("italic", "*hi*", 1, 3)).toEqual({ text: "hi", start: 0, end: 2 });
    });

    it("does not treat a bold ** wrapper as an italic wrapper", () => {
        expect(run("italic", "**hi**", 2, 4)).toEqual({
            text: "***hi***",
            start: 3,
            end: 5
        });
    });
});

describe("applyMarkdownCommand — heading", () => {
    it("toggles ## on the current line and keeps the line selected", () => {
        expect(run("heading", "abc", 1, 1)).toEqual({ text: "## abc", start: 0, end: 6 });
        expect(run("heading", "## abc", 1, 1)).toEqual({ text: "abc", start: 0, end: 3 });
    });

    it("normalises other heading levels to ##", () => {
        expect(run("heading", "# abc", 0, 0)).toEqual({ text: "## abc", start: 0, end: 6 });
        expect(run("heading", "### abc", 0, 0)).toEqual({ text: "## abc", start: 0, end: 6 });
    });

    it("applies per line across a selection, skipping empty lines", () => {
        expect(run("heading", "a\n\nb", 0, 4)).toEqual({
            text: "## a\n\n## b",
            start: 0,
            end: 10
        });
    });

    it("removes ## from every line when all selected lines already have it", () => {
        expect(run("heading", "## a\n## b", 0, 9)).toEqual({ text: "a\nb", start: 0, end: 3 });
    });

    it("adds ## to every non-empty line when only some have it", () => {
        expect(run("heading", "## a\nb", 0, 7)).toEqual({ text: "## a\n## b", start: 0, end: 9 });
    });
});

describe("applyMarkdownCommand — bullet list", () => {
    it("toggles - on the current line", () => {
        expect(run("ul", "abc", 1, 1)).toEqual({ text: "- abc", start: 0, end: 5 });
        expect(run("ul", "- abc", 1, 1)).toEqual({ text: "abc", start: 0, end: 3 });
    });

    it("replaces an ordered prefix instead of stacking", () => {
        expect(run("ul", "1. abc", 0, 0)).toEqual({ text: "- abc", start: 0, end: 5 });
    });

    it("applies per line across a selection, skipping empty lines", () => {
        expect(run("ul", "a\n\nb", 0, 4)).toEqual({ text: "- a\n\n- b", start: 0, end: 8 });
    });

    it("removes the prefix when every selected line already has it", () => {
        expect(run("ul", "- a\n- b", 0, 7)).toEqual({ text: "a\nb", start: 0, end: 3 });
    });
});

describe("applyMarkdownCommand — ordered list", () => {
    it("numbers the current line as 1.", () => {
        expect(run("ol", "abc", 1, 1)).toEqual({ text: "1. abc", start: 0, end: 6 });
    });

    it("numbers selected non-empty lines in order and skips empty lines", () => {
        expect(run("ol", "a\n\nb\nc", 0, 6)).toEqual({
            text: "1. a\n\n2. b\n3. c",
            start: 0,
            end: 15
        });
    });

    it("strips numbering when every selected line is already numbered", () => {
        expect(run("ol", "1. a\n2. b", 0, 10)).toEqual({ text: "a\nb", start: 0, end: 3 });
    });

    it("replaces bullet prefixes with numbers", () => {
        expect(run("ol", "- a\n- b", 0, 7)).toEqual({
            text: "1. a\n2. b",
            start: 0,
            end: 9
        });
    });
});

describe("applyMarkdownCommand — link", () => {
    it("inserts a placeholder link and selects the https:// to overwrite", () => {
        const res = run("link", "abc", 3, 3);
        expect(res.text).toBe("abc[链接文字](https://)");
        expect(res.text.slice(res.start, res.end)).toBe("https://");
    });

    it("uses the localized placeholder text", () => {
        const res = run("link", "", 0, 0, "link text");
        expect(res.text).toBe("[link text](https://)");
        expect(res.text.slice(res.start, res.end)).toBe("https://");
    });

    it("wraps selected text and selects the https:// to overwrite", () => {
        const res = run("link", "abc hi def", 4, 6);
        expect(res.text).toBe("abc [hi](https://) def");
        expect(res.text.slice(res.start, res.end)).toBe("https://");
    });
});

describe("applyMarkdownCommand — bounds", () => {
    it("clamps out-of-range selections", () => {
        expect(run("bold", "hi", -3, 99)).toEqual({ text: "**hi**", start: 2, end: 4 });
        expect(run("bold", "hi", 50, 50)).toEqual({ text: "hi****", start: 4, end: 4 });
    });
});
