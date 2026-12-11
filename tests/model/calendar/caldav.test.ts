import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "@/api";
import {
    basicAuthHeader,
    CalDavError,
    davRequest,
    checkEventExists,
    listCalendars,
    normalizeServerUrl,
    parseCalendarList,
    queryEvents,
    resolveCalendarBaseUrl,
    testConnection
} from "@/model/calendar/caldav";
import type { CalendarAccount } from "@/model/calendar/types";

const account: CalendarAccount = {
    id: "a1",
    name: "Work",
    serverUrl: "https://cal.example/dav/",
    username: "test",
    password: "test",
    enabled: true,
    calendars: []
};

let transport: ReturnType<typeof vi.fn>;

function ok(data: Record<string, unknown>) {
    return { code: 0, msg: "", data };
}

function response(status: number, headers: Record<string, string[]> = {}, body = "") {
    return ok({ status, contentType: "application/xml", body, headers, elapsed: 2 });
}

beforeEach(() => {
    transport = vi.fn();
    configureApi(transport as never);
});

describe("basicAuthHeader", () => {
    it("encodes UTF-8 credentials, not Latin-1", () => {
        const header = basicAuthHeader("测试", "p@ss");
        expect(header.startsWith("Basic ")).toBe(true);
        const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf8");
        expect(decoded).toBe("测试:p@ss");
    });
});

describe("normalizeServerUrl", () => {
    it("adds https, trims spaces and trailing slashes", () => {
        expect(normalizeServerUrl(" calendar.example.com/dav/ ")).toBe(
            "https://calendar.example.com/dav"
        );
        expect(normalizeServerUrl("https://cal.example/dav///")).toBe(
            "https://cal.example/dav"
        );
    });
});

describe("resolveCalendarBaseUrl", () => {
    it("ends ordinary server URLs with exactly one slash", () => {
        expect(resolveCalendarBaseUrl("https://cal.example/dav", "u")).toBe(
            "https://cal.example/dav/"
        );
        expect(resolveCalendarBaseUrl("https://cal.example/dav/", "u")).toBe(
            "https://cal.example/dav/"
        );
        expect(resolveCalendarBaseUrl("https://cal.example/dav///", "u")).toBe(
            "https://cal.example/dav/"
        );
    });

    it("completes DingTalk's domain and /dav entry to the user-level path", () => {
        for (const input of [
            "https://calendar.dingtalk.com",
            "https://calendar.dingtalk.com/",
            "https://calendar.dingtalk.com/dav",
            "https://calendar.dingtalk.com/dav/"
        ]) {
            expect(resolveCalendarBaseUrl(input, "u_b6eqqhyp")).toBe(
                "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/"
            );
        }
    });

    it("leaves DingTalk user-level addresses intact with one trailing slash", () => {
        expect(
            resolveCalendarBaseUrl(
                "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/",
                "u_b6eqqhyp"
            )
        ).toBe("https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/");
        expect(
            resolveCalendarBaseUrl(
                "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary",
                "u_b6eqqhyp"
            )
        ).toBe("https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/");
    });

    it("encodes the username and leaves other hosts untouched", () => {
        expect(resolveCalendarBaseUrl("https://calendar.dingtalk.com/dav", "u name@x")).toBe(
            "https://calendar.dingtalk.com/dav/u%20name%40x/primary/"
        );
        expect(resolveCalendarBaseUrl("https://cal.example/dav", "u name@x")).toBe(
            "https://cal.example/dav/"
        );
    });

    it("does not invent a user path without a username", () => {
        expect(resolveCalendarBaseUrl("https://calendar.dingtalk.com", "")).toBe(
            "https://calendar.dingtalk.com/"
        );
    });
});

