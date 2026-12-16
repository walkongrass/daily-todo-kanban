import { render } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("siyuan", () => ({ confirm: vi.fn(), showMessage: vi.fn() }));

import type { LogEntry } from "@/model/logs";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";
import TaskDetail from "@/ui/TaskDetail.svelte";

// Regression: the task detail drawer scrolled as one flex column. The logs
// section (min-height: 0) shrank, its progress notes spilled underneath the
// footer buttons, and the buttons scrolled away with the content. The drawer
// now splits into a scrolling content region and a fixed footer below it, so
// the three action buttons stay pinned to the bottom and never cover content.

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

function task(): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-16",
        end: "2026-12-18",
        status: "doing",
        priority: "1",
        created: "2026-12-16 09:00",
        docId: "doc-1",
        docDate: "2026-12-16",
        logCount: 1,
        marker: " ",
        progress: 40,
        description: "一段足够长的任务描述"
    };
}

function logs(): LogEntry[] {
    return [{ id: "l1", content: "确认结果：不会随客户端数量的增加TPS下降", created: "2026-12-16 12:35" }];
}

describe("task detail footer stays pinned below the scrolling content", () => {
    beforeEach(() => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
        });
    });

    it("renders the scroll region and the footer as siblings of the drawer", () => {
        const { container, getByTestId } = render(TaskDetail, {
            props: {
                task: task(),
                logs: logs(),
                logsLoading: false,
                onClose: vi.fn(),
                onSaveTitle: vi.fn(),
                onSaveDescription: vi.fn(),
                onChangeStatus: vi.fn(),
                onChangeDates: vi.fn(),
                onChangePriority: vi.fn(),
                onChangeProgress: vi.fn(),
                onAddLog: vi.fn(),
                onOpenSource: vi.fn(),
                onDetach: vi.fn(),
                onDelete: vi.fn()
            }
        });

        const panel = container.querySelector(".task-detail") as HTMLElement;
        expect(panel).not.toBeNull();

        const scroll = panel.querySelector(".task-detail-scroll") as HTMLElement;
        const footer = panel.querySelector(".task-detail-actions") as HTMLElement;
        expect(scroll).not.toBeNull();
        expect(footer).not.toBeNull();

        // Both are direct children of the drawer, in that order.
        expect(scroll.parentElement).toBe(panel);
        expect(footer.parentElement).toBe(panel);
        expect(
            scroll.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        // Every piece of task content lives inside the scroller.
        for (const selector of [
            ".task-detail-header",
            ".task-detail-title-group",
            ".task-detail-progress",
            ".task-detail-logs"
        ]) {
            expect(scroll.querySelector(selector)).not.toBeNull();
        }
        expect(scroll.querySelector(".task-detail-actions")).toBeNull();

        // The three action buttons are in the fixed footer, not in the scroller.
        for (const id of ["open-source-button", "detach-button", "delete-button"]) {
            expect(footer.contains(getByTestId(id))).toBe(true);
        }
    });
});

describe("task detail sticky footer CSS", () => {
    const text = source("src/ui/TaskDetail.svelte");
    const drawer = ruleBlock(text, ".task-detail {");
    const scroller = ruleBlock(text, ".task-detail-scroll {");
    const scrollerChildren = ruleBlock(text, ".task-detail-scroll > * {");
    const actions = ruleBlock(text, ".task-detail-actions {");
    const mobileScroller = ruleBlock(text, ".task-detail.is-mobile .task-detail-scroll {");
    const mobileActions = ruleBlock(text, ".task-detail.is-mobile .task-detail-actions {");

    it("drawer is a non-scrolling flex column that clips its children", () => {
        expect(drawer).toContain("display: flex");
        expect(drawer).toContain("flex-direction: column");
        expect(drawer).toContain("overflow: hidden");
        expect(drawer).not.toContain("overflow-y: auto");
    });

    it("tasks scroll inside their own region above the footer", () => {
        expect(scroller).toContain("display: flex");
        expect(scroller).toContain("flex-direction: column");
        expect(scroller).toContain("flex: 1");
        expect(scroller).toContain("min-height: 0");
        expect(scroller).toContain("overflow-y: auto");
        expect(scroller).toContain("gap: 12px");
        expect(scroller).toContain("padding: 16px");
    });

    it("content items never shrink, so nothing spills underneath the footer", () => {
        expect(scrollerChildren).toContain("flex-shrink: 0");
    });

    it("pins the action bar in normal flow below the scroller with a solid background", () => {
        expect(actions).toContain("flex: 0 0 auto");
        expect(actions).toContain("border-top: 1px solid var(--b3-border-color, #d0d0d0)");
        expect(actions).toContain("background: var(--b3-theme-background");
        expect(actions).not.toContain("position: absolute");
        expect(actions).not.toContain("position: sticky");
        expect(actions).not.toContain("position: fixed");
    });

    it("mobile keeps the safe-area padding on the scroller and the footer", () => {
        expect(mobileScroller).toContain("env(safe-area-inset-top)");
        expect(mobileActions).toContain("env(safe-area-inset-bottom)");
    });
});
