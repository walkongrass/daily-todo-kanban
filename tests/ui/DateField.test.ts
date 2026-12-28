import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import DateField from "@/ui/DateField.svelte";

const ZH = JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")) as Record<string, string>;
const EN = JSON.parse(readFileSync("i18n/en_US.json", "utf8")) as Record<string, string>;

beforeEach(() => {
    setMessages(ZH, "zh-CN");
});

function renderField(overrides: Record<string, unknown> = {}) {
    const onchange = vi.fn();
    const result = render(DateField, {
        props: {
            value: "2026-12-07",
            testid: "date-field",
            onchange,
            today: "2026-12-07",
            ...overrides
        }
    });
    return { ...result, onchange };
}

describe("DateField rendering and contract (AC-69-2)", () => {
    it("renders a readonly text input with the original testid and value", () => {
        const { getByTestId } = renderField();
        const input = getByTestId("date-field") as HTMLInputElement;
        expect(input.tagName).toBe("INPUT");
        expect(input.getAttribute("type")).toBe("text");
        expect(input.readOnly).toBe(true);
        expect(input.value).toBe("2026-12-07");
        expect(input.getAttribute("aria-haspopup")).toBe("dialog");
        expect(input.getAttribute("aria-expanded")).toBe("false");
        expect(getByTestId("date-field-btn")).toBeTruthy();
        expect(getByTestId("date-field-btn").getAttribute("aria-label")).toBe("打开日历");
    });

    it("shows the placeholder and empty value when unset", () => {
        const { getByTestId } = renderField({ value: "" });
        const input = getByTestId("date-field") as HTMLInputElement;
        expect(input.value).toBe("");
        expect(input.getAttribute("placeholder")).toBe("选择日期");
    });

    it("keeps the change contract for external value changes and ignores invalid ones", async () => {
        const { getByTestId, onchange } = renderField();
        const input = getByTestId("date-field") as HTMLInputElement;
        await fireEvent.change(input, { target: { value: "2026-12-09" } });
        expect(onchange).toHaveBeenCalledTimes(1);
        expect(input.value).toBe("2026-12-09");

        await fireEvent.change(input, { target: { value: "not-a-date" } });
        expect(onchange).toHaveBeenCalledTimes(1);
        expect(input.value).toBe("2026-12-07");
    });

    it("accepts an empty value only when clearable", async () => {
        const plain = renderField();
        await fireEvent.change(plain.getByTestId("date-field"), { target: { value: "" } });
        expect(plain.onchange).not.toHaveBeenCalled();
        expect((plain.getByTestId("date-field") as HTMLInputElement).value).toBe("2026-12-07");
        plain.unmount();

        const clearable = renderField({ clearable: true });
        await fireEvent.change(clearable.getByTestId("date-field"), { target: { value: "" } });
        expect(clearable.onchange).toHaveBeenCalledTimes(1);
    });
});

describe("DateField opening and closing (AC-69-3)", () => {
    it("opens from the input, the button, Enter, Space and ArrowDown", async () => {
        const { getByTestId, queryByTestId } = renderField();
        expect(queryByTestId("cal-popover")).toBeNull();

        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-popover")).toBeTruthy();
        expect(getByTestId("date-field").getAttribute("aria-expanded")).toBe("true");
        await fireEvent.click(getByTestId("date-field-btn"));
        expect(queryByTestId("cal-popover")).toBeNull();

        await fireEvent.keyDown(getByTestId("date-field"), { key: "Enter" });
        expect(getByTestId("cal-popover")).toBeTruthy();
        await fireEvent.keyDown(getByTestId("cal-popover"), { key: "Escape" });
        expect(queryByTestId("cal-popover")).toBeNull();

        await fireEvent.keyDown(getByTestId("date-field"), { key: " " });
        expect(getByTestId("cal-popover")).toBeTruthy();
        await fireEvent.click(getByTestId("date-field-btn"));
        expect(queryByTestId("cal-popover")).toBeNull();

        await fireEvent.keyDown(getByTestId("date-field"), { key: "ArrowDown" });
        expect(getByTestId("cal-popover")).toBeTruthy();
    });

    it("closes on Escape without changing the value and returns focus to the input", async () => {
        const { getByTestId, queryByTestId, onchange } = renderField();
        await fireEvent.click(getByTestId("date-field"));
        await fireEvent.keyDown(getByTestId("cal-popover"), { key: "Escape" });
        expect(queryByTestId("cal-popover")).toBeNull();
        expect(onchange).not.toHaveBeenCalled();
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("date-field")));
    });

    it("closes when clicking outside the popover", async () => {
        const { getByTestId, queryByTestId } = renderField();
        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-popover")).toBeTruthy();
        await fireEvent.mouseDown(document.body);
        expect(queryByTestId("cal-popover")).toBeNull();
    });

    it("selects a day, fires change, closes and returns focus to the input", async () => {
        const { getByTestId, queryByTestId, onchange } = renderField();
        await fireEvent.click(getByTestId("date-field"));
        await fireEvent.click(getByTestId("cal-day-2026-12-10"));
        expect(onchange).toHaveBeenCalledTimes(1);
        expect((getByTestId("date-field") as HTMLInputElement).value).toBe("2026-12-10");
        expect(queryByTestId("cal-popover")).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("date-field")));
    });

    it("keeps every popover button type=button so a surrounding form is never submitted", async () => {
        const onSubmit = vi.fn((event: Event) => event.preventDefault());
        const { container, getByTestId } = renderField();
        const form = document.createElement("form");
        form.addEventListener("submit", onSubmit);
        container.appendChild(form);
        form.appendChild(getByTestId("date-field").parentElement as HTMLElement);
        await fireEvent.click(getByTestId("date-field"));
        for (const button of Array.from(document.querySelectorAll(".cal-popover button"))) {
            expect(button.getAttribute("type"), button.outerHTML).toBe("button");
        }
        await fireEvent.click(getByTestId("cal-day-2026-12-10"));
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("keeps only one popover open when another field opens", async () => {
        const first = renderField({ testid: "field-a" });
        const second = renderField({ testid: "field-b" });
        await fireEvent.click(first.getByTestId("field-a"));
        expect(first.queryByTestId("cal-popover")).toBeTruthy();
        expect(document.querySelectorAll('[data-testid="cal-popover"]')).toHaveLength(1);
        await fireEvent.click(second.getByTestId("field-b"));
        const popovers = document.querySelectorAll('[data-testid="cal-popover"]');
        expect(popovers).toHaveLength(1);
        expect(popovers[0].querySelector('[data-testid="cal-title"]')?.textContent).toBe("2026年12月");
        expect(second.getByTestId("cal-popover")).toBeTruthy();
        first.unmount();
        second.unmount();
    });
});

