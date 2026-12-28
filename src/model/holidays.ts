import { addDays, parseDateStr, type DateStr } from "@/model/dates";

/**
 * Chinese statutory public holidays and make-up workdays (v1.7.4 / #69).
 *
 * Built-in offline data transcribed from the State Council General Office
 * annual notices:
 * - 2025: 国办发明电〔2024〕12 号
 * - 2026: 国办发明电〔2025〕7 号
 * - 2027: 国办发明电〔2026〕10 号
 *
 * A year without built-in data degrades to weekend-only marking.
 */

export type HolidayKey =
    | "newYear"
    | "springFestival"
    | "qingming"
    | "laborDay"
    | "dragonBoat"
    | "midAutumn"
    | "nationalDay";

export type DayKind = "holiday" | "makeup" | "weekend" | "workday";

export interface DayInfo {
    date: DateStr;
    kind: DayKind;
    /** 0 = Sunday … 6 = Saturday. */
    weekday: number;
    /** Festival key when `kind === "holiday"`. */
    holiday?: HolidayKey;
}

interface HolidayRange {
    key: HolidayKey;
    /** Inclusive start date. */
    from: DateStr;
    /** Inclusive end date. */
    to: DateStr;
    /** Single date inside the range that belongs to another festival (2025-10-06 midAutumn). */
    overrideDate?: DateStr;
    overrideKey?: HolidayKey;
}

interface YearData {
    ranges: ReadonlyArray<HolidayRange>;
    /** Make-up workdays: weekends that become working days. */
    makeup: ReadonlyArray<DateStr>;
}

const YEAR_DATA: Readonly<Record<number, YearData>> = {
    2025: {
        ranges: [
            { key: "newYear", from: "2025-01-01", to: "2025-01-01" },
            { key: "springFestival", from: "2025-01-28", to: "2025-02-04" },
            { key: "qingming", from: "2025-04-04", to: "2025-04-06" },
            { key: "laborDay", from: "2025-05-01", to: "2025-05-05" },
            { key: "dragonBoat", from: "2025-05-31", to: "2025-06-02" },
            {
                key: "nationalDay",
                from: "2025-10-01",
                to: "2025-10-08",
                overrideDate: "2025-10-06",
                overrideKey: "midAutumn"
            }
        ],
        makeup: [
            "2025-01-26",
            "2025-02-08",
            "2025-04-27",
            "2025-09-28",
            "2025-10-11"
        ]
    },
    2026: {
        ranges: [
            { key: "newYear", from: "2026-01-01", to: "2026-01-03" },
            { key: "springFestival", from: "2026-02-15", to: "2026-02-23" },
            { key: "qingming", from: "2026-04-04", to: "2026-04-06" },
            { key: "laborDay", from: "2026-05-01", to: "2026-05-05" },
            { key: "dragonBoat", from: "2026-06-19", to: "2026-06-21" },
            { key: "midAutumn", from: "2026-09-25", to: "2026-09-27" },
            { key: "nationalDay", from: "2026-10-01", to: "2026-10-07" }
        ],
        makeup: [
            "2026-01-04",
            "2026-02-14",
            "2026-02-28",
            "2026-05-09",
            "2026-09-20",
            "2026-10-10"
        ]
    },
    2027: {
        ranges: [
            { key: "newYear", from: "2027-01-01", to: "2027-01-03" },
            { key: "springFestival", from: "2027-02-05", to: "2027-02-13" },
            { key: "qingming", from: "2027-04-03", to: "2027-04-05" },
            { key: "laborDay", from: "2027-05-01", to: "2027-05-05" },
            { key: "dragonBoat", from: "2027-06-09", to: "2027-06-09" },
            { key: "midAutumn", from: "2027-09-15", to: "2027-09-15" },
            { key: "nationalDay", from: "2027-10-01", to: "2027-10-07" }
        ],
        makeup: [
            "2027-01-31",
            "2027-02-14",
            "2027-05-08",
            "2027-09-26",
            "2027-10-09"
        ]
    }
};

/** Years covered by the built-in holiday data. */
export const HOLIDAY_YEARS: ReadonlyArray<number> = [2025, 2026, 2027];

/** All festival keys in display order. */
export const HOLIDAY_KEYS: ReadonlyArray<HolidayKey> = [
    "newYear",
    "springFestival",
    "qingming",
    "laborDay",
    "dragonBoat",
    "midAutumn",
    "nationalDay"
];

interface ExpandedYear {
    holidays: Map<DateStr, HolidayKey>;
    makeup: Set<DateStr>;
}

function expandYear(data: YearData): ExpandedYear {
    const holidays = new Map<DateStr, HolidayKey>();
    for (const range of data.ranges) {
        let cursor = range.from;
        for (;;) {
            holidays.set(
                cursor,
                cursor === range.overrideDate ? range.overrideKey ?? range.key : range.key
            );
            if (cursor === range.to) {
                break;
            }
            cursor = addDays(cursor, 1);
        }
    }
    return { holidays, makeup: new Set(data.makeup) };
}

const EXPANDED = new Map<number, ExpandedYear>(
    Object.entries(YEAR_DATA).map(([year, data]) => [Number(year), expandYear(data)])
);

/** Whether the built-in data covers the date's year. */
export function hasHolidayData(year: number): boolean {
    return EXPANDED.has(year);
}

/** Holiday key for a date when it falls on a statutory holiday, otherwise undefined. */
export function holidayOf(date: DateStr): HolidayKey | undefined {
    const parsed = parseDateStr(date);
    return EXPANDED.get(parsed.getFullYear())?.holidays.get(date);
}

/** Whether a date is a make-up workday (a weekend that is a working day). */
export function isMakeupDay(date: DateStr): boolean {
    const parsed = parseDateStr(date);
    return EXPANDED.get(parsed.getFullYear())?.makeup.has(date) ?? false;
}

/**
 * Classifies a date for calendar marking. Priority:
 * holiday > makeup > weekend > workday. Unknown years only mark weekends.
 */
export function getDayInfo(date: DateStr): DayInfo {
    const parsed = parseDateStr(date);
    const weekday = parsed.getDay();
    const holiday = EXPANDED.get(parsed.getFullYear())?.holidays.get(date);
    if (holiday !== undefined) {
        return { date, kind: "holiday", weekday, holiday };
    }
    if (isMakeupDay(date)) {
        return { date, kind: "makeup", weekday };
    }
    if (weekday === 0 || weekday === 6) {
        return { date, kind: "weekend", weekday };
    }
    return { date, kind: "workday", weekday };
}

/** The festival key of a holiday date, or undefined. */
export function holidayNameKey(date: DateStr): string | undefined {
    const holiday = holidayOf(date);
    return holiday === undefined ? undefined : `holiday${holiday[0].toUpperCase()}${holiday.slice(1)}`;
}

/** The short festival label key of a holiday date, or undefined. */
export function holidayShortNameKey(date: DateStr): string | undefined {
    const holiday = holidayOf(date);
    return holiday === undefined
        ? undefined
        : `holidayShort${holiday[0].toUpperCase()}${holiday.slice(1)}`;
}
