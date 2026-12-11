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
