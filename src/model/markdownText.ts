import { unescapeBlockMarkdown } from "@/model/markdown";

/**
 * Plain-text preview of a Markdown description, used by task cards.
 *
 * Strips heading, quote, list and fence markers, unwraps bold/italic/code/
 * strike marks, turns links into their text and drops image references while
 * keeping line breaks. Code lines stay as plain text.
 */
export function markdownToPreviewText(markdown: string): string {
    let text = String(markdown).replace(/\r\n/g, "\n");
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
    text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    text = text.replace(/^\s*(```+|~~~+)\s*[\w+-]*\s*$/gm, "");
    text = text
        .split("\n")
        .map((line) =>
            line
                .replace(/^\s*#{1,6}\s+/, "")
                .replace(/^\s*>\s?/, "")
                .replace(/^\s*[-*+]\s+/, "")
                .replace(/^\s*\d+\.\s+/, "")
        )
        .join("\n");
    text = text
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/~~([^~]+)~~/g, "$1");
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .join("\n");
}

/**
 * Removes fenced code blocks and inline code spans before scanning for images,
 * so example references inside code never become thumbnails.
 */
function stripCode(markdown: string): string {
    const kept: string[] = [];
    let fence: string | null = null;
    for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
        if (fence !== null) {
            const close = /^(`{3,}|~{3,})\s*$/.exec(line.trimStart());
            if (close !== null && close[1][0] === fence[0] && close[1].length >= fence.length) {
                fence = null;
            }
            continue;
        }
        const open = /^(`{3,}|~{3,})/.exec(line.trimStart());
        if (open !== null) {
            fence = open[1];
            continue;
        }
        kept.push(line);
    }
    return kept.join("\n").replace(/(`+)([^`]*?)\1/g, "");
}

export interface MarkdownImageRef {
    alt: string;
    asset: string;
}

/**
 * Ordered unique Markdown image references in the text ({alt, asset}),
 * ignoring code blocks, plain links and external images.
 */
export function extractMarkdownImages(markdown: string): MarkdownImageRef[] {
    const text = stripCode(markdown);
    const refs: MarkdownImageRef[] = [];
    const seen = new Set<string>();
    const re = /!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/g;
    for (const match of text.matchAll(re)) {
        let raw = match[2].trim();
        if (raw.startsWith("<") && raw.endsWith(">")) {
            raw = raw.slice(1, -1).trim();
        }
        if (raw.startsWith("/")) {
            raw = raw.slice(1);
        }
        let asset: string;
        try {
            asset = decodeURIComponent(raw);
        } catch {
            continue;
        }
        if (
            !asset.startsWith("assets/") ||
            asset.includes("\\") ||
            asset.split("/").includes("..") ||
            seen.has(asset)
        ) {
            continue;
        }
        seen.add(asset);
        refs.push({ alt: match[1], asset });
    }
    return refs;
}

export interface DescriptionBlock {
    type: string;
    markdown?: string;
}

/**
 * Rebuilds a task description from its `custom-todo-desc=1` child blocks.
 *
 * Legacy descriptions are one escaped paragraph, so they are unescaped; new
 * descriptions are multiple blocks joined with blank lines (block markdown
 * already carries its own formatting). A single non-paragraph block belongs
 * to the new format.
 */
export function readDescriptionFromBlocks(blocks: ReadonlyArray<DescriptionBlock>): string {
    if (blocks.length === 0) {
        return "";
    }
    if (blocks.length === 1 && blocks[0].type === "p") {
        return unescapeBlockMarkdown(blocks[0].markdown ?? "");
    }
    return blocks
        .map((block) => (block.markdown ?? "").trim())
        .filter((markdown) => markdown !== "")
        .join("\n\n");
}
