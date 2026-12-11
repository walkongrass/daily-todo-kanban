import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, configureApi } from "@/api";
import {
    basicAuthHeader,
    CalDavError,
    davRequest,
    normalizeServerUrl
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
