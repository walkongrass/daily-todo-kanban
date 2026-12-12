import { formatMonthDayLabel, t } from "@/i18n";
import { addDays, type DateStr } from "@/model/dates";
import type { StoredMeeting } from "@/model/calendar/meetings";

export interface MeetingDayGroup {
    date: DateStr;
    meetings: StoredMeeting[];
}

export interface SplitMeetingDays {
    today: StoredMeeting[];
    future: MeetingDayGroup[];
}

/** All-day meetings first, then ascending start time. */
function byAllDayThenStart(left: StoredMeeting, right: StoredMeeting): number {
    if (left.event.allDay !== right.event.allDay) {
        return left.event.allDay ? -1 : 1;
    }
    return left.event.start.localeCompare(right.event.start);
}

/**
 * Splits the window meetings into today's flat list and the future days.
 * Past meetings are dropped from the board (they only feed the pending list);
 * days without meetings produce no group.
 */
export function splitMeetingDays(
    meetings: StoredMeeting[],
    today: DateStr
): SplitMeetingDays {
    const todayMeetings: StoredMeeting[] = [];
    const future = new Map<string, StoredMeeting[]>();
    for (const meeting of meetings) {
        const date = meeting.event.date;
        if (date < today) {
            continue;
        }
        if (date === today) {
            todayMeetings.push(meeting);
            continue;
        }
        const list = future.get(date) ?? [];
        list.push(meeting);
        future.set(date, list);
    }
    todayMeetings.sort(byAllDayThenStart);
    return {
        today: todayMeetings,
        future: [...future.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([date, group]) => ({
                date: date as DateStr,
                meetings: [...group].sort(byAllDayThenStart)
            }))
    };
}

/** `明天 · 12月13日` for tomorrow, otherwise the localized month-day. */
export function meetingDayLabel(date: string, today: string): string {
    const label = formatMonthDayLabel(date);
    return date === addDays(today as DateStr, 1)
        ? `${t("meetingTomorrow", "明天")} · ${label}`
        : label;
}
