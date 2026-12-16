import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute layout or colours. The "历史会议" entry was a loud
// blue bold text link; it is now a quiet outlined pill that shares the
// 「全部展示 ▾」 column-view tokens on desktop and grows into a 28px touch
// target pill on mobile (three layouts share one rule per component).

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

describe("desktop history entry pill", () => {
    const column = source("src/ui/MeetingColumn.svelte");
    const pill = ruleBlock(column, ".meeting-history-entry {");
    const hover = ruleBlock(column, ".meeting-history-entry:hover");
    const focus = ruleBlock(column, ".meeting-history-entry:focus-visible");

    it("aligns with the column view button: outlined, 4px radius, 12px/18px, secondary text", () => {
        expect(pill).toContain("display: inline-flex");
        expect(pill).toContain("align-items: center");
        expect(pill).toContain("gap: 4px");
        expect(pill).toContain("margin-left: auto");
        expect(pill).toContain("padding: 2px 8px 2px 6px");
        expect(pill).toContain("border: 1px solid var(--b3-border-color, #d0d0d0)");
        expect(pill).toContain("border-radius: 4px");
        expect(pill).toContain("background: transparent");
        expect(pill).toContain("color: var(--b3-theme-on-surface, #5f6368)");
        expect(pill).toContain("font-size: 12px");
        expect(pill).toContain("line-height: 18px");
        expect(pill).toContain("font-weight: 400");
        expect(pill).toContain("cursor: pointer");
        expect(pill).toContain("white-space: nowrap");
    });

    it("drops the old loud blue bold link look", () => {
        expect(pill).not.toContain("--b3-theme-primary");
        expect(pill).not.toContain("font-weight: 600");
    });

    it("has hover and focus-visible states on the SiYuan tokens", () => {
        expect(hover).toContain("background: var(--b3-list-hover");
        expect(hover).toContain("color: var(--b3-theme-on-background, #1f2328)");
        expect(focus).toContain("outline: 2px solid var(--b3-theme-primary)");
        expect(focus).toContain("outline-offset: 1px");
    });
});

describe("mobile history entry pills", () => {
    const targets = [
        ["src/ui/mobile/MobileKanban.svelte", ".mobile-history-entry"],
        ["src/ui/mobile/MobileTimeline.svelte", ".mobile-history-entry"]
    ] as const;

    it.each(targets)(
        "%s: 28px touch pill with 6px radius and the same border/text tokens",
        (file, selector) => {
            const pill = ruleBlock(source(file), selector + " {");
            expect(pill).toContain("display: inline-flex");
            expect(pill).toContain("align-items: center");
            expect(pill).toContain("gap: 4px");
            // Border-box keeps the 28px min-height the full touch target
            // (18px line + 2x4px padding + 2x1px border).
            expect(pill).toContain("box-sizing: border-box");
            expect(pill).toContain("min-height: 28px");
            expect(pill).toContain("padding: 4px 10px 4px 8px");
            expect(pill).toContain("border: 1px solid var(--b3-border-color, #d0d0d0)");
            expect(pill).toContain("border-radius: 6px");
            expect(pill).toContain("background: transparent");
            expect(pill).toContain("color: var(--b3-theme-on-surface, #5f6368)");
            expect(pill).toContain("font-size: 12px");
            expect(pill).toContain("line-height: 18px");
            expect(pill).toContain("font-weight: 500");
            expect(pill).toContain("cursor: pointer");
            expect(pill).toContain("white-space: nowrap");
            expect(pill).not.toContain("--b3-theme-primary");
        }
    );

    it.each(targets)(
        "%s: hover/active/focus-visible states adapt to light and dark themes",
        (file, selector) => {
            const text = source(file);
            const hover = ruleBlock(text, selector + ":hover");
            expect(hover).toContain("background: var(--b3-list-hover");
            expect(hover).toContain("color: var(--b3-theme-on-background, #1f2328)");
            expect(ruleBlock(text, selector + ":active")).toContain(
                "background: var(--b3-list-hover"
            );
            const focus = ruleBlock(text, selector + ":focus-visible");
            expect(focus).toContain("outline: 2px solid var(--b3-theme-primary)");
            expect(focus).toContain("outline-offset: 1px");
        }
    );

    it("keeps the timeline entry row right-aligned above the day groups", () => {
        const timeline = source("src/ui/mobile/MobileTimeline.svelte");
        const row = ruleBlock(timeline, ".mobile-timeline-history-row {");
        expect(row).toContain("display: flex");
        expect(row).toContain("justify-content: flex-end");
    });
});

describe("shared history icon", () => {
    it("renders a 12px decorative stroke icon with the design's three paths", () => {
        const icon = source("src/ui/HistoryIcon.svelte");
        expect(icon).toContain('viewBox="0 0 24 24"');
        expect(icon).toContain('aria-hidden="true"');
        expect(icon).toContain("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8");
        expect(icon).toContain("M3 3v5h5");
        expect(icon).toContain("M12 7v5l4 2");
        const block = ruleBlock(icon, ".history-icon {");
        expect(block).toContain("width: 12px");
        expect(block).toContain("height: 12px");
    });
});
