import { ApiError, forwardProxy, type ForwardProxyResult } from "@/api";
import { toBase64Utf8 } from "@/model/calendar/base64";
import type { CalendarAccount } from "@/model/calendar/types";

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
export async function davRequest(
    account: CalendarAccount,
    request: DavRequest
): Promise<ForwardProxyResult> {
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
