import { getLocale, t } from "@/i18n";
import type { ExportDoc, ExportTaskView } from "@/model/export";
import { encodeAssetPath, parseAssetDestination } from "@/model/exportAssets";

/** Escapes text for HTML text nodes and attributes (`&` must go first). */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const LINK_RE = /(!?)\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/g;

const INLINE_CODE_RE = /(`+)([^`]*?)\1/g;

/**
 * Inline code spans stay literal (escaped, no link/image parsing) so the page
 * matches the packaging rule that code is never collected. Only the plain
 * text between spans goes through the link renderer.
 */
function renderInline(text: string): string {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(INLINE_CODE_RE)) {
        const index = match.index ?? 0;
        out += renderInlineLinks(text.slice(last, index));
        out += `<code>${escapeHtml(match[2])}</code>`;
        last = index + match[0].length;
    }
    out += renderInlineLinks(text.slice(last));
    return out;
}

/**
 * Applies the **bold** / *italic* whitelist to already-escaped text, so the
 * only tags ever produced are `<strong>` and `<em>` around escaped content.
 */
function renderEmphasis(escaped: string): string {
    return escaped
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
}

/**
 * Renders plain text with a minimal whitelist: asset and http(s) links become
 * anchors, an inline image becomes a link to its asset, **bold** and *italic*
 * become strong/em, everything else is escaped text. Only these schemes can
 * ever become links.
 */
function renderInlineLinks(text: string): string {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(LINK_RE)) {
        const index = match.index ?? 0;
        out += renderEmphasis(escapeHtml(text.slice(last, index)));
        last = index + match[0].length;
        const isImage = match[1] === "!";
        const label = match[2];
        const destination = match[3];
        const parsed = parseAssetDestination(destination);
        if (parsed !== null) {
            const href = escapeHtml(encodeAssetPath(parsed.path));
            const linkText = isImage ? label || parsed.path : label;
            out += `<a href="${href}">${escapeHtml(linkText)}</a>`;
            continue;
        }
        if (/^https?:\/\//i.test(destination)) {
            out += `<a href="${escapeHtml(destination)}">${renderEmphasis(escapeHtml(label || destination))}</a>`;
            continue;
        }
        out += renderEmphasis(escapeHtml(match[0]));
    }
    out += renderEmphasis(escapeHtml(text.slice(last)));
    return out;
}

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)$/;
const UNORDERED_ITEM_RE = /^[-*]\s+(.*)$/;
const ORDERED_ITEM_RE = /^\d+\.\s+(.*)$/;
const ATX_HEADING_RE = /^(#{1,6})\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;
const FENCE_RE = /^(`{3,}|~{3,})/;

/** True when the line closes a fence opened with `marker`. */
function closesFence(line: string, marker: string): boolean {
    const match = /^(`{3,}|~{3,})\s*$/.exec(line.trimStart());
    return (
        match !== null &&
        match[1][0] === marker[0] &&
        match[1].length >= marker.length
    );
}

/**
 * Renders rich task text for the static page: standalone images become
 * `<img>` (relative asset path, encoded then escaped), simple `-`/`*` lists
 * become `<ul>`, numbered lists `<ol>`, other lines inline text joined by
 * `<br>`. No raw HTML from the input is ever emitted.
 */