describe("DateField header, today, clear and month navigation (AC-69-4)", () => {
    it("shows a Monday-first weekday header", async () => {
        const { getByTestId } = renderField();
        await fireEvent.click(getByTestId("date-field"));
        const labels = Array.from(document.querySelectorAll(".cal-weekday")).map(
            (el) => el.textContent?.trim()
        );
        expect(labels).toEqual(["周一", "周二", "周三", "周四", "周五", "周六", "周日"]);
    });

    it("titles the month in the current locale and navigates across years", async () => {
        const { getByTestId, rerender } = renderField();
        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-title").textContent).toBe("2026年12月");
        await fireEvent.click(getByTestId("cal-next"));
        expect(getByTestId("cal-title").textContent).toBe("2027年1月");
        expect(getByTestId("cal-day-2027-01-01")).toBeTruthy();
        await fireEvent.click(getByTestId("cal-prev"));
        expect(getByTestId("cal-title").textContent).toBe("2026年12月");

        await rerender({ value: "2026-12-07", testid: "date-field", today: "2026-12-07" });
        setMessages(EN, "en-US");
        await fireEvent.click(getByTestId("cal-next"));
        expect(getByTestId("cal-title").textContent).toBe("January 2027");
    });

    it("selects today from the Today button", async () => {
        const { getByTestId, onchange } = renderField({ value: "2026-12-20" });
        await fireEvent.click(getByTestId("date-field"));
        await fireEvent.click(getByTestId("cal-today"));
        expect(onchange).toHaveBeenCalledTimes(1);
        expect((getByTestId("date-field") as HTMLInputElement).value).toBe("2026-12-07");
    });

    it("shows Clear only for clearable fields and clears to an empty value", async () => {
        const plain = renderField();
        await fireEvent.click(plain.getByTestId("date-field"));
        expect(plain.queryByTestId("cal-clear")).toBeNull();
        plain.unmount();

        const clearable = renderField({ clearable: true });
        await fireEvent.click(clearable.getByTestId("date-field"));
        await fireEvent.click(clearable.getByTestId("cal-clear"));
        expect(clearable.onchange).toHaveBeenCalledTimes(1);
        expect((clearable.getByTestId("date-field") as HTMLInputElement).value).toBe("");
        expect(clearable.queryByTestId("cal-popover")).toBeNull();
    });
});

