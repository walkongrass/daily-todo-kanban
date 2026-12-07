import { describe, expect, it } from "vitest";
import {
    addDays, compareDates, coversDate, dailyNoteAttrToDate, dateToDailyNoteAttr,
    formatGoLayout, formatMmDd, isDateStr, isOverdueRange, nowStamp,
    parseDateStr, renderDailyNotePath, todayStr, UnsupportedTemplateError, weekRange
} from "@/model/dates";

describe("formatGoLayout", () => {
    it("formats common Go layout tokens", () => {
        const d = new Date(2026, 11, 7, 9, 5, 3); // 2026-12-07 Monday
        expect(formatGoLayout(d, "2006/01/02")).toBe("2026/12/07");
        expect(formatGoLayout(d, "2006-01-02")).toBe("2026-12-07");
        expect(formatGoLayout(d, "1/2")).toBe("12/7");
        expect(formatGoLayout(d, "Mon Jan 2006")).toBe("Mon Dec 2026");
        expect(formatGoLayout(d, "15:04:05")).toBe("09:05:03");
    });
});

describe("renderDailyNotePath", () => {
    it("renders the default template", () => {
        expect(renderDailyNotePath('/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}', "2026-12-07"))
            .toBe("/daily note/2026/12/2026-12-07");
    });
    it("handles literal text and multiple expressions", () => {
        expect(renderDailyNotePath('/日记/{{now | date "2006"}}/{{now | date "01"}}/{{now | date "02"}}', "2026-12-07"))
            .toBe("/日记/2026/12/07");
    });
    it("normalizes missing leading slash and trailing slash", () => {
        expect(renderDailyNotePath('daily/{{now | date "2006-01-02"}}/', "2026-12-07"))
            .toBe("/daily/2026-12-07");
    });
    it("throws on unsupported expressions", () => {
        expect(() => renderDailyNotePath('/daily/{{now | WeekdayCN}}', "2026-12-07"))
            .toThrow(UnsupportedTemplateError);
        expect(() => renderDailyNotePath('/daily/{{now | date_modify "24h"}}', "2026-12-07"))
            .toThrow(UnsupportedTemplateError);
    });
});

describe("date helpers", () => {
    it("identifies valid date strings", () => {
        expect(isDateStr("2026-12-07")).toBe(true);
        expect(isDateStr("2026-13-07")).toBe(false);
        expect(isDateStr("2026-2-7")).toBe(false);
    });
    it("adds and compares dates", () => {
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
        expect(compareDates("2026-12-07", "2026-12-08")).toBeLessThan(0);
    });
    it("computes Monday-Sunday week range", () => {
        expect(weekRange("2026-12-07")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
        expect(weekRange("2026-12-13")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    });
    it("checks range coverage and overdue", () => {
        expect(coversDate("2026-12-05", "2026-12-08", "2026-12-07")).toBe(true);
        expect(coversDate("2026-12-05", "", "2026-12-05")).toBe(true);
        expect(coversDate("2026-12-05", "", "2026-12-06")).toBe(false);
        expect(isOverdueRange("2026-12-05", "2026-12-06", "2026-12-07")).toBe(true);
        expect(isOverdueRange("2026-12-05", "", "2026-12-07")).toBe(true);
        expect(isOverdueRange("2026-12-07", "2026-12-08", "2026-12-07")).toBe(false);
    });
    it("formats display and daily-note attrs", () => {
        expect(formatMmDd("2026-12-07")).toBe("12-07");
        expect(dailyNoteAttrToDate("custom-dailynote-20261207", "20261207")).toBe("2026-12-07");
        expect(dailyNoteAttrToDate("custom-dailynote-20261207", "")).toBeNull();
        expect(dateToDailyNoteAttr("2026-12-07")).toEqual({
            name: "custom-dailynote-20261207", value: "20261207"
        });
        expect(nowStamp(new Date(2026, 11, 7, 9, 5))).toBe("2026-12-07 09:05");
        expect(parseDateStr("2026-12-07").getDate()).toBe(7);
    });
});