export function renderRichText(text: string): string {
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const blocks: string[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const fence = FENCE_RE.exec(line.trimStart());
        if (fence !== null) {
            const marker = fence[1];
            const codeLines: string[] = [];
            i += 1;
            while (i < lines.length) {
                if (closesFence(lines[i], marker)) {
                    i += 1;
                    break;
                }
                codeLines.push(lines[i]);
                i += 1;
            }
            blocks.push(
                `<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
            );
            continue;
        }
        const heading = ATX_HEADING_RE.exec(line);
        if (heading !== null) {
            const level = heading[1].length;
            blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
            i += 1;
            continue;
        }
        if (QUOTE_RE.test(line)) {
            const quoteLines: string[] = [];
            while (i < lines.length) {
                const quote = QUOTE_RE.exec(lines[i]);
                if (quote === null) {
                    break;
                }
                quoteLines.push(renderInline(quote[1]));
                i += 1;
            }
            blocks.push(`<blockquote>${quoteLines.join("<br>")}</blockquote>`);
            continue;
        }
        const imageMatch = STANDALONE_IMAGE_RE.exec(line.trim());
        if (imageMatch !== null) {
            const parsed = parseAssetDestination(imageMatch[2]);
            if (parsed !== null) {
                blocks.push(
                    `<img src="${escapeHtml(encodeAssetPath(parsed.path))}" alt="${escapeHtml(imageMatch[1])}">`
                );
                i += 1;
                continue;
            }
        }
        const unordered = UNORDERED_ITEM_RE.exec(line);
        if (unordered !== null) {
            const items: string[] = [];
            while (i < lines.length) {
                const match = UNORDERED_ITEM_RE.exec(lines[i]);
                if (match === null) {
                    break;
                }
                items.push(`<li>${renderInline(match[1])}</li>`);
                i += 1;
            }
            blocks.push(`<ul>${items.join("")}</ul>`);
            continue;
        }
        const ordered = ORDERED_ITEM_RE.exec(line);
        if (ordered !== null) {
            const items: string[] = [];
            while (i < lines.length) {
                const match = ORDERED_ITEM_RE.exec(lines[i]);
                if (match === null) {
                    break;
                }
                items.push(`<li>${renderInline(match[1])}</li>`);
                i += 1;
            }
            blocks.push(`<ol>${items.join("")}</ol>`);
            continue;
        }
        blocks.push(renderInline(line));
        i += 1;
    }
    return blocks.join("<br>");
}

const STYLE = [
    ":root{color-scheme:light dark}",
    'body{margin:0;background:#f6f7f9;color:#1f2328;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6}',
    "main{max-width:860px;margin:0 auto;padding:24px 20px 48px}",
    "h1{font-size:1.5rem;margin:0 0 8px}",
    "h2{font-size:1.15rem;border-bottom:1px solid #d0d7de;padding-bottom:4px;margin:32px 0 8px}",
    "article{background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:14px 16px;margin:14px 0}",
    "h3{font-size:1.02rem;margin:0 0 4px}",
    "h4{font-size:.95rem;margin:12px 0 4px}",
    ".meta{color:#59636e;font-size:.86rem;margin:4px 0}",
    ".private-placeholder{color:#59636e;font-size:.9rem;margin:6px 0}",
    ".rich{margin:8px 0}",
    ".rich img,.log img{max-width:100%;height:auto;border-radius:6px;margin:6px 0}",
    ".log{margin:4px 0;padding-left:20px}",
    ".log li{margin:6px 0}",
    "a{color:#0969da}",
    "@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}article{background:#161b22;border-color:#30363d}h2{border-color:#30363d}.meta{color:#8d96a0}.private-placeholder{color:#8d96a0}a{color:#4493f8}}"
].join("");

function pageLang(): string {
    // The share page follows the plugin UI language, not the browser's.
    return getLocale().toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

function renderTaskArticle(view: ExportTaskView): string {
    const title = view.task.status === "done"
        ? `✓ ${escapeHtml(view.task.title)}`
        : escapeHtml(view.task.title);
    const parts = [
        "<article>",
        `<h3>${title}</h3>`,
        `<p class="meta">${escapeHtml(view.meta)}</p>`
    ];
    if (view.redacted === true) {
        parts.push(
            `<p class="private-placeholder">${escapeHtml(t("exportPrivatePlaceholder", "🔒 隐私任务，内容未导出"))}</p>`
        );
    }
    if (view.description.trim() !== "") {
        parts.push(`<div class="rich">${renderRichText(view.description)}</div>`);
    }
    if (view.logs.length > 0) {
        parts.push(`<h4>${escapeHtml(t("exportLogsHeading", "进展："))}</h4>`);
        parts.push('<ul class="log">');
        for (const log of view.logs) {
            if (log.body !== undefined) {
                parts.push(
                    `<li><div>${renderRichText(log.content)}</div><div>${renderRichText(log.body)}</div></li>`
                );
                continue;
            }
            const images = log.images
                .map((image) => `<img src="${escapeHtml(encodeAssetPath(image))}" alt="">`)
                .join("");
            parts.push(`<li><div>${renderRichText(log.content)}</div>${images}</li>`);
        }
        parts.push("</ul>");
    }
    parts.push("</article>");
    return parts.join("");
}

/**
 * Builds the self-contained share page: static HTML, no scripts and no
 * external resources. Every piece of task text is escaped or goes through
 * the whitelist renderer; asset paths stay relative to the zip root.
 */
export function buildExportHtml(doc: ExportDoc): string {
    const sections = doc.days
        .map((day) => {
            const articles = day.tasks.map((view) => renderTaskArticle(view)).join("");
            return `<section><h2>${escapeHtml(day.date)}</h2>${articles}</section>`;
        })
        .join("");
    const headerLines = [doc.exportedAtLine, doc.rangeLine, doc.summaryLine]
        .map((line) => `<p class="meta">${escapeHtml(line)}</p>`)
        .join("");
    return [
        "<!DOCTYPE html>",
        `<html lang="${pageLang()}">`,
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(doc.title)}</title>`,
        `<style>${STYLE}</style>`,
        "</head>",
        "<body>",
        "<main>",
        `<h1>${escapeHtml(doc.title)}</h1>`,
        headerLines,
        sections,
        "</main>",
        "</body>",
        "</html>"
    ].join("");
}
