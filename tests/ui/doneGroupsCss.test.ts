import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom does not compute layout. The done column's three-part expanded layout
// (scroll window + pinned footer) is verified at the source level: the board
// row must be constrained to the viewport, the expanded group must flex to
// fill the column, its cards window must be the scrolling region with a
// minimum height, and the pinned footer must sit at the bottom with a top
// divider and a subtle shadow.
const scss = readFileSync(resolve(process.cwd(), "src/index.scss"), "utf8").replace(/\s+/g, " ");

/** Declaration block of the rule whose selector is exactly `selector`. */
function rule(selector: string): string {
    const normalized = selector.replace(/\s+/g, " ").trim();
    const marker = `${normalized} {`;
    let from = 0;
    for (;;) {
        const start = scss.indexOf(marker, from);
        if (start < 0) {
            return "";
        }
        // Ignore a match that is a suffix of a longer selector (e.g. `.foo`
        // inside `.bar .foo {`): require the match to start a rule or follow
        // a closing brace or a comment.
        const before = scss.slice(0, start).trimEnd();
        if (before === "" || before.endsWith("}") || before.endsWith(",") || before.endsWith("*/")) {
            const open = start + marker.length - 1;
            let depth = 0;
            for (let index = open; index < scss.length; index += 1) {
                if (scss[index] === "{") {
                    depth += 1;
                } else if (scss[index] === "}") {
                    depth -= 1;
                    if (depth === 0) {
                        return scss.slice(open + 1, index);
                    }
                }
            }
            return "";
        }
        from = start + 1;
    }
}

describe("done column grouped layout CSS", () => {
    it("constrains the board grid row to the viewport so a column never stretches the board", () => {
        const columns = rule(".kanban-columns");
        expect(columns).toContain("display: grid");
        expect(columns).toContain("grid-auto-rows: minmax(0, 1fr)");
        expect(columns).toContain("min-height: 0");
        expect(columns).toContain("overflow: auto");
    });

    it("lets the expanded group take the remaining column height", () => {
        const expanded = rule(
            ".kanban-column-body-monthly.is-done-expanded > .task-month-group.is-expanded"
        );
        expect(expanded).toContain("display: flex");
        expect(expanded).toContain("flex: 1 1 0");
        expect(expanded).toContain("flex-direction: column");
        expect(expanded).toContain("min-height: 0");
        const header = rule(
            ".kanban-column-body-monthly.is-done-expanded > .task-month-group.is-expanded > .task-month-header"
        );
        expect(header).toContain("flex: 0 0 auto");
    });

    it("makes the expanded cards window the only scrolling region with a minimum height", () => {
        const windowRule = rule(
            ".kanban-column-body-monthly .task-month-group.is-expanded > .task-month-cards.done-expanded-cards"
        );
        expect(windowRule).toContain("display: flex");
        expect(windowRule).toContain("flex: 1 1 0");
        expect(windowRule).toContain("flex-direction: column");
        expect(windowRule).toContain("min-height: 120px");
        expect(windowRule).toContain("overflow-y: auto");
        const inner = rule(
            ".kanban-column-body-monthly .task-month-cards.done-expanded-cards > .task-month-cards-inner"
        );
        expect(inner).toContain("flex: 0 0 auto");
        expect(inner).toContain("overflow: visible");
    });

    it("pins the footer to the bottom with a top divider, subtle shadow, surface background and compact rows", () => {
        const footer = rule(".done-pinned-footer");
        expect(footer).toContain("display: flex");
        expect(footer).toContain("flex: 0 0 auto");
        expect(footer).toContain("flex-direction: column");
        expect(footer).toContain("gap: 8px");
        expect(footer).toContain("border-top: 1px solid var(--b3-border-color, #d7dae0)");
        expect(footer).toContain("background: var(--b3-theme-surface, #f2f3f5)");
        expect(footer).toContain("box-shadow: 0 -6px 8px -8px rgba(0, 0, 0, 0.28)");
        // 8px rows are compact compared with the 16px normal list gap.
        expect(rule(".kanban-column-body-monthly")).toContain("gap: 16px");
        // Pinned headers keep the plain header look (no stacked-paper edges)
        // and their hidden card containers take no space.
        expect(rule(".done-pinned-footer .task-month-group::before")).toContain("display: none");
        expect(rule(".done-pinned-footer .task-month-group::after")).toContain("display: none");
        expect(rule(".done-pinned-footer .task-month-cards")).toContain("display: none");
    });

    it("styles the load-all entry as a 34px dashed button sharing the month-header hover and focus", () => {
        const entry = rule(".done-load-all");
        expect(entry).toContain("display: flex");
        expect(entry).toContain("width: 100%");
        expect(entry).toContain("height: 34px");
        expect(entry).toContain("border: 1px dashed var(--b3-border-color, #d7dae0)");
        expect(entry).toContain("border-radius: 6px");
        expect(entry).toContain("background: transparent");
        expect(entry).toContain("cursor: pointer");
        const hover = rule(".done-load-all:hover");
        expect(hover).toContain("border-color: var(--daily-todo-accent)");
        expect(hover).toContain("color-mix(in srgb, var(--daily-todo-accent) 8%, var(--b3-theme-background, #fff))");
        const focus = rule(".done-load-all:focus-visible");
        expect(focus).toContain("outline: 2px solid var(--daily-todo-accent)");
        expect(focus).toContain("outline-offset: 2px");
        const more = rule(".done-load-all-more");
        expect(more).toContain("margin-left: auto");
        expect(more).toContain("color: var(--b3-theme-on-surface-light, #6b7280)");
        expect(more).toContain("font-size: 11px");
        // Month names keep ellipsis so pinned headers never overflow narrow columns.
        expect(rule(".task-month-name")).toContain("text-overflow: ellipsis");
        expect(rule(".task-month-name")).toContain("white-space: nowrap");
    });
});
