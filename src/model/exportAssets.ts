import type { ExportDoc } from "@/model/export";

/** One place in the export document that references an asset. */
export interface AssetRefHit {
    path: string;
    taskId: string;
    taskTitle: string;
    location: "description" | "progress";
}

const ASSET_PREFIX = "assets/";

function hasParentSegment(path: string): boolean {
    return path.split("/").some((segment) => segment === "..");
}

/**
 * Normalizes a Markdown link destination into a canonical `assets/…` path.
 * Accepts angle-bracket destinations and percent-encoding, strips one
 * leading slash, and rejects anything that could escape the asset folder:
 * backslashes, `..` segments (before or after decoding) and malformed
 * percent escapes. Non-asset destinations (including http/https) return null.
 */
export function parseAssetDestination(
    raw: string
): { path: string; leadingSlash: boolean } | null {
    let value = raw.trim();
    if (value.startsWith("<") && value.endsWith(">")) {
        value = value.slice(1, -1).trim();
    }
    let leadingSlash = false;
    if (value.startsWith("/")) {
        leadingSlash = true;
        value = value.slice(1);
    }
    if (value === "" || value.includes("\\") || hasParentSegment(value)) {
        return null;
    }
    let decoded: string;
    try {
        decoded = decodeURIComponent(value);
    } catch {
        return null;
    }
    if (decoded.includes("\\") || hasParentSegment(decoded)) {
        return null;
    }
    if (!decoded.startsWith(ASSET_PREFIX)) {
        return null;
    }
    return { path: decoded, leadingSlash };
}

/** Percent-encodes each path segment; shared by HTML attributes and asset URLs. */
export function encodeAssetPath(path: string): string {
    return path
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

const FENCE_OPEN_RE = /^(`{3,}|~{3,})/;

function fenceOpenMarker(line: string): string | null {
    const match = FENCE_OPEN_RE.exec(line.trimStart());
    return match === null ? null : match[1];
}

/** A closing fence needs the same character, at least the opener's length, and nothing else. */
function closesFence(line: string, marker: string): boolean {
    const match = /^(`{3,}|~{3,})\s*$/.exec(line.trimStart());
    return (
        match !== null &&
        match[1][0] === marker[0] &&
        match[1].length >= marker.length
    );
}

/**
 * Removes fenced code blocks and inline code spans before link scanning.
 * Fence-aware: a four-backtick fence may quote a three-backtick one, an info
 * string (` ```js `) is part of the opener, and only a bare marker line of the
 * same character and length closes. An unclosed fence runs to the end.
 */
function stripCode(text: string): string {
    const kept: string[] = [];
    let fence: string | null = null;
    for (const line of text.split("\n")) {
        if (fence !== null) {
            if (closesFence(line, fence)) {
                fence = null;
            }
            continue;
        }
        const opener = fenceOpenMarker(line);
        if (opener !== null) {
            fence = opener;
            continue;
        }
        kept.push(line);
    }
    return kept.join("\n").replace(/(`+)([^`]*?)\1/g, "");
}

const LINK_RE = /(!?)\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/g;

/**
 * Ordered unique `assets/…` paths referenced by Markdown images and links.
 * Fenced code blocks and inline code are ignored so example paths are never
 * packaged or reported missing; http(s) destinations are not asset refs.
 */
export function extractAssetRefs(markdown: string): string[] {
    const text = stripCode(markdown);
    const refs: string[] = [];
    const seen = new Set<string>();
    for (const match of text.matchAll(LINK_RE)) {
        const parsed = parseAssetDestination(match[3]);
        if (parsed === null || seen.has(parsed.path)) {
            continue;
        }
        seen.add(parsed.path);
        refs.push(parsed.path);
    }
    return refs;
}

/** References with no matching hit, in ref order (attribution fallback). */
export function diffAssetRefs(refs: string[], hits: AssetRefHit[]): string[] {
    const covered = new Set(hits.map((hit) => hit.path));
    return refs.filter((ref) => !covered.has(ref));
}

/**
 * Scans the export doc for asset references and attributes each one to the
 * task and the description/update it came from, preserving encounter order
 * and deduping by (path, task, location).
 */
export function collectDocAssetHits(doc: ExportDoc): AssetRefHit[] {
    const hits: AssetRefHit[] = [];
    const seen = new Set<string>();
    const push = (
        path: string,
        taskId: string,
        taskTitle: string,
        location: AssetRefHit["location"]
    ): void => {
        const key = `${path}|${taskId}|${location}`;
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        hits.push({ path, taskId, taskTitle, location });
    };

    for (const day of doc.days) {
        for (const view of day.tasks) {
            const taskId = view.task.id;
            const taskTitle = view.task.title;
            for (const path of extractAssetRefs(view.description)) {
                push(path, taskId, taskTitle, "description");
            }
            for (const log of view.logs) {
                for (const path of extractAssetRefs(log.content)) {
                    push(path, taskId, taskTitle, "progress");
                }
                if (log.body !== undefined) {
                    for (const path of extractAssetRefs(log.body)) {
                        push(path, taskId, taskTitle, "progress");
                    }
                }
                for (const image of log.images) {
                    push(image, taskId, taskTitle, "progress");
                }
            }
        }
    }
    return hits;
}