describe("DateField holiday and weekend marking (AC-69-5..11)", () => {
    it("marks plain weekends and workdays", async () => {
        const { getByTestId } = renderField({ value: "2026-12-05" });
        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-day-2026-12-05").getAttribute("data-kind")).toBe("weekend");
        expect(getByTestId("cal-day-2026-12-05").classList.contains("is-saturday")).toBe(true);
        expect(getByTestId("cal-day-2026-12-06").getAttribute("data-kind")).toBe("weekend");
        expect(getByTestId("cal-day-2026-12-06").classList.contains("is-sunday")).toBe(true);
        expect(getByTestId("cal-day-2026-12-07").getAttribute("data-kind")).toBe("workday");
    });

    it("marks every 2026 holiday with the off badge and short festival name", async () => {
        const { getByTestId } = renderField({ value: "2026-10-01" });
        await fireEvent.click(getByTestId("date-field"));
        const day = getByTestId("cal-day-2026-10-01");
        expect(day.getAttribute("data-kind")).toBe("holiday");
        expect(day.querySelector(".cal-badge-off")?.textContent).toBe("休");
        expect(day.querySelector(".cal-festival")?.textContent).toBe("国庆");
        const expected: Array<[string, string]> = [
            ["2026-10-01", "国庆"],
            ["2026-10-02", "国庆"],
            ["2026-10-03", "国庆"],
            ["2026-10-04", "国庆"],
            ["2026-10-05", "国庆"],
            ["2026-10-06", "国庆"],
            ["2026-10-07", "国庆"]
        ];
        for (const [date, name] of expected) {
            const el = getByTestId(`cal-day-${date}`);
            expect(el.getAttribute("data-kind"), date).toBe("holiday");
            expect(el.querySelector(".cal-festival")?.textContent, date).toBe(name);
        }
        // Other months: the data model carries the same labels (covered in holidays.test.ts);
        // navigate the popover to verify the rendering for one more festival.
        await fireEvent.click(getByTestId("cal-prev"));
        expect(getByTestId("cal-title").textContent).toBe("2026年9月");
        expect(getByTestId("cal-day-2026-09-25").querySelector(".cal-festival")?.textContent).toBe("中秋");
        expect(getByTestId("cal-day-2026-09-20").getAttribute("data-kind")).toBe("makeup");
    });

    it("marks 2026 make-up workdays with the work badge and no off badge", async () => {
        const { getByTestId } = renderField({ value: "2026-02-14" });
        await fireEvent.click(getByTestId("date-field"));
        const day = getByTestId("cal-day-2026-02-14");
        expect(day.getAttribute("data-kind")).toBe("makeup");
        expect(day.querySelector(".cal-badge-work")?.textContent).toBe("班");
        expect(day.querySelector(".cal-badge-off")).toBeNull();
        expect(getByTestId("cal-day-2026-02-28").getAttribute("data-kind")).toBe("makeup");
        expect(getByTestId("cal-day-2026-02-15").getAttribute("data-kind")).toBe("holiday");
        expect(getByTestId("cal-day-2026-02-15").querySelector(".cal-festival")?.textContent).toBe("春节");
        expect(getByTestId("cal-day-2026-02-23").getAttribute("data-kind")).toBe("holiday");
        expect(getByTestId("cal-day-2026-02-24").getAttribute("data-kind")).toBe("workday");
    });

    it("shows the legend when no day is hovered and the foot info on hover/focus", async () => {
        const { getByTestId } = renderField({ value: "2026-10-01" });
        await fireEvent.click(getByTestId("date-field"));
        const foot = getByTestId("cal-foot");
        expect(foot.textContent).toContain("法定节假日");
        expect(foot.textContent).toContain("调休上班");

        await fireEvent.mouseEnter(getByTestId("cal-day-2026-10-01"));
        expect(foot.textContent).toContain("2026年10月1日 周四 · 国庆节（休）");
        await fireEvent.mouseEnter(getByTestId("cal-day-2026-10-10"));
        expect(foot.textContent).toContain("2026年10月10日 周六 · 调休上班（班）");
        await fireEvent.mouseEnter(getByTestId("cal-day-2026-10-17"));
        expect(foot.textContent).toContain("2026年10月17日 周六 · 周末");
        await fireEvent.mouseLeave(getByTestId("cal-day-2026-10-17"));
        expect(foot.textContent).toContain("法定节假日");

        expect(getByTestId("cal-day-2026-10-01").getAttribute("aria-label")).toContain("国庆节");
        expect(getByTestId("cal-day-2026-10-01").getAttribute("aria-label")).toContain("休");
        expect(getByTestId("cal-day-2026-10-10").getAttribute("aria-label")).toContain("班");
    });

    it("marks 2027 and 2025 holidays and make-up days", async () => {
        const first = renderField({ value: "2027-01-31" });
        await fireEvent.click(first.getByTestId("date-field"));
        expect(first.getByTestId("cal-day-2027-01-31").getAttribute("data-kind")).toBe("makeup");
        expect(first.getByTestId("cal-day-2027-01-01").getAttribute("data-kind")).toBe("holiday");
        await fireEvent.click(first.getByTestId("cal-prev"));
        expect(first.getByTestId("cal-day-2026-12-31").getAttribute("data-kind")).toBe("workday");
        first.unmount();

        const second = renderField({ value: "2025-10-06" });
        await fireEvent.click(second.getByTestId("date-field"));
        expect(second.getByTestId("cal-day-2025-10-06").getAttribute("data-kind")).toBe("holiday");
        expect(second.getByTestId("cal-day-2025-10-06").querySelector(".cal-festival")?.textContent).toBe("中秋");
        expect(second.getByTestId("cal-day-2025-10-01").querySelector(".cal-festival")?.textContent).toBe("国庆");
        second.unmount();
    });

    it("degrades to weekend-only marking for unknown years", async () => {
        const { getByTestId } = renderField({ value: "2028-01-01" });
        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-day-2028-01-01").getAttribute("data-kind")).toBe("weekend");
        expect(getByTestId("cal-day-2028-01-03").getAttribute("data-kind")).toBe("workday");
        expect(document.querySelector(".cal-badge")).toBeNull();
        expect(getByTestId("cal-foot").textContent?.trim()).toBe("");
    });

    it("renders English labels with no Chinese text left in the popover", async () => {
        setMessages(EN, "en-US");
        const { getByTestId } = renderField({ value: "2026-10-01" });
        await fireEvent.click(getByTestId("date-field"));
        expect(getByTestId("cal-title").textContent).toBe("October 2026");
        expect(getByTestId("cal-day-2026-10-01").querySelector(".cal-badge-off")?.textContent).toBe("Off");
        expect(getByTestId("cal-day-2026-10-01").querySelector(".cal-festival")?.textContent).toBe("National");
        expect(getByTestId("cal-day-2026-10-10").querySelector(".cal-badge-work")?.textContent).toBe("Work");
        const text = getByTestId("cal-popover").textContent ?? "";
        expect(/[\u4e00-\u9fff]/.test(text)).toBe(false);
    });
});

