import type { AssetProbe } from "@/model/exportPlan";
import { encodeAssetPath } from "@/model/exportAssets";

/** Same-origin kernel URL for an asset path, each segment percent-encoded. */
export function assetUrl(path: string): string {
    return `/${encodeAssetPath(path)}`;
}

/**
 * Probes one asset's size. The SiYuan kernel does not answer HEAD on
 * `/assets/…` (it returns 404 even for existing files), so ask for a
 * one-byte range instead: 206 carries `Content-Range: bytes 0-0/<total>`.
 * A 404/410 means missing; a server that ignores the range falls back to
 * Content-Length; anything else is unknown. The body is cancelled right
 * away so a probe never downloads the file. Aborts propagate.
 */
export async function probeAsset(path: string, signal?: AbortSignal): Promise<AssetProbe> {
    try {
        const response = await fetch(assetUrl(path), {
            method: "GET",
            headers: { Range: "bytes=0-0" },
            signal
        });
        // Do not download the (possibly large) body just to learn its size.
        void response.body?.cancel().catch(() => {});
        if (response.status === 404 || response.status === 410) {
            return { status: "missing" };
        }
        if (response.status === 206) {
            const match = /\/(\d+)\s*$/.exec(response.headers.get("content-range") ?? "");
            const size = match === null ? Number.NaN : Number.parseInt(match[1], 10);
            if (Number.isFinite(size) && size >= 0) {
                return { status: "ok", size };
            }
            return { status: "unknown" };
        }
        if (response.ok) {
            const raw = response.headers.get("content-length");
            const size = raw === null ? Number.NaN : Number.parseInt(raw, 10);
            if (Number.isFinite(size) && size >= 0) {
                return { status: "ok", size };
            }
            return { status: "unknown" };
        }
        return { status: "unknown" };
    } catch (error) {
        if (signal?.aborted || (error as { name?: string } | null)?.name === "AbortError") {
            throw error;
        }
        return { status: "unknown" };
    }
}

/** GETs one asset's bytes; a non-ok response throws so packaging marks it missing. */
export async function fetchAssetBytes(path: string, signal?: AbortSignal): Promise<Uint8Array> {
    const response = await fetch(assetUrl(path), { signal });
    if (!response.ok) {
        throw new Error(`Failed to fetch ${path}: ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
}
