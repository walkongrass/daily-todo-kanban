/**
 * Image helpers for task descriptions and progress logs.
 *
 * Images live in the SiYuan asset store (`data/assets/`) and are referenced
 * from notes as Markdown (`![](assets/...)`). This module owns the pure parts:
 * file validation, reference formatting/parsing, and the cursor-aware insert /
 * line-aware remove used by the description editor. Kernel I/O lives in
 * `api.ts` (upload) and `model/logs.ts` (log image blocks).
 */

/** Upload limit per image (5MB). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
    "image/png",
    "image/jpeg",
    "image/webp"
]);

export type ImageValidationError = "imageTypeError" | "imageSizeError";

export interface ImageFileInfo {
    type: string;
    size: number;
    name?: string;
}

/**
 * Returns the message key for an unsupported file, or null when the file may
 * be uploaded. Type is checked first so a wrong-type file gets the actionable
 * message even when it is also oversized.
 */
export function validateImageFile(file: ImageFileInfo): ImageValidationError | null {
    if (!IMAGE_MIME_TYPES.has(file.type)) {
        return "imageTypeError";
    }
    if (file.size > MAX_IMAGE_BYTES) {
        return "imageSizeError";
    }
    return null;
}

/** Megabytes with one decimal, for the size message (`{size}`MB). */
export function formatImageSize(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(1);
}

/** Markdown reference for a kernel asset path (`assets/xxx.png`). */
export function imageRefMarkdown(asset: string, alt = ""): string {
    return `![${alt}](${asset})`;
}

/** Same-origin URL the plugin webview can load an asset from. */
export function imageAssetUrl(asset: string): string {
    return asset.startsWith("/") ? asset : `/${asset}`;
}

export interface StandaloneImage {
    alt: string;
    asset: string;
}

/**
 * A reference is "standalone" when it is the only content of a line, which is
 * the shape the description editor inserts and the only shape rendered as an
 * image. Anything else stays plain text.
 */
const STANDALONE_IMAGE_RE = /^\s*!\[([^\]]*)\]\((assets\/[^)\s]+)\)\s*$/;

/** Parses a block whose whole Markdown content is one image reference. */
export function parseStandaloneImage(markdown: string): StandaloneImage | null {
    if (markdown.includes("\n")) {
        return null;
    }
    const match = STANDALONE_IMAGE_RE.exec(markdown);
    return match ? { alt: match[1], asset: match[2] } : null;
}

export interface DescriptionImageRef extends StandaloneImage {
    /** Zero-based line index in the description text. */
    line: number;
}

/** Standalone image references of a description, in display order. */
export function parseDescriptionImages(text: string): DescriptionImageRef[] {
    const refs: DescriptionImageRef[] = [];
    text.split("\n").forEach((line, index) => {
        const match = STANDALONE_IMAGE_RE.exec(line);
        if (match) {
            refs.push({ line: index, alt: match[1], asset: match[2] });
        }
    });
    return refs;
}

/** Number of standalone image references (the description half of n/9). */
export function countImageRefs(text: string): number {
    return parseDescriptionImages(text).length;
}

/**
 * Description text with standalone image lines removed, for compact previews
 * (task cards). Mixed lines that merely contain a reference stay as written,
 * matching the parse rule that only a whole-line reference is an image.
 */
export function descriptionTextWithoutImages(text: string): string {
    return text
        .split("\n")
        .filter((line) => STANDALONE_IMAGE_RE.exec(line) === null)
        .join("\n")
        .trim();
}

/** One description image as the editor keeps it (no line anchoring). */
export interface DescriptionImage {
    alt: string;
    asset: string;
}

/**
 * Joins the description text and its image references for storage: the text
 * (trimmed) first, then one standalone reference per line. This is the inverse
 * split of `descriptionTextWithoutImages` + `parseDescriptionImages`.
 */
export function composeDescription(text: string, images: DescriptionImage[]): string {
    const body = text.trim();
    const refs = images.map((image) => imageRefMarkdown(image.asset, image.alt));
    return [body, ...refs].filter((part) => part !== "").join("\n");
}

export interface InsertImageResult {
    text: string;
    /** Caret position after the inserted reference. */
    cursor: number;
}

/**
 * Inserts a standalone image reference at the caret. Newlines are added only
 * where the caret is not already at a line boundary, so the reference always
 * owns its line and the caret lands right after it.
 */
export function insertImageRef(
    text: string,
    cursor: number,
    asset: string
): InsertImageResult {
    const clamped = Math.max(0, Math.min(cursor, text.length));
    const before = text.slice(0, clamped);
    const after = text.slice(clamped);
    const ref = imageRefMarkdown(asset);
    const prefix = before === "" || before.endsWith("\n") ? "" : "\n";
    const suffix = after === "" || after.startsWith("\n") ? "" : "\n";
    return {
        text: `${before}${prefix}${ref}${suffix}${after}`,
        cursor: before.length + prefix.length + ref.length
    };
}

export interface RemoveImageResult {
    text: string;
    removed: boolean;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Removes the first reference to `asset`. A standalone reference line is
 * dropped with its newline; an inline reference is cut out of the line, which
 * otherwise stays (its surrounding spacing collapsed). Removing an asset that
 * is not referenced is a no-op.
 */
export function removeImageRef(text: string, asset: string): RemoveImageResult {
    const escaped = escapeRegExp(asset);
    const lineRe = new RegExp(`^\\s*!\\[[^\\]]*\\]\\(${escaped}\\)\\s*$`);
    const lines = text.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
        if (lineRe.test(lines[index])) {
            lines.splice(index, 1);
            return { text: lines.join("\n"), removed: true };
        }
    }
    const inlineRe = new RegExp(`!\\[[^\\]]*\\]\\(${escaped}\\)`);
    if (inlineRe.test(text)) {
        const next = text
            .replace(inlineRe, "")
            .replace(/[ \t]+/g, " ")
            .replace(/[ \t]+$/gm, "");
        return { text: next, removed: true };
    }
    return { text, removed: false };
}

export interface ImageRefOccurrence extends StandaloneImage {
    /** Character offset of the reference in the text. */
    index: number;
}

/**
 * Every image reference in the text, standalone or inline, in display order.
 * Used by the conclusion editor's image strip and lightbox, which map all
 * references rather than only the standalone lines of a task description.
 */
export function parseImageRefs(text: string): ImageRefOccurrence[] {
    const refs: ImageRefOccurrence[] = [];
    const re = /!\[([^\]]*)\]\((assets\/[^)\s]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
        refs.push({ alt: match[1], asset: match[2], index: match.index });
    }
    return refs;
}