describe("DateField keyboard and min constraint (AC-69-12, AC-69-16)", () => {
    it("moves focus with arrows, PageUp/PageDown and Home/End, and selects with Enter", async () => {
        const { getByTestId, onchange } = renderField({ value: "2026-12-09" });
        await fireEvent.click(getByTestId("date-field"));
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-09")));

        await fireEvent.keyDown(getByTestId("cal-day-2026-12-09"), { key: "ArrowRight" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-10")));
        await fireEvent.keyDown(getByTestId("cal-day-2026-12-10"), { key: "ArrowLeft" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-09")));
        await fireEvent.keyDown(getByTestId("cal-day-2026-12-09"), { key: "ArrowDown" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-16")));
        await fireEvent.keyDown(getByTestId("cal-day-2026-12-16"), { key: "ArrowUp" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-09")));

        await fireEvent.keyDown(getByTestId("cal-day-2026-12-09"), { key: "Home" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-07")));
        await fireEvent.keyDown(getByTestId("cal-day-2026-12-07"), { key: "End" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-13")));

        await fireEvent.keyDown(getByTestId("cal-day-2026-12-13"), { key: "PageDown" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2027-01-13")));
        await fireEvent.keyDown(getByTestId("cal-day-2027-01-13"), { key: "PageUp" });
        await waitFor(() => expect(document.activeElement).toBe(getByTestId("cal-day-2026-12-13")));

        await fireEvent.keyDown(getByTestId("cal-day-2026-12-13"), { key: "Enter" });
        expect(onchange).toHaveBeenCalledTimes(1);
        expect((getByTestId("date-field") as HTMLInputElement).value).toBe("2026-12-13");
    });

    it("disables days before min, disables Today when min is later, and disables the previous month when fully before min", async () => {
        const { getByTestId, onchange, unmount } = renderField({
            value: "2026-12-10",
            min: "2026-12-10",
            today: "2026-12-07"
        });
        await fireEvent.click(getByTestId("date-field"));
        expect((getByTestId("cal-day-2026-12-09") as HTMLButtonElement).disabled).toBe(true);
        expect(getByTestId("cal-day-2026-12-09").classList.contains("is-disabled")).toBe(true);
        expect((getByTestId("cal-day-2026-12-10") as HTMLButtonElement).disabled).toBe(false);
        expect((getByTestId("cal-today") as HTMLButtonElement).disabled).toBe(true);
        expect((getByTestId("cal-prev") as HTMLButtonElement).disabled).toBe(true);

        await fireEvent.click(getByTestId("cal-day-2026-12-09"));
        expect(onchange).not.toHaveBeenCalled();

        // Now min in the following month: the whole current month is before min.
        unmount();
        const second = renderField({ value: "2027-01-05", min: "2027-01-05", today: "2026-12-07" });
        await fireEvent.click(second.getByTestId("date-field"));
        expect((second.getByTestId("cal-prev") as HTMLButtonElement).disabled).toBe(true);
        expect((second.getByTestId("cal-today") as HTMLButtonElement).disabled).toBe(true);
        second.unmount();
    });
});
