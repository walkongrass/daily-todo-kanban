import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute layout. Timeline node cards used `width: 100%` with
// the browser default content-box, so padding and borders pushed every card
// 24px wider than its node column and 6px into the next card across the 18px
// gap. The layout constants below are mirrored by the CSS rules asserted here:
// TimelineView measures the scroll container, picks how many nodes fit with
// TIMELINE_NODE_MIN_WIDTH and TIMELINE_NODE_GAP, and subtracts
// TIMELINE_SCROLL_PADDING_X from clientWidth.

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

describe("timeline node cards stay inside their column", () => {
    const timeline = source("src/ui/TimelineView.svelte");

    it("includes padding and borders in the card width via border-box", () => {
        const card = ruleBlock(timeline, ".node-card {");
        expect(card).toContain("box-sizing: border-box");
        expect(card).toContain("width: 100%");
        // Border-box outer height == the previous content-box outer height
        // (84 content + 9/10 padding + 1/1 border = 105).
        expect(card).toContain("height: 105px");
    });

    it("keeps the same-day card outer minimum height under border-box", () => {
        const dayCard = ruleBlock(timeline, ".node-card.day-card {");
        expect(dayCard).toContain("min-height: 95px");
    });

    it("constrains the meeting card button to the node column as well", () => {
        const meeting = source("src/ui/TimelineMeetingItem.svelte");
        const block = ruleBlock(meeting, ".timeline-meeting-item {");
        expect(block).toContain("box-sizing: border-box");
        expect(block).toContain("width: 100%");
    });

    it("matches the layout constants mirrored in the model", () => {
        const scroll = ruleBlock(timeline, ".timeline-scroll {");
        expect(scroll).toContain("padding: 10px 28px");
        const rowInner = ruleBlock(timeline, ".timeline-row-inner {");
        expect(rowInner).toContain("gap: 18px");
        expect(rowInner).toContain("justify-content: space-between");
    });
});

describe("mobile timeline stacks cards vertically without shared rows", () => {
    it("lays each day out as a single column", () => {
        const mobile = source("src/ui/mobile/MobileTimeline.svelte");
        const day = ruleBlock(mobile, ".mobile-timeline-day {");
        expect(day).toContain("flex-direction: column");
        expect(day).not.toContain("grid-template-columns");
    });
});
