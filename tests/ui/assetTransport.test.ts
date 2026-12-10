import { afterEach, describe, expect, it, vi } from "vitest";
import { assetUrl, fetchAssetBytes, probeAsset } from "@/ui/assetTransport";

afterEach(() => vi.unstubAllGlobals());

it("encodes each path segment", () => {
    expect(assetUrl("assets/报告 2026.pdf")).toBe("/assets/%E6%8A%A5%E5%91%8A%202026.pdf");
});

it("probes sizes with a one-byte range and detects missing files", async () => {
    const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 206, headers: { "Content-Range": "bytes 0-0/1234" } }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(probeAsset("assets/a.png")).resolves.toEqual({ status: "ok", size: 1234 });
    await expect(probeAsset("assets/b.png")).resolves.toEqual({ status: "missing" });
    expect(fetchMock.mock.calls[0][0]).toBe("/assets/a.png");
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Range: "bytes=0-0" })
    }));
});

it("falls back to Content-Length when the server ignores the range", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Length": "3" } })
    ));
    await expect(probeAsset("assets/a.png")).resolves.toEqual({ status: "ok", size: 3 });
});

it("reads bytes and throws on non-ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { status: 200 })));
    await expect(fetchAssetBytes("assets/a.png")).resolves.toEqual(new Uint8Array([1, 2]));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })));
    await expect(fetchAssetBytes("assets/gone.png")).rejects.toThrow();
});
