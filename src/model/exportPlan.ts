import type { BuildExportInput, ExportDoc } from "@/model/export";
import { buildExportDoc, renderExportMarkdown } from "@/model/export";
import type { AssetRefHit } from "@/model/exportAssets";
import { collectDocAssetHits, diffAssetRefs, extractAssetRefs } from "@/model/exportAssets";

/** Everything needed to package one export: doc, Markdown, refs and owners. */
export interface ExportPackPlan {
    doc: ExportDoc;
    markdown: string;
    refs: string[];
    hits: AssetRefHit[];
    unmatched: string[];
}

/**
 * Builds the export doc, its Markdown, the referenced asset paths and the
 * per-task attribution used by the missing list.
 */
export function buildExportPackPlan(input: BuildExportInput): ExportPackPlan {
    const doc = buildExportDoc(input);
    const markdown = renderExportMarkdown(doc);
    const refs = extractAssetRefs(markdown);
    const hits = collectDocAssetHits(doc);
    return { doc, markdown, refs, hits, unmatched: diffAssetRefs(refs, hits) };
}

export type AssetProbe =
    | { status: "ok"; size: number }
    | { status: "missing" }
    | { status: "unknown" };

export type AssetProbeFn = (path: string, signal?: AbortSignal) => Promise<AssetProbe>;

/** Aggregate of probing every referenced asset before packaging. */
export interface ExportPlanSummary {
    refCount: number;
    fileCount: number;
    missingCount: number;
    bytes: number;
    sizeKnown: boolean;
}

function abortError(): DOMException {
    return new DOMException("Export cancelled", "AbortError");
}

/**
 * Probes each reference once and aggregates sizes. Missing files are counted,
 * unknown sizes clear `sizeKnown` (the dialog must not show a total then), and
 * progress advances after every ref — fetched, missing or unknown.
 */
export async function probeExportAssets(
    refs: string[],
    probe: AssetProbeFn,
    options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}
): Promise<ExportPlanSummary> {
    const { signal, onProgress } = options;
    let fileCount = 0;
    let missingCount = 0;
    let bytes = 0;
    let sizeKnown = true;
    let done = 0;
    for (const path of refs) {
        if (signal?.aborted) {
            throw abortError();
        }
        const result = await probe(path, signal);
        if (signal?.aborted) {
            throw abortError();
        }
        if (result.status === "ok") {
            fileCount += 1;
            bytes += result.size;
        } else if (result.status === "missing") {
            missingCount += 1;
        } else {
            sizeKnown = false;
        }
        done += 1;
        onProgress?.(done, refs.length);
    }
    return { refCount: refs.length, fileCount, missingCount, bytes, sizeKnown };
}

/** `512 B`, `1.5 KB`, `3.0 MB` — one decimal for KB and MB. */
export function formatBytes(bytes: number): string {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
