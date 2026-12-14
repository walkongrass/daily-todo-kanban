import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import ColumnViewMenu from "@/ui/ColumnViewMenu.svelte";

beforeEach(() => {
    setMessages({
        columnViewAll: "全部展示",
        columnViewPriority: "按优先级",
        columnViewStart: "按开始日期",
        columnViewDue: "按到期日期",
        columnViewAria: "显示方式"
    });
});

async function openMenu(props: { mode: "flat" | "priority" | "start" | "due"; onChange: (mode: string) => void }) {
    const result = render(ColumnViewMenu, { props: props as never });
    const button = result.getByTestId("column-view-button");
    await fireEvent.click(button);
    await tick();
    return { ...result, button };
}

describe("ColumnViewMenu", () => {
    it("shows the current mode on a collapsed popup button", () => {
        const { getByTestId } = render(ColumnViewMenu, {
            props: { mode: "priority", onChange: vi.fn() }
        });
        const button = getByTestId("column-view-button");
        expect(button.textContent).toContain("按优先级");
        expect(button.getAttribute("aria-haspopup")).toBe("menu");
        expect(button.getAttribute("aria-expanded")).toBe("false");
        expect(button.getAttribute("aria-label")).toBe("显示方式");
    });

    it("opens a single-select menu and reports the chosen mode", async () => {
        const onChange = vi.fn();
        const { getByTestId, button } = await openMenu({ mode: "flat", onChange });
        expect(button.getAttribute("aria-expanded")).toBe("true");

        const current = getByTestId("column-view-flat");
        expect(current.getAttribute("aria-checked")).toBe("true");
        expect(getByTestId("column-view-due").getAttribute("aria-checked")).toBe("false");

        await fireEvent.click(getByTestId("column-view-priority"));
        expect(onChange).toHaveBeenCalledWith("priority");
        expect(button.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes on Escape and returns focus to the button", async () => {
        const { getByTestId, button } = await openMenu({ mode: "flat", onChange: vi.fn() });
        await fireEvent.keyDown(getByTestId("column-view-menu"), { key: "Escape" });
        await tick();
        expect(button.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(button);
    });

    it("closes when clicking outside", async () => {
        const { getByTestId, button } = await openMenu({ mode: "flat", onChange: vi.fn() });
        await fireEvent.pointerDown(document.body);
        await tick();
        expect(button.getAttribute("aria-expanded")).toBe("false");
    });

    it("moves focus through items with arrow keys", async () => {
        const { getByTestId } = await openMenu({ mode: "flat", onChange: vi.fn() });
        const menu = getByTestId("column-view-menu");
        const items = [
            getByTestId("column-view-flat"),
            getByTestId("column-view-priority"),
            getByTestId("column-view-start"),
            getByTestId("column-view-due")
        ];
        expect(document.activeElement).toBe(items[0]);
        await fireEvent.keyDown(menu, { key: "ArrowDown" });
        expect(document.activeElement).toBe(items[1]);
        await fireEvent.keyDown(menu, { key: "ArrowUp" });
        expect(document.activeElement).toBe(items[0]);
    });
});
