import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { addDays } from "@/model/dates";
import {
    getDayInfo,
    hasHolidayData,
    HOLIDAY_YEARS,
    holidayNameKey,
    holidayOf,
    isMakeupDay
} from "@/model/holidays";

function expand(from: string, to: string): string[] {
    const out: string[] = [];
    let cursor = from;
    for (;;) {
        out.push(cursor);
        if (cursor === to) {
            break;
        }
        cursor = addDays(cursor, 1);
    }
    return out;
}

function loadLocale(fileName: string): Record<string, string> {
    return JSON.parse(readFileSync(resolve(process.cwd(), "i18n", fileName), "utf8")) as Record<
        string,
        string
    >;
}

const HOLIDAY_2025 = {
    newYear: expand("2025-01-01", "2025-01-01"),
    springFestival: expand("2025-01-28", "2025-02-04"),
    qingming: expand("2025-04-04", "2025-04-06"),
    laborDay: expand("2025-05-01", "2025-05-05"),
    dragonBoat: expand("2025-05-31", "2025-06-02"),
    nationalDay: expand("2025-10-01", "2025-10-08")
};
const MAKEUP_2025 = ["2025-01-26", "2025-02-08", "2025-04-27", "2025-09-28", "2025-10-11"];

const HOLIDAY_2026 = {
    newYear: expand("2026-01-01", "2026-01-03"),
    springFestival: expand("2026-02-15", "2026-02-23"),
    qingming: expand("2026-04-04", "2026-04-06"),
    laborDay: expand("2026-05-01", "2026-05-05"),
    dragonBoat: expand("2026-06-19", "2026-06-21"),
    midAutumn: expand("2026-09-25", "2026-09-27"),
    nationalDay: expand("2026-10-01", "2026-10-07")
};
const MAKEUP_2026 = [
    "2026-01-04",
    "2026-02-14",
    "2026-02-28",
    "2026-05-09",
    "2026-09-20",
    "2026-10-10"
];

const HOLIDAY_2027 = {
    newYear: expand("2027-01-01", "2027-01-03"),
    springFestival: expand("2027-02-05", "2027-02-13"),
    qingming: expand("2027-04-03", "2027-04-05"),
    laborDay: expand("2027-05-01", "2027-05-05"),
    dragonBoat: expand("2027-06-09", "2027-06-09"),
    midAutumn: expand("2027-09-15", "2027-09-15"),
    nationalDay: expand("2027-10-01", "2027-10-07")
};
const MAKEUP_2027 = ["2027-01-31", "2027-02-14", "2027-05-08", "2027-09-26", "2027-10-09"];

function allHolidayDates(groups: Record<string, string[]>): string[] {
    return Object.values(groups).flat();
}