describe("davRequest", () => {
    it("sends a base64 body, auth and caller headers with redirects disabled", async () => {
        transport.mockResolvedValueOnce(response(207, { Dav: ["1"] }, "<multistatus/>"));
        const res = await davRequest(account, {
            method: "PROPFIND",
            url: "https://cal.example/dav/",
            body: "<propfind/>",
            contentType: "application/xml; charset=utf-8",
            headers: { Depth: "0" }
        });
        expect(res.status).toBe(207);
        expect(res.body).toBe("<multistatus/>");
        const body = transport.mock.calls[0][1];
        expect(body.url).toBe("https://cal.example/dav/");
        expect(body.method).toBe("PROPFIND");
        expect(body.redirect).toBe(false);
        expect(body.contentType).toBe("application/xml; charset=utf-8");
        expect(body.payloadEncoding).toBe("base64");
        expect(Buffer.from(body.payload, "base64").toString("utf8")).toBe("<propfind/>");
        expect(body.headers).toContainEqual({ Authorization: "Basic dGVzdDp0ZXN0" });
        expect(body.headers).toContainEqual({ Depth: "0" });
    });

    it("replays a same-origin redirect with the same method and auth", async () => {
        transport
            .mockResolvedValueOnce(response(301, { Location: ["https://cal.example/dav/"] }))
            .mockResolvedValueOnce(response(207, {}, "<multistatus/>"));
        const res = await davRequest(account, {
            method: "PROPFIND",
            url: "https://cal.example/dav",
            body: "<propfind/>",
            contentType: "application/xml"
        });
        expect(transport).toHaveBeenCalledTimes(2);
        const second = transport.mock.calls[1][1];
        expect(second.method).toBe("PROPFIND");
        expect(second.url).toBe("https://cal.example/dav/");
        expect(second.redirect).toBe(false);
        expect(second.headers).toContainEqual({ Authorization: "Basic dGVzdDp0ZXN0" });
        expect(res.status).toBe(207);
    });

    it("resolves a relative redirect Location against the request url", async () => {
        transport
            .mockResolvedValueOnce(response(302, { Location: ["/dav/"] }))
            .mockResolvedValueOnce(response(207));
        await davRequest(account, { method: "REPORT", url: "https://cal.example/calendars/" });
        expect(transport.mock.calls[1][1].url).toBe("https://cal.example/dav/");
    });

    it("refuses a cross-origin redirect so credentials never leave the host", async () => {
        transport.mockResolvedValueOnce(
            response(301, { Location: ["https://evil.example/dav/"] })
        );
        await expect(
            davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })
        ).rejects.toMatchObject({ kind: "redirect" });
    });

    it("gives up after three redirects", async () => {
        transport.mockResolvedValue(response(301, { Location: ["/dav/"] }));
        await expect(
            davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })
        ).rejects.toBeInstanceOf(CalDavError);
        expect(transport).toHaveBeenCalledTimes(4);
    });

    it("maps kernel code 8 to a network error", async () => {
        transport.mockResolvedValueOnce({
            code: 8,
            msg: "forward request failed: timeout",
            data: null
        });
        await expect(
            davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })
        ).rejects.toMatchObject({ kind: "network" });
    });

    it("maps 401 to unauthorized and keeps the status", async () => {
        transport.mockResolvedValueOnce(
            response(401, { "Www-Authenticate": ['Basic realm="x"'] })
        );
        await expect(
            davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })
        ).rejects.toMatchObject({ kind: "unauthorized", status: 401 });
    });

    it("keeps the status on server errors", async () => {
        transport.mockResolvedValueOnce(response(503));
        await expect(
            davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })
        ).rejects.toMatchObject({ kind: "server", status: 503 });
    });

    it("surfaces a mapped ApiError status for non-auth client errors", async () => {
        transport.mockResolvedValueOnce(response(404));
        await expect(
            davRequest(account, { method: "GET", url: "https://cal.example/dav/e.ics" })
        ).rejects.toMatchObject({ status: 404 });
    });
});

const MULTISTATUS = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:displayname>Home</d:displayname></d:prop></d:propstat></d:response>
  <d:response><d:href>/dav/cal1/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Work</d:displayname><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:propstat></d:response>
  <d:response><d:href>/dav/tasks/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Reminders</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set></d:prop></d:propstat></d:response>
  <d:response><d:href>cal2/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype></d:prop></d:propstat></d:response>
  <d:response><d:href>https://evil.example/dav/cal3/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Evil</d:displayname></d:prop></d:propstat></d:response>
