import { ApiError, forwardProxy, type ForwardProxyResult } from "@/api";
import { toBase64Utf8 } from "@/model/calendar/base64";
import { expandIcs, type RawOccurrence } from "@/model/calendar/ical";
import type { CalendarAccount, CalendarChoice } from "@/model/calendar/types";

export type CalDavErrorKind = "unauthorized" | "network" | "server" | "parse" | "redirect";

export class CalDavError extends Error {
    readonly kind: CalDavErrorKind;
    readonly status: number;

    constructor(kind: CalDavErrorKind, message: string, status = 0) {
        super(message);
        this.name = "CalDavError";
        this.kind = kind;
        this.status = status;
    }
}

/** HTTP Basic credentials, UTF-8 encoded (RFC 7617 allows UTF-8). */
export function basicAuthHeader(username: string, password: string): string {
    return `Basic ${toBase64Utf8(`${username}:${password}`)}`;
}

/** Trims spaces, adds `https://` when the scheme is missing, drops trailing slashes. */
export function normalizeServerUrl(url: string): string {
    let value = url.trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
        value = `https://${value}`;
    }
    return value.replace(/\/+$/, "");
}

/** Ends a URL with exactly one slash, trimming any extra ones first. */
export function withTrailingSlash(url: string): string {
    return `${url.replace(/\/+$/, "")}/`;
}

const DINGTALK_CALDAV_HOST = "calendar.dingtalk.com";

/**
 * DingTalk only hands out its domain (or a `/dav` entry) in the CalDAV
 * account page, while its collections live under
 * `/dav/<CalDAV username>/primary/`. Those two bare forms are completed with
 * the account username; every other URL — including a user-level DingTalk
 * path and other hosts — is used as typed.
 *
 * The result always ends with exactly one slash: servers may distinguish
 * `/primary` from `/primary/`, and the request URL must match the latter.
 */
export function resolveCalendarBaseUrl(serverUrl: string, username: string): string {
    const normalized = normalizeServerUrl(serverUrl);
    let resolved = normalized;
    try {
        const parsed = new URL(normalized);
        const path = parsed.pathname.replace(/\/+$/, "");
        if (
            parsed.hostname === DINGTALK_CALDAV_HOST &&
            (path === "" || path === "/dav") &&
            username.trim() !== ""
        ) {
            resolved = `${parsed.origin}/dav/${encodeURIComponent(username.trim())}/primary/`;
        }
    } catch {
        // An unparsable value falls through; the request reports the real error.
    }
    return withTrailingSlash(resolved);
}

/** Whether the URL is DingTalk's without a user-level `/primary` path. */
export function needsDingTalkUserPath(url: string): boolean {
    try {
        const parsed = new URL(normalizeServerUrl(url));
        return (
            parsed.hostname === DINGTALK_CALDAV_HOST && !/\/primary\/?$/.test(parsed.pathname)
        );
    } catch {
        return false;
    }
}

/** Case-insensitive response header lookup; first value wins. */
export function getHeader(headers: Record<string, string[]>, name: string): string | null {
    const wanted = name.toLowerCase();
    for (const [key, values] of Object.entries(headers)) {
        if (key.toLowerCase() === wanted) {
            return values[0] ?? null;
        }
    }
    return null;
}

function isRedirect(status: number): boolean {
    return (
        status === 301 ||
        status === 302 ||
        status === 303 ||
        status === 307 ||
        status === 308
    );
}

function sameOrigin(left: URL, right: URL): boolean {
    return (
        left.protocol === right.protocol &&
        left.hostname === right.hostname &&
        left.port === right.port
    );
}

const DAV_NS = "DAV:";
const CALDAV_NS = "urn:ietf:params:xml:ns:caldav";

const PROPFIND_CALENDARS_BODY =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
    "<d:prop><d:displayname/><d:resourcetype/>" +
    "<c:supported-calendar-component-set/></d:prop></d:propfind>";

/**
 * Parses a `PROPFIND Depth:1` multistatus into calendars.
 *
 * Only collections whose resourcetype contains `calendar` and whose
 * supported component set contains VEVENT are kept; a missing component set
 * is treated as VEVENT-capable (many servers omit it). Hrefs are resolved
 * against `baseUrl`, and cross-origin hrefs are dropped so credentials are
 * never sent to another host later.
 */