describe("holiday data self-consistency (AC-69-10)", () => {
    it("covers 2025, 2026 and 2027 only", () => {
        expect([...HOLIDAY_YEARS]).toEqual([2025, 2026, 2027]);
        expect(hasHolidayData(2025)).toBe(true);
        expect(hasHolidayData(2026)).toBe(true);
        expect(hasHolidayData(2027)).toBe(true);
        expect(hasHolidayData(2024)).toBe(false);
        expect(hasHolidayData(2028)).toBe(false);
    });

    it("has the official day counts for each year", () => {
        expect(allHolidayDates(HOLIDAY_2025)).toHaveLength(28);
        expect(MAKEUP_2025).toHaveLength(5);
        expect(allHolidayDates(HOLIDAY_2026)).toHaveLength(33);
        expect(MAKEUP_2026).toHaveLength(6);
        expect(allHolidayDates(HOLIDAY_2027)).toHaveLength(29);
        expect(MAKEUP_2027).toHaveLength(5);
    });

    it("has no overlapping holidays and no duplicate makeup days", () => {
        for (const [holidays, makeup] of [
            [allHolidayDates(HOLIDAY_2025), MAKEUP_2025],
            [allHolidayDates(HOLIDAY_2026), MAKEUP_2026],
            [allHolidayDates(HOLIDAY_2027), MAKEUP_2027]
        ] as Array<[string[], string[]]>) {
            expect(new Set(holidays).size).toBe(holidays.length);
            expect(new Set(makeup).size).toBe(makeup.length);
            for (const day of makeup) {
                expect(holidays).not.toContain(day);
            }
        }
    });

    it("puts every makeup day on a Saturday or Sunday", () => {
        for (const day of [...MAKEUP_2025, ...MAKEUP_2026, ...MAKEUP_2027]) {
            const weekday = new Date(
                Number(day.slice(0, 4)),
                Number(day.slice(5, 7)) - 1,
                Number(day.slice(8, 10))
            ).getDay();
            expect([0, 6], day).toContain(weekday);
            expect(getDayInfo(day).kind, day).toBe("makeup");
            expect(isMakeupDay(day), day).toBe(true);
        }
    });

    it("matches every holiday date and festival key for 2025, 2026 and 2027", () => {
        const tables: Array<[Record<string, string[]>, string[], Partial<Record<string, string>>]> = [
            [HOLIDAY_2025, MAKEUP_2025, { "2025-10-06": "midAutumn" }],
            [HOLIDAY_2026, MAKEUP_2026, {}],
            [HOLIDAY_2027, MAKEUP_2027, {}]
        ];
        for (const [groups, makeup, overrides] of tables) {
            for (const [key, dates] of Object.entries(groups)) {
                for (const day of dates) {
                    const info = getDayInfo(day);
                    expect(info.kind, day).toBe("holiday");
                    expect(info.holiday, day).toBe(overrides[day] ?? key);
                }
            }
            for (const day of makeup) {
                expect(getDayInfo(day).kind, day).toBe("makeup");
                expect(getDayInfo(day).holiday, day).toBeUndefined();
            }
        }
    });

    it("keeps the 2025 National Day / Mid-Autumn split", () => {
        for (const day of expand("2025-10-01", "2025-10-08")) {
            expect(holidayOf(day), day).toBe(day === "2025-10-06" ? "midAutumn" : "nationalDay");
        }
        expect(getDayInfo("2025-01-01").kind).toBe("holiday");
    });

    it("has the expected boundary days around holidays", () => {
        expect(getDayInfo("2026-02-14").kind).toBe("makeup");
        expect(getDayInfo("2026-02-28").kind).toBe("makeup");
        expect(getDayInfo("2026-09-20").kind).toBe("makeup");
        expect(getDayInfo("2026-10-08").kind).toBe("workday");
        expect(getDayInfo("2026-09-24").kind).toBe("workday");
        expect(getDayInfo("2026-12-31").kind).toBe("workday");
        expect(getDayInfo("2027-01-01")).toMatchObject({ kind: "holiday", holiday: "newYear" });
        expect(getDayInfo("2027-06-09")).toMatchObject({ kind: "holiday", holiday: "dragonBoat" });
        expect(getDayInfo("2027-09-15")).toMatchObject({ kind: "holiday", holiday: "midAutumn" });
    });

    it("marks plain weekends and workdays", () => {
        expect(getDayInfo("2026-12-05")).toMatchObject({ kind: "weekend", weekday: 6 });
        expect(getDayInfo("2026-12-06")).toMatchObject({ kind: "weekend", weekday: 0 });
        expect(getDayInfo("2026-12-07")).toMatchObject({ kind: "workday", weekday: 1 });
    });

    it("degrades to weekend-only marking for unknown years", () => {
        expect(getDayInfo("2028-01-01")).toMatchObject({ kind: "weekend", weekday: 6 });
        expect(getDayInfo("2028-01-03").kind).toBe("workday");
        expect(getDayInfo("2024-12-31").kind).toBe("workday");
        expect(holidayOf("2028-01-01")).toBeUndefined();
        expect(isMakeupDay("2028-01-01")).toBe(false);
        expect(getDayInfo("2028-01-01").holiday).toBeUndefined();
    });

    it("maps festival keys to i18n message keys that exist in both locales", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        for (const day of [
            ...allHolidayDates(HOLIDAY_2025),
            ...allHolidayDates(HOLIDAY_2026),
            ...allHolidayDates(HOLIDAY_2027)
        ]) {
            const key = holidayNameKey(day);
            expect(key, day).toBeTruthy();
            expect(zh[key as string], `${day} zh`).toBeTruthy();
            expect(en[key as string], `${day} en`).toBeTruthy();
        }
        expect(holidayNameKey("2026-12-07")).toBeUndefined();
    });
});
