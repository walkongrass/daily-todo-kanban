import { render } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("siyuan", () => ({ showMessage: vi.fn() }));

import MarkdownEditor from "@/ui/MarkdownEditor.svelte";

// Regression: read-only previews (progress log bodies, the finished-task
// description) inherited the editor's 150px minimum height, so a one-line note
// rendered inside a large empty box. Read-only previews now opt into a class
// that drops the minimum height; the editable editor keeps it.

function source(path: string): string {
    return readFileSync(resolve(process.cwd(), path), "utf8");
}

/** Returns the declaration block of a rule whose selector starts as given. */
function ruleBlock(text: string, selector: string): string {
    let collected = "";
    let depth = 0;
    let inRule = false;
    for (const line of text.split(/\r?\n/)) {
        if (!inRule) {
            if (line.trim().startsWith(selector)) {
                inRule = true;
            } else {
                continue;
            }
        }
        for (const char of line) {
            if (char === "{") {
                depth += 1;
            } else if (char === "}") {
                depth -= 1;
                if (depth === 0) {
                    return collected;
                }
            }
        }
        collected += line + "\n";
    }
    return "";
}

describe("read-only markdown preview sizing", () => {
    it("marks the read-only preview so CSS can drop the editor's minimum height", () => {
        const { container } = render(MarkdownEditor, {
            props: {
                value: "确认结果：不会随客户端数量的增加TPS下降",
                testId: "log",
                readOnly: true,
                imageSourceLabel: "进展"
            }
        });
        const preview = container.querySelector(".md-preview") as HTMLElement;
        expect(preview).not.toBeNull();
        expect(preview.classList.contains("is-readonly")).toBe(true);
        expect(preview.hidden).toBe(false);
    });

    it("keeps the editable editor's preview without the read-only class", () => {
        const { container } = render(MarkdownEditor, {
            props: {
                value: "草稿内容",
                testId: "log",
                imageSourceLabel: "进展"
            }
        });
        const preview = container.querySelector(".md-preview") as HTMLElement;
        expect(preview).not.toBeNull();
        expect(preview.classList.contains("is-readonly")).toBe(false);
    });

    it("keeps the 150px editor preview and lets read-only previews fit their content", () => {
        const text = source("src/ui/MarkdownEditor.svelte");
        const base = ruleBlock(text, ".md-preview {");
        const readOnly = ruleBlock(text, ".md-preview.is-readonly {");
        expect(base).toContain("min-height: 150px");
        expect(readOnly).toContain("min-height: 0");
    });

    it("drops the mobile 160px preview minimum for read-only previews too", () => {
        const text = source("src/ui/MarkdownEditor.svelte");
        const mobile = ruleBlock(text, ".md-editor.is-mobile .md-preview {");
        const mobileReadOnly = ruleBlock(text, ".md-editor.is-mobile .md-preview.is-readonly {");
        expect(mobile).toContain("min-height: 160px");
        expect(mobileReadOnly).toContain("min-height: 0");
    });
});