export function parseCalendarList(xml: string, baseUrl: string): CalendarChoice[] {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
        throw new CalDavError("parse", "invalid CalDAV multistatus XML");
    }
    const base = new URL(baseUrl);
    const calendars: CalendarChoice[] = [];
    for (const response of Array.from(doc.getElementsByTagNameNS(DAV_NS, "response"))) {
        const hrefText = response.getElementsByTagNameNS(DAV_NS, "href")[0]?.textContent?.trim() ?? "";
        if (hrefText === "") {
            continue;
        }
        let href: URL;
        try {
            href = new URL(hrefText, base);
        } catch {
            continue;
        }
        if (!sameOrigin(href, base)) {
            continue;
        }
        if (response.getElementsByTagNameNS(CALDAV_NS, "calendar").length === 0) {
            continue;
        }
        const componentSet = response.getElementsByTagNameNS(
            CALDAV_NS,
            "supported-calendar-component-set"
        )[0];
        if (componentSet !== undefined) {
            const components = Array.from(
                componentSet.getElementsByTagNameNS(CALDAV_NS, "comp")
            ).map((comp) => comp.getAttribute("name") ?? "");
            if (!components.includes("VEVENT")) {
                continue;
            }
        }
        const displayName =
            response.getElementsByTagNameNS(DAV_NS, "displayname")[0]?.textContent?.trim() ?? "";
        calendars.push({
            href: href.toString(),
            displayName: displayName === "" ? href.toString() : displayName,
            selected: false
        });
    }
    return calendars;
}

/** Lists calendars under the account's server URL, keeping saved selections. */
export async function listCalendars(account: CalendarAccount): Promise<CalendarChoice[]> {
    const base = resolveCalendarBaseUrl(account.serverUrl, account.username);
    const result = await davRequest(account, {
        method: "PROPFIND",
        url: base,
        body: PROPFIND_CALENDARS_BODY,
        contentType: 'application/xml; charset="utf-8"',
        headers: { Depth: "1" },
        timeoutMs: 15000
    });
    if (result.status !== 207 && result.status !== 200) {
        throw new CalDavError(
            "server",
            `calendar discovery failed with status ${result.status}`,
            result.status
        );
    }
    const selected = new Map(account.calendars.map((calendar) => [calendar.href, calendar.selected]));
    return parseCalendarList(result.body, base).map((calendar) => ({
        ...calendar,
        selected: selected.get(calendar.href) ?? false
    }));
}

function utcStamp(date: Date): string {
    return date
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\.\d{3}Z$/, "Z");
}

function calendarQueryBody(start: Date, end: Date): string {
    return (
        '<?xml version="1.0" encoding="utf-8"?>' +
        '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
        "<d:prop><d:getetag/><c:calendar-data/></d:prop>" +
        '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
        `<c:time-range start="${utcStamp(start)}" end="${utcStamp(end)}"/>` +
        "</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"
    );
}

/**
 * REPORTs a calendar-query for the range and expands every returned
 * calendar-data payload. Cross-origin hrefs are ignored so a malicious
 * server cannot point later requests (with credentials) elsewhere.
 */
export async function queryEvents(
    account: CalendarAccount,
    calendarHref: string,
    start: Date,
    end: Date,
    options: { includeAllDay: boolean } = { includeAllDay: false }
): Promise<RawOccurrence[]> {
    const result = await davRequest(account, {
        method: "REPORT",
        url: calendarHref,
        body: calendarQueryBody(start, end),
        contentType: 'application/xml; charset="utf-8"',
        headers: { Depth: "1" },
        timeoutMs: 30000
    });
    if (result.status !== 207 && result.status !== 200) {
        throw new CalDavError(
            "server",
            `calendar query failed with status ${result.status}`,
            result.status
        );
    }
    const doc = new DOMParser().parseFromString(result.body, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
        throw new CalDavError("parse", "invalid calendar-query response");
    }
    const base = new URL(calendarHref);
    const occurrences: RawOccurrence[] = [];
    for (const response of Array.from(doc.getElementsByTagNameNS(DAV_NS, "response"))) {
        const hrefText =
            response.getElementsByTagNameNS(DAV_NS, "href")[0]?.textContent?.trim() ?? "";
        const data =
            response.getElementsByTagNameNS(CALDAV_NS, "calendar-data")[0]?.textContent ?? "";
        if (hrefText === "" || data.trim() === "") {
            continue;
        }
        let href: URL;
        try {
            href = new URL(hrefText, base);
        } catch {
            continue;
        }
        if (!sameOrigin(href, base)) {
            continue;
        }
        occurrences.push(
            ...expandIcs(data, href.toString(), start, end, {
                includeAllDay: options.includeAllDay
            })
        );
    }
    return occurrences;
}

