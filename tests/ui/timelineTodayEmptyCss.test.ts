import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const desktop = readFileSync(resolve(process.cwd(), "src/ui/TimelineView.svelte"), "utf8");
const mobile = readFileSync(resolve(process.cwd(), "src/ui/mobile/MobileTimeline.svelte"), "utf8");

function styleBlock(source: string): string {
    const index = source.indexOf("<style>");
    return index >= 0 ? source.slice(index) : "";
}

function rule(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(source);
    return match ? match[1] : "";
}

describe("today's empty node CSS (desktop)", () => {
    const css = styleBlock(desktop);

    it("defines the hollow ring dot for today's empty node", () => {
        const body = rule(css, ".node-dot.is-today.is-empty-today");
        expect(body).toContain("width: 10px");
        expect(body).toContain("height: 10px");
        expect(body).toContain("border: 2px solid var(--timeline-today)");
        expect(body).toContain("background: var(--timeline-canvas)");
        expect(body).toContain("0 0 0 3px var(--timeline-canvas)");
        expect(body).toContain("color-mix(in srgb, var(--timeline-today) 16%, transparent)");
    });

    it("defines the light placeholder card: dashed border, compact height, centered muted text, no cursor/hover/shadow", () => {
        const body = rule(css, ".node-card.is-empty-today");
        expect(body).toContain("min-height: 56px");
        expect(body).toContain("border: 1px dashed var(--timeline-hairline)");
        expect(body).toContain("border-radius: 6px");
        expect(body).toContain("cursor: default");
        expect(body).toContain("color: var(--timeline-muted)");
        expect(body).toContain("font-size: 12px");
        expect(body).toContain("font-weight: 500");
        expect(body).toContain("box-shadow: none");
        expect(body).toContain("text-align: center");
        // Removes the normal card's status bar (left 3px solid colour strip) and top dot.
        expect(body).not.toContain("border-left");
        expect(body).not.toContain("3px solid");
        expect(rule(css, ".node-card.is-empty-today::before")).toContain("display: none");
        const hover = rule(css, ".node-card.is-empty-today:hover");
        expect(hover).toContain("transform: none");
        expect(hover).toContain("box-shadow: none");
    });

    it("keeps the flash outline available (is-flash) and the normal today styles intact", () => {
        expect(rule(css, ".node-card.is-flash")).toContain("outline: 2px solid var(--timeline-today)");
        expect(rule(css, ".node-date.is-today")).toContain("color: var(--timeline-today)");
        expect(rule(css, ".node-dot.is-today")).toContain("--dot-color: var(--timeline-today)");
    });
});

describe("today's placeholder CSS (mobile)", () => {
    const css = styleBlock(mobile);

    it("defines the dashed, rounded, centered muted placeholder card", () => {
        const body = rule(css, ".mobile-timeline-today-empty");
        expect(body).toContain("padding: 12px");
        expect(body).toContain("border: 1px dashed var(--b3-border-color, #d7dae0)");
        expect(body).toContain("border-radius: 6px");
        expect(body).toContain("text-align: center");
        expect(body).toContain("font-size: 0.85rem");
        expect(body).toContain("color: var(--b3-theme-on-surface-light, #6b7280)");
        expect(body).toContain("cursor: default");
    });
});
