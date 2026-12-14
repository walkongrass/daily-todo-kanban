import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute colours. The date labels that split the meeting
// column into days were rendered in the muted text colour and read as too
// faint; they now use the primary text colour, while the meeting count on
// the right stays muted to keep the hierarchy.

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

describe("meeting column date headings are legible", () => {
    it.each([
        [
            "src/ui/MeetingColumn.svelte",
            ".meeting-future-heading",
            ".meeting-future-count"
        ],
        [
            "src/ui/mobile/MobileKanban.svelte",
            ".mobile-meeting-future-heading",
            ".mobile-meeting-future-count"
        ]
    ])("%s: date uses the primary text colour, count stays secondary", (file, heading, count) => {
        const text = source(file);

        const headingBlock = ruleBlock(text, heading + " {");
        // on-background is SiYuan's primary text token; on-surface is dimmer
        // than on-surface-light in dark themes, which would invert the
        // hierarchy between the date and the count.
        expect(headingBlock).toContain("color: var(--b3-theme-on-background, #1f2328)");
        expect(headingBlock).not.toContain("on-surface-light");

        const countBlock = ruleBlock(text, count + " {");
        expect(countBlock).toContain("color: var(--b3-theme-on-surface-light");
    });
});
