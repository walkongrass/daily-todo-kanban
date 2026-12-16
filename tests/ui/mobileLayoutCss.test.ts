import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute layout, so the full-screen mobile rules are checked
// at the source level. Regression: TaskDetail/MeetingDetail used 100vw with
// content-box and 16px side padding, pushing the fixed drawer 32px left.

function source(path: string): string {
    return readFileSync(resolve(process.cwd(), path), "utf8");
}

/** Returns the declaration block of the first rule with `selector`. */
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

describe("mobile full-screen rules include padding in their width", () => {
    it.each([
        ["src/ui/TaskDetail.svelte", ".task-detail.is-mobile"],
        ["src/ui/MeetingDetail.svelte", ".meeting-detail.is-mobile"],
        ["src/ui/MobileMoveSheet.svelte", ".mobile-sheet-panel"],
        ["src/ui/CreateTaskDialog.svelte", ".task-dialog-backdrop.is-mobile .task-dialog"],
        ["src/ui/ExportDialog.svelte", ".export-dialog-backdrop.is-mobile .export-dialog"],
        ["src/ui/MeetingHistoryPanel.svelte", ".meeting-history-panel.is-mobile"]
    ])("%s → %s", (file, selector) => {
        expect(ruleBlock(source(file), selector)).toContain("box-sizing: border-box");
    });
});