</d:multistatus>`;

describe("parseCalendarList", () => {
    it("keeps only VEVENT calendars on the same origin and resolves hrefs", () => {
        const calendars = parseCalendarList(MULTISTATUS, "https://cal.example/dav/");
        expect(calendars).toEqual([
            { href: "https://cal.example/dav/cal1/", displayName: "Work", selected: false },
            { href: "https://cal.example/dav/cal2/", displayName: "https://cal.example/dav/cal2/", selected: false }
        ]);
    });

    it("throws a parse error for malformed XML", () => {
        expect(() => parseCalendarList("<not-xml", "https://cal.example/dav/")).toThrowError(
            expect.objectContaining({ kind: "parse" })
        );
    });
});

describe("listCalendars", () => {
    it("sends a Depth 1 PROPFIND and preserves existing selection", async () => {
        transport.mockResolvedValueOnce(response(207, {}, MULTISTATUS));
        const withSelection: CalendarAccount = {
            ...account,
            calendars: [
                { href: "https://cal.example/dav/cal1/", displayName: "Work", selected: true }
            ]
        };
        const calendars = await listCalendars(withSelection);
        const body = transport.mock.calls[0][1];
        expect(body.method).toBe("PROPFIND");
        expect(body.url).toBe("https://cal.example/dav/");
        expect(body.headers).toContainEqual({ Depth: "1" });
        expect(Buffer.from(body.payload, "base64").toString("utf8")).toContain(
            "supported-calendar-component-set"
        );
        expect(calendars[0]).toMatchObject({
            href: "https://cal.example/dav/cal1/",
            selected: true
        });
        expect(calendars[1].selected).toBe(false);
    });
});

describe("listCalendars on DingTalk", () => {
    it("requests the completed user-level path for a bare domain", async () => {
        transport.mockResolvedValueOnce(response(207, {}, MULTISTATUS));
        await listCalendars({
            ...account,
            serverUrl: "https://calendar.dingtalk.com",
            username: "u_b6eqqhyp"
        });
        expect(transport.mock.calls[0][1].url).toBe(
            "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/"
        );
    });

    it("keeps exactly one trailing slash on a user-level path", async () => {
        transport.mockResolvedValueOnce(response(207, {}, MULTISTATUS));
        await listCalendars({
            ...account,
            serverUrl: "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/",
            username: "u_b6eqqhyp"
        });
        expect(transport.mock.calls[0][1].url).toBe(
            "https://calendar.dingtalk.com/dav/u_b6eqqhyp/primary/"
        );
    });
});

describe("testConnection", () => {
    it("reports ok when discovery succeeds", async () => {
        transport.mockResolvedValueOnce(response(207, {}, MULTISTATUS));
        await expect(testConnection(account)).resolves.toEqual({ ok: true });
    });

    it("reports unauthorized on 401", async () => {
        transport.mockResolvedValueOnce(response(401));
        await expect(testConnection(account)).resolves.toEqual({
            ok: false,
            kind: "unauthorized",
            status: 401
        });
    });

    it("reports server errors with their status", async () => {
        transport.mockResolvedValueOnce(response(500));
        await expect(testConnection(account)).resolves.toEqual({
            ok: false,
            kind: "server",
            status: 500
        });
    });
});

describe("queryEvents", () => {
    it("REPORTs a time range and expands the returned calendar-data", async () => {
        const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Asia/Shanghai
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0800
TZOFFSETTO:+0800
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:e1@test
DTSTAMP:20261201T000000Z
DTSTART;TZID=Asia/Shanghai:20261211T100000
DTEND;TZID=Asia/Shanghai:20261211T110000
SUMMARY:周会
END:VEVENT
END:VCALENDAR`;
        const reportXml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/dav/cal1/e1.ics</d:href>
    <d:propstat><d:prop><c:calendar-data>${ics}</c:calendar-data></d:prop></d:propstat>
  </d:response>
</d:multistatus>`;
        transport.mockResolvedValueOnce(response(207, {}, reportXml));
        const events = await queryEvents(
            account,
            "https://cal.example/dav/cal1/",
            new Date(2026, 11, 11, 0, 0, 0),
            new Date(2026, 11, 12, 0, 0, 0)
        );
        const body = transport.mock.calls[0][1];
        expect(body.method).toBe("REPORT");
        expect(body.url).toBe("https://cal.example/dav/cal1/");
        expect(body.headers).toContainEqual({ Depth: "1" });
        const xml = Buffer.from(body.payload, "base64").toString("utf8");
        const range = (date: Date): string =>
            date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
        expect(xml).toContain("calendar-query");
        expect(xml).toContain(range(new Date(2026, 11, 11, 0, 0, 0)));
        expect(xml).toContain(range(new Date(2026, 11, 12, 0, 0, 0)));
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            uid: "e1@test",
            href: "https://cal.example/dav/cal1/e1.ics",
            title: "周会"
        });
    });
});

describe("checkEventExists", () => {
    it("maps 200 to exists and 404 to missing", async () => {
        transport.mockResolvedValueOnce(response(200, {}, "BEGIN:VCALENDAR"));
        await expect(
            checkEventExists(account, "https://cal.example/dav/cal1/e1.ics")
        ).resolves.toBe("exists");
        transport.mockResolvedValueOnce(response(404));
        await expect(
            checkEventExists(account, "https://cal.example/dav/cal1/e1.ics")
        ).resolves.toBe("missing");
    });

    it("returns unknown for auth, server and network failures", async () => {
        transport.mockResolvedValueOnce(response(401));
        await expect(checkEventExists(account, "https://cal.example/dav/e.ics")).resolves.toBe(
            "unknown"
        );
        transport.mockResolvedValueOnce(response(500));
        await expect(checkEventExists(account, "https://cal.example/dav/e.ics")).resolves.toBe(
            "unknown"
        );
        transport.mockResolvedValueOnce({ code: 8, msg: "timeout", data: null });
        await expect(checkEventExists(account, "https://cal.example/dav/e.ics")).resolves.toBe(
            "unknown"
        );
    });
});

describe("cleartext guard", () => {
    it("refuses to send Basic credentials over remote http", async () => {
        await expect(
            davRequest(
                { ...account, serverUrl: "http://cal.example/dav" },
                { method: "GET", url: "http://cal.example/dav/e.ics" }
            )
        ).rejects.toMatchObject({ kind: "redirect" });
        expect(transport).not.toHaveBeenCalled();
    });
});
