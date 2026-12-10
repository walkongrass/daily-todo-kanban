import { t } from "@/i18n";
import type { AssetRefHit } from "@/model/exportAssets";
import { buildExportHtml } from "@/model/exportHtml";
import type { ExportPackPlan } from "@/model/exportPlan";
import { buildZip } from "@/model/exportZip";
import type { ZipEntry } from "@/model/exportZip";

/** The finished package, ready to save as a zip. */
export interface PackagedExport {
    zip: Uint8Array;
    fileName: string;
    fileCount: number;
    missingCount: number;
    bytes: number;
    missingHits: AssetRefHit[];
    unmatchedMissing: string[];
}

/**
 * Human-readable missing list: one line per (path, task, location), then any
 * reference that could not be attributed to a task.
 */
export function missingListText(hits: AssetRefHit[], unmatched: string[]): string {
    const lines = [t("exportMissingListTitle", "缺失文件")];
    const seen = new Set<string>();
    for (const hit of hits) {
        const key = `${hit.path}|${hit.taskId}|${hit.location}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        const where = hit.location === "description"
            ? t("exportMissingRefDescription", "描述")
            : t("exportMissingRefProgress", "进展");
        lines.push(`${hit.path} — ${hit.taskTitle}（${where}）`);
    }
    for (const path of unmatched) {
        lines.push(path);
    }
    return `${lines.join("\n")}\n`;
}

export interface BuildExportPackageInput {
    plan: ExportPackPlan;
    baseName: string;
    fetchAsset: (path: string, signal?: AbortSignal) => Promise<Uint8Array>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
}

function abortError(): DOMException {
    return new DOMException("Export cancelled", "AbortError");
}

/**
 * Fetches every referenced asset and streams the zip: Markdown, the static
 * HTML page, each available asset and — when anything is missing — the
 * missing list. Missing files never abort the export; abort does.
 */
export async function buildExportPackage(
    input: BuildExportPackageInput
): Promise<PackagedExport> {
    const { plan, baseName, fetchAsset, signal, onProgress } = input;
    const total = plan.refs.length;
    const fetched = new Map<string, Uint8Array>();
    const missingPaths = new Set<string>();
    let done = 0;

    for (const path of plan.refs) {
        if (signal?.aborted) {
            throw abortError();
        }
        try {
            const data = await fetchAsset(path, signal);
            if (signal?.aborted) {
                throw abortError();
            }
            fetched.set(path, data);
        } catch (error) {
            if (signal?.aborted || (error as { name?: string } | null)?.name === "AbortError") {
                throw abortError();
            }
            missingPaths.add(path);
        }
        done += 1;
        // Reading progress counts missing files too, so it reaches N/N.
        onProgress?.(done, total);
    }

    const missingHits = plan.hits.filter((hit) => missingPaths.has(hit.path));
    const unmatchedMissing = plan.unmatched.filter((path) => missingPaths.has(path));
    const entries: ZipEntry[] = [
        { name: `${baseName}.md`, data: new TextEncoder().encode(plan.markdown) },
        { name: `${baseName}.html`, data: new TextEncoder().encode(buildExportHtml(plan.doc)) }
    ];
    let bytes = 0;
    for (const path of plan.refs) {
        const data = fetched.get(path);
        if (data !== undefined) {
            entries.push({ name: path, data });
            bytes += data.length;
        }
    }
    if (missingHits.length > 0 || unmatchedMissing.length > 0) {
        entries.push({
            name: t("exportMissingFileName", "缺失文件.txt"),
            data: new TextEncoder().encode(missingListText(missingHits, unmatchedMissing))
        });
    }

    const zip = await buildZip({ entries, signal });
    return {
        zip,
        fileName: `${baseName}.zip`,
        fileCount: fetched.size,
        missingCount: missingPaths.size,
        bytes,
        missingHits,
        unmatchedMissing
    };
}
