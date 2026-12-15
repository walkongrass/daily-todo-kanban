import { afterEach, describe, expect, it, vi } from "vitest";
import { renderMarkdownHtml } from "@/model/markdownPreview";

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("renderMarkdownHtml", () => {
    it("renders markdown with SiYuan's Lute engine and rewrites asset image sources", () => {
        const Md2HTML = vi.fn(
            (markdown: string) =>
                `<p><strong>${markdown}</strong></p>\n<p><img src="assets/a.png" alt="图" /></p>`
        );
        vi.stubGlobal("Lute", { New: () => ({ Md2HTML }) });
        expect(renderMarkdownHtml("**粗体**")).toBe(
            '<p><strong>**粗体**</strong></p>\n<p><img src="/assets/a.png" alt="图" /></p>'
        );
        expect(Md2HTML).toHaveBeenCalledWith("**粗体**");
    });

    it("leaves external image sources alone", () => {
        vi.stubGlobal("Lute", {
            New: () => ({
                Md2HTML: () => '<p><img src="https://example.com/x.png" /></p>'
            })
        });
        expect(renderMarkdownHtml("x")).toBe('<p><img src="https://example.com/x.png" /></p>');
    });

    it("returns an empty string when Lute is unavailable", () => {
        vi.stubGlobal("Lute", undefined);
        expect(renderMarkdownHtml("**粗体**")).toBe("");
    });

    it("returns an empty string when Lute throws", () => {
        vi.stubGlobal("Lute", {
            New: () => ({
                Md2HTML: () => {
                    throw new Error("boom");
                }
            })
        });
        expect(renderMarkdownHtml("**粗体**")).toBe("");
    });
});
