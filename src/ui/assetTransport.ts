import type { AssetProbe } from "@/model/exportPlan";
import { encodeAssetPath } from "@/model/exportAssets";

/** Same-origin kernel URL for an asset path, each segment percent-encoded. */
export function assetUrl(path: string): string {
    return `/${encodeAssetPath(path)}`;
}

/**
 * HEAD-probes one asset: 404/410 means missing, a known Content-Length means
 * its size, and anything else (no length, network error, other status) is
 * unknown. Aborts propagate so a cancelled export stops probing.
 */
export async function probeAsset(path: string, signal?: AbortSignal): Promise<AssetProbe> {
    try {
        const response = await fetch(assetUrl(path), { method: "HEAD", signal });
        if (response.status === 404 || response.status === 410) {
            return { status: "missing" };
        }
        if (!response.ok) {
            return { status: "unknown" };
        }
        const raw = response.headers.get("content-length");
        const size = raw === null ? Number.NaN : Number.parseInt(raw, 10);
        if (Number.isFinite(size) && size >= 0) {
            return { status: "ok", size };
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