/** Targeted href check: only a 404 confirms deletion; every other error is unknown. */
export async function checkEventExists(
    account: CalendarAccount,
    href: string
): Promise<"exists" | "missing" | "unknown"> {
    try {
        const result = await davRequest(account, { method: "GET", url: href, timeoutMs: 10000 });
        return result.status >= 200 && result.status < 300 ? "exists" : "unknown";
    } catch (error) {
        if (error instanceof CalDavError && error.status === 404) {
            return "missing";
        }
        return "unknown";
    }
}

/** Probes discovery and maps failures to a settings-friendly status. */
export async function testConnection(
    account: CalendarAccount
): Promise<{ ok: true } | { ok: false; kind: CalDavErrorKind; status?: number }> {
    try {
        await listCalendars(account);
        return { ok: true };
    } catch (error) {
        if (error instanceof CalDavError) {
            return error.status > 0
                ? { ok: false, kind: error.kind, status: error.status }
                : { ok: false, kind: error.kind };
        }
        return { ok: false, kind: "network" };
    }
}

export interface DavRequest {
    method: string;
    url: string;
    body?: string;
    headers?: Record<string, string>;
    contentType?: string;
    timeoutMs?: number;
}

/**
 * Sends one CalDAV request through the kernel proxy with Basic auth.
 *
 * Redirects are replayed manually for up to three hops, only within the
 * original origin and always with the original method and Authorization:
 * the kernel's automatic redirect converts PROPFIND/REPORT to GET and drops
 * credentials across hosts. 401 maps to `unauthorized`; 5xx and other 4xx
 * map to `server` with the status preserved (callers use it to distinguish
 * 404 from other failures); kernel code 8 (network/timeout) maps to
 * `network`.
 */
function isLocalHost(hostname: string): boolean {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export async function davRequest(
    account: CalendarAccount,
    request: DavRequest
): Promise<ForwardProxyResult> {
    let initial: URL;
    try {
        initial = new URL(request.url);
    } catch {
        throw new CalDavError("redirect", "invalid request URL");
    }
    if (initial.protocol !== "https:" && !(initial.protocol === "http:" && isLocalHost(initial.hostname))) {
        throw new CalDavError("redirect", "refusing to send credentials over cleartext HTTP");
    }
    let currentUrl = request.url;
    for (let redirects = 0; ; redirects += 1) {
        let result: ForwardProxyResult;
        try {
            result = await forwardProxy({
                url: currentUrl,
                method: request.method,
                headers: {
                    ...(request.headers ?? {}),
                    Authorization: basicAuthHeader(account.username, account.password)
                },
                contentType: request.contentType,
                payload: request.body,
                timeoutMs: request.timeoutMs,
                redirect: false
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (error instanceof ApiError && error.code === 8) {
                throw new CalDavError("network", message);
            }
            throw new CalDavError("network", message);
        }

        if (isRedirect(result.status)) {
            if (redirects >= 3) {
                throw new CalDavError("redirect", "too many redirects", result.status);
            }
            const location = getHeader(result.headers, "location");
            if (location === null || location === "") {
                throw new CalDavError("redirect", "redirect without Location", result.status);
            }
            let next: URL;
            try {
                next = new URL(location, currentUrl);
            } catch {
                throw new CalDavError("redirect", "invalid redirect Location", result.status);
            }
            const current = new URL(currentUrl);
            if (!sameOrigin(next, current)) {
                throw new CalDavError("redirect", "cross-origin redirect refused", result.status);
            }
            currentUrl = next.toString();
            continue;
        }

        if (result.status === 401) {
            throw new CalDavError("unauthorized", "calendar authentication failed", 401);
        }
        if (result.status >= 400) {
            throw new CalDavError(
                "server",
                `calendar request failed with status ${result.status}`,
                result.status
            );
        }
        return result;
    }
}
