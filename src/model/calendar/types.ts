/** One calendar collection the user may select for syncing. */
export interface CalendarChoice {
    href: string;
    displayName: string;
    selected: boolean;
}

/** One CalDAV account; the password lives only in local plugin settings. */
export interface CalendarAccount {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    enabled: boolean;
    calendars: CalendarChoice[];
}

/** One action item under a meeting callout. */
export interface ActionItem {
    id: string;
    text: string;
    taskId: string | null;
    done: boolean;
}

export type MeetingStatus = "confirmed" | "tentative" | "cancelled" | "removed";

/** One meeting instance in local time, as written to the daily note. */
export interface MeetingEvent {
    accountId: string;
    calendarHref: string;
    uid: string;
    /** Empty for a single (non-recurring) event. */
    recurrenceId: string;
    href: string;
    /** Local `YYYY-MM-DD`. */
    date: string;
    /** Local `YYYY-MM-DD HH:mm`. */
    start: string;
    /** Local `YYYY-MM-DD HH:mm`. */
    end: string;
    allDay: boolean;
    title: string;
    location: string;
    attendees: string[];
    status: MeetingStatus;
    /** Raw RRULE, empty when the event does not recur. */
    rrule: string;
}
