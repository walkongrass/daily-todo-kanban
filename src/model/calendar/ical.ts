import ICAL from "ical.js";

/** One expanded event occurrence in local time, before account attribution. */
export interface RawOccurrence {
    uid: string;
    /** RECURRENCE-ID of the instance; empty for a single (non-recurring) event. */
    recurrenceId: string;
    href: string;
    start: Date;
    end: Date;
    allDay: boolean;
    title: string;
    location: string;
    attendees: string[];
    status: "confirmed" | "tentative" | "cancelled";
    /** Raw RRULE value, empty when the event does not recur. */
    rrule: string;
}

const MAX_OCCURRENCES = 20000;

function registerTimezones(component: ICAL.Component): void {
    for (const timezone of component.getAllSubcomponents("vtimezone")) {
        try {
            ICAL.TimezoneService.register(timezone);
        } catch {
            // A duplicate/rejected TZID must not abort the whole calendar.
        }
    }
}

function statusOf(event: ICAL.Event): RawOccurrence["status"] {
    const raw = event.component.getFirstPropertyValue("status");
    const value = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    if (value === "CANCELLED") {
        return "cancelled";
    }
    if (value === "TENTATIVE") {
        return "tentative";
    }
    return "confirmed";
}

function attendeesOf(event: ICAL.Event): string[] {
    const attendees: string[] = [];
    for (const property of event.component.getAllProperties("attendee")) {
        const cn = property.getParameter("cn");
        const displayName = typeof cn === "string" ? cn.trim() : "";
        const value = property.getFirstValue();
        const address = typeof value === "string" ? value.replace(/^mailto:/i, "").trim() : "";
        const attendee = displayName !== "" ? displayName : address;
        if (attendee !== "") {
            attendees.push(attendee);
        }
    }
    return attendees;
}

function rruleOf(event: ICAL.Event): string {
    const value = event.component.getFirstPropertyValue("rrule");
    return value === null || value === undefined ? "" : value.toString();
}

function inRange(date: Date, rangeStart: Date, rangeEnd: Date): boolean {
    const time = date.getTime();
    return time >= rangeStart.getTime() && time < rangeEnd.getTime();
}

/**
 * Parses one calendar-data payload and expands its occurrences inside the
 * range. `RECURRENCE-ID` components replace the matching instance; EXDATE and
 * RRULE come from ical.js. All-day events (DTSTART;VALUE=DATE) are skipped
 * unless `includeAllDay`. Malformed payloads yield no occurrences instead of
 * failing the whole sync.
 */
export function expandIcs(
    ics: string,
    href: string,
    rangeStart: Date,
    rangeEnd: Date,
    options: { includeAllDay: boolean }
): RawOccurrence[] {
    let calendar: ICAL.Component;
    try {
        calendar = new ICAL.Component(ICAL.parse(ics));
    } catch {
        return [];
    }
    registerTimezones(calendar);

    const rangeStartTime = ICAL.Time.fromJSDate(rangeStart, true);
    const rangeEndTime = ICAL.Time.fromJSDate(rangeEnd, true);

    const masters = new Map<string, ICAL.Event>();
    const exceptions = new Map<string, ICAL.Event[]>();
    for (const component of calendar.getAllSubcomponents("vevent")) {
        const event = new ICAL.Event(component);
        if (event.uid === "") {
            continue;
        }
        if (event.isRecurrenceException()) {
            const list = exceptions.get(event.uid) ?? [];
            list.push(event);
            exceptions.set(event.uid, list);
        } else {
            masters.set(event.uid, event);
        }
    }

    const occurrences: RawOccurrence[] = [];

    const push = (
        event: ICAL.Event,
        start: ICAL.Time,
        end: ICAL.Time | null,
        recurrenceId: string,
        rrule: string
    ): void => {
        const startDate = start.toJSDate();
        const endDate = (end ?? start).toJSDate();
        const allDay = start.isDate;
        if (allDay && !options.includeAllDay) {
            return;
        }
        if (!inRange(startDate, rangeStart, rangeEnd)) {
            return;
        }
        occurrences.push({
            uid: event.uid,
            recurrenceId,
            href,
            start: startDate,
            end: endDate,
            allDay,
            title: event.summary ?? "",
            location: event.location ?? "",
            attendees: attendeesOf(event),
            status: statusOf(event),
            rrule
        });
    };

    for (const [uid, master] of masters) {
        const related = exceptions.get(uid) ?? [];
        for (const exception of related) {
            try {
                master.relateException(exception.component);
            } catch {
                // An unrelated exception is ignored rather than failing the event.
            }
        }
        const rrule = rruleOf(master);
        if (!master.isRecurring()) {
            if (master.startDate !== null) {
                push(master, master.startDate, master.endDate, "", rrule);
            }
            continue;
        }
        // No start argument: ical.js uses it as the expansion's DTSTART,
        // not as a lower bound, which would shift every occurrence.
        const expansion = master.iterator();
        let guard = 0;
        // ical.js returns undefined (despite typing) when the expansion ends.
        let occurrence = expansion.next() as ICAL.Time | undefined;
        while (occurrence !== undefined && guard < MAX_OCCURRENCES) {
            guard += 1;
            if (occurrence.compare(rangeEndTime) >= 0) {
                break;
            }
            if (occurrence.compare(rangeStartTime) >= 0) {
                const details = master.getOccurrenceDetails(occurrence);
                push(
                    details.item,
                    details.startDate,
                    details.endDate,
                    details.recurrenceId.toString(),
                    rrule
                );
            }
            occurrence = expansion.next() as ICAL.Time | undefined;
        }
    }

    return occurrences;
}

/** Formats a JS date in the machine's local zone as `YYYY-MM-DD` / `YYYY-MM-DD HH:mm`. */
export function localDateTime(date: Date): { date: string; stamp: string } {
    const pad = (value: number): string => String(value).padStart(2, "0");
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return { date: day, stamp: `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` };
}
