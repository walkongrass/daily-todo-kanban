import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute layout. The detail drawers used to be fixed to the
// viewport, so their top edge covered SiYuan's tab bar — on Windows that is
// where the window minimize/maximize/close buttons sit. They are now
// positioned against the plugin tab's own content element instead, which
// starts below the tab bar. Mobile keeps the full-screen fixed drawer.

function source(path: string): string {
    return readFileSync(resolve(process.cwd(), path), "utf8");
}

/** Returns the declaration block of a rule whose selector starts as given. */
function ruleBlock(text: string, selector: string): string {
    const start = text.indexOf(selector);
    if (start < 0) {
        return "";
    }
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let index = open; index < text.length; index += 1) {
        const char = text[index];
        if (char === "{") {
            depth += 1;
        } else if (char === "}") {
            depth -= 1;
            if (depth === 0) {
                return text.slice(open + 1, index);
            }
        }
    }
    return "";
}

describe("detail drawers are positioned inside the plugin tab", () => {
    it.each([
        ["src/ui/TaskDetail.svelte", ".task-detail", ".task-detail.is-mobile"],
        ["src/ui/MeetingDetail.svelte", ".meeting-detail", ".meeting-detail.is-mobile"]
    ])("%s: desktop drawer is absolute, mobile stays fixed", (file, base, mobile) => {
        const text = source(file);

        const baseBlock = ruleBlock(text, base + " {");
        expect(baseBlock).toContain("position: absolute");
        expect(baseBlock).toContain("top: 0");
        expect(baseBlock).toContain("right: 0");
        expect(baseBlock).toContain("bottom: 0");

        const mobileBlock = ruleBlock(text, mobile + " {");
        expect(mobileBlock).toContain("position: fixed");
    });

    it("gives the registered tab element its own containing block", () => {
        expect(source("src/index.ts")).toContain('style.position = "relative"');
    });
});
