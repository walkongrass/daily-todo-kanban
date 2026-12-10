import { describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { buildExportHtml, escapeHtml, renderRichText } from "@/model/exportHtml";
import type { ExportDoc } from "@/model/export";

const doc: ExportDoc = {
    title: "日记任务导出",
    exportedAtLine: "导出时间：2026-12-10 21:30",
    rangeLine: "范围：全部任务",
    summaryLine: "共 1 个任务：未开始 1",
    days: [{
        date: "2026-12-07" as any,
        tasks: [{
            task: { id: "t1", title: "<script>alert(1)</script> & \"引号\"", status: "todo" } as any,
            meta: "状态：未开始",
            description: "![](assets/a.png)\n[报表](assets/%E6%8A%A5%E8%A1%A8.pdf)\n- 第一项",
            logs: [{ content: "![](assets/log.png) 看图](assets/x.png)", images: [] }]
        }]
    }]
};

it("escapes text before rendering the whitelist", () => {
    expect(escapeHtml(`<script>&"'`)).toBe("&lt;script&gt;&amp;&quot;&#39;");
    expect(renderRichText("a < b & [x](assets/y.pdf)")).not.toContain("<script");
    expect(renderRichText("<script>alert(1)</script>")).toContain("&lt;script&gt;");
    expect(renderRichText("![](assets/a.png)")).toContain('<img src="assets/a.png"');
    expect(renderRichText("![](/assets/a.png)")).toContain('<img src="assets/a.png"');
    expect(renderRichText("[报表](/assets/r.pdf)")).toContain('<a href="assets/r.pdf"');
    expect(renderRichText("[外链](https://example.com)")).toContain('<a href="https://example.com"');
    expect(renderRichText("[坏](javascript:alert(1))")).not.toContain("href=");
    expect(renderRichText("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
});

it("encodes attribute paths before escaping", () => {
    expect(renderRichText('!["图"](<assets/a"b&c#d.png>)'))
        .toBe('<img src="assets/a%22b%26c%23d.png" alt="&quot;图&quot;">');
    expect(renderRichText('[报表](<assets/a"b&c#d.pdf>)'))
        .toBe('<a href="assets/a%22b%26c%23d.pdf">报表</a>');
});

it("builds a script-free page with the doc content in order", () => {
    const html = buildExportHtml(doc);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("<style>");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/<(img|link)[^>]+https?:/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('<a href="assets/%E6%8A%A5%E8%A1%A8.pdf"');
    expect(html).toContain('<img src="assets/a.png"');
    expect(html.indexOf("2026-12-07")).toBeLessThan(html.indexOf("&lt;script&gt;"));
    expect(html).toContain("<ul><li>第一项</li></ul>");
});

it("renders fenced code blocks as escaped code without parsing links or images", () => {
    const out = renderRichText("```\n![](assets/ghost.png)\n- not a list\n<script>x</script>\n```");
    expect(out).toContain("<pre><code>");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<ul>");
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(out).toContain("![](assets/ghost.png)");
    expect(out).not.toContain("```");
});

it("treats an unclosed fence as code through the end of the text", () => {
    expect(renderRichText("```\n![](assets/ghost.png)")).toBe(
        "<pre><code>![](assets/ghost.png)</code></pre>"
    );
});

it("keeps inline code literal and does not parse links inside it", () => {
    const out = renderRichText("看图 `![](assets/ghost.png)` 与 `[坏](assets/x.pdf)`");
    expect(out).toContain("<code>![](assets/ghost.png)</code>");
    expect(out).toContain("<code>[坏](assets/x.pdf)</code>");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<a ");
});

it("uses the plugin language for the html lang attribute", () => {
    setMessages({}, "zh_CN");
    expect(buildExportHtml(doc)).toContain('<html lang="zh-CN">');
    setMessages({}, "en_US");
    expect(buildExportHtml(doc)).toContain('<html lang="en">');
});
