import { describe, expect, it } from "vitest";
import {
    escapeBlockMarkdown,
    escapeBlockMarkdownLine,
    isBlockMarkdownLine,
    unescapeBlockMarkdown,
    unescapeBlockMarkdownLine
} from "@/model/markdown";

describe("isBlockMarkdownLine", () => {
    it.each([
        "- item",
        "-",
        "+ item",
        "* item",
        "1. item",
        "1) item",
        "1.",
        "123. item",
        "# heading",
        "###### heading",
        "> quote",
        ">quote",
        "```js",
        "~~~",
        "| a | b |",
        "***",
        "* * *",
        "---",
        "- - -",
        "___",
        "===",
        "--- | ---",
        ":-- | --:",
        "<div>x</div>",
        "<!-- comment -->",
        "<!DOCTYPE html>",
        "$$",
        "$$x$$"
    ])("recognizes %j as block-level markdown", (line) => {
        expect(isBlockMarkdownLine(line)).toBe(true);
    });

    it.each([
        "",
        "plain text",
        "-5 degrees",
        "+1 degree",
        "#hashtag",
        "*bold*",
        "1.5 hours",
        "1)no space",
        "a | b",
        "x > y",
        "Header text",
        "a \\- b"
    ])("leaves inline text %j alone", (line) => {
        expect(isBlockMarkdownLine(line)).toBe(false);
    });
});

describe("escapeBlockMarkdownLine", () => {
    it.each([
        ["- item", "\\- item"],
        ["-", "\\-"],
        ["+ item", "\\+ item"],
        ["* item", "\\* item"],
        ["1. item", "1\\. item"],
        ["1) item", "1\\) item"],
        ["123. item", "123\\. item"],
        ["# heading", "\\# heading"],
        ["> quote", "\\> quote"],
        ["```js", "\\```js"],
        ["~~~", "\\~~~"],
        ["| a | b |", "\\| a | b |"],
        ["***", "\\***"],
        ["- - -", "\\- - -"],
        ["___", "\\___"],
        ["===", "\\==="],
        ["--- | ---", "\\--- | ---"],
        [":-- | --:", "\\:-- | --:"],
        ["<div>x</div>", "\\<div>x</div>"],
        ["<!-- comment -->", "\\<!-- comment -->"],
        ["$$", "\\$$"]
    ])("escapes %j to %j", (line, escaped) => {
        expect(escapeBlockMarkdownLine(line)).toBe(escaped);
    });

    it.each(["-5 degrees", "+1 degree", "#hashtag", "*bold*", "1.5 hours", "plain text"])(
        "leaves inline text %j unescaped",
        (line) => {
            expect(escapeBlockMarkdownLine(line)).toBe(line);
        }
    );

    it("does not double-escape an already escaped marker", () => {
        expect(escapeBlockMarkdownLine("\\- item")).toBe("\\- item");
        expect(escapeBlockMarkdownLine("1\\. item")).toBe("1\\. item");
    });
});

describe("unescapeBlockMarkdownLine", () => {
    it.each([
        ["\\- item", "- item"],
        ["\\+ item", "+ item"],
        ["\\* item", "* item"],
        ["1\\. item", "1. item"],
        ["1\\) item", "1) item"],
        ["\\# heading", "# heading"],
        ["\\> quote", "> quote"],
        ["\\```js", "```js"],
        ["\\| a | b |", "| a | b |"],
        ["\\===", "==="],
        ["\\:-- | --:", ":-- | --:"],
        ["\\<div>x</div>", "<div>x</div>"],
        ["\\$$", "$$"]
    ])("unescapes the storage form %j", (stored, display) => {
        expect(unescapeBlockMarkdownLine(stored)).toBe(display);
    });

    it.each([
        "plain text",
        "\\-5 degrees",
        "1\\.5 hours",
        "a \\- b",
        "\\plain",
        // Backslash-before-digit is not a CommonMark escape, so the escaper
        // never produces these forms; decoding them would delete a character
        // the document still shows.
        "\\1. item",
        "\\0) item",
        "\\12. item"
    ])("keeps %j unchanged", (line) => {
        expect(unescapeBlockMarkdownLine(line)).toBe(line);
    });
});

describe("block markdown round trip", () => {
    it("round-trips multiline descriptions through storage", () => {
        const display = "第一行\n1. 项目中心\n- 第二行\n# 标题\n\\-5 degrees";

        expect(unescapeBlockMarkdown(escapeBlockMarkdown(display))).toBe(display);
    });

    it("escapes and unescapes each line independently", () => {
        const display = "1. first\n2. second\n\n> third";

        expect(escapeBlockMarkdown(display)).toBe(
            "1\\. first\n2\\. second\n\n\\> third"
        );
        expect(unescapeBlockMarkdown(escapeBlockMarkdown(display))).toBe(display);
    });
});
