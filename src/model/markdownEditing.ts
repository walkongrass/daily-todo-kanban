/**
 * Pure Markdown editing transforms behind the rich-text toolbar.
 *
 * Every command acts on the current selection, or on the caret's line when
 * nothing is selected. The result carries the new text and the selection to
 * restore in the textarea; clicking the same command again reverts it where
 * the syntax allows a clean toggle (headings, lists, bold, italic).
 */

export type MarkdownCommand = "heading" | "bold" | "italic" | "ul" | "ol" | "link";

export interface MarkdownEditResult {
    text: string;
    /** Selection start after the command (the caret when start === end). */
    start: number;
    /** Selection end after the command. */
    end: number;
}

export interface MarkdownEditOptions {
    /** Placeholder text used when a link is inserted with no selection. */
    linkText?: string;
}

const DEFAULT_LINK_TEXT = "链接文字";
const LINK_URL = "https://";

interface LineRegion {
    /** Offset of the first line start. */
    ls: number;
    /** Offset of the last line end (before its newline). */
    le: number;
}

function lineRegion(text: string, start: number, end: number): LineRegion {
    const ls = text.lastIndexOf("\n", start - 1) + 1;
    // A selection that ends right after a newline does not include the next line.
    const e = end > start && text.charAt(end - 1) === "\n" ? end - 1 : end;
    let le = text.indexOf("\n", e);
    if (le === -1) {
        le = text.length;
    }
    return { ls, le };
}

/**
 * Rewrites every line covered by the selection as one block, then selects the
 * rewritten region so a second click can revert it.
 */
function mapRegionLines(
    text: string,
    start: number,
    end: number,
    fn: (lines: string[]) => string
): MarkdownEditResult {
    const r = lineRegion(text, start, end);
    const changed = fn(text.slice(r.ls, r.le).split("\n"));
    return {
        text: text.slice(0, r.ls) + changed + text.slice(r.le),
        start: r.ls,
        end: r.ls + changed.length
    };
}

/**
 * Applies one toolbar command to `text` with the given selection.
 */
export function applyMarkdownCommand(
    command: MarkdownCommand,
    text: string,
    selectionStart: number,
    selectionEnd: number,
    options: MarkdownEditOptions = {}
): MarkdownEditResult {
    const start = Math.max(0, Math.min(selectionStart, text.length));
    const end = Math.max(start, Math.min(selectionEnd, text.length));
    const sel = text.slice(start, end);
    const before = text.slice(0, start);
    const after = text.slice(end);

    if (command === "bold") {
        if (start === end) {
            return { text: `${before}****${after}`, start: start + 2, end: start + 2 };
        }
        if (sel.length >= 4 && sel.startsWith("**") && sel.endsWith("**")) {
            return {
                text: before + sel.slice(2, -2) + after,
                start,
                end: start + sel.length - 4
            };
        }
        if (before.endsWith("**") && after.startsWith("**")) {
            return {
                text: before.slice(0, -2) + sel + after.slice(2),
                start: start - 2,
                end: end - 2
            };
        }
        return {
            text: `${before}**${sel}**${after}`,
            start: start + 2,
            end: end + 2
        };
    }

    if (command === "italic") {
        if (start === end) {
            return { text: `${before}**${after}`, start: start + 1, end: start + 1 };
        }
        const selSingle =
            sel.length >= 2 &&
            sel.startsWith("*") &&
            sel.endsWith("*") &&
            !sel.startsWith("**") &&
            !sel.endsWith("**");
        if (selSingle) {
            return {
                text: before + sel.slice(1, -1) + after,
                start,
                end: start + sel.length - 2
            };
        }
        const beforeSingle = before.endsWith("*") && !before.endsWith("**");
        const afterSingle = after.startsWith("*") && !after.startsWith("**");
        if (beforeSingle && afterSingle) {
            return {
                text: before.slice(0, -1) + sel + after.slice(1),
                start: start - 1,
                end: end - 1
            };
        }
        return {
            text: `${before}*${sel}*${after}`,
            start: start + 1,
            end: end + 1
        };
    }

    if (command === "heading") {
        return mapRegionLines(text, start, end, (lines) => {
            const nonEmpty = lines.filter((line) => line.trim() !== "");
            const allH2 =
                nonEmpty.length > 0 && nonEmpty.every((line) => line.startsWith("## "));
            if (allH2) {
                return lines
                    .map((line) => (line.startsWith("## ") ? line.slice(3) : line))
                    .join("\n");
            }
            return lines
                .map((line) => {
                    if (line.trim() === "") {
                        return line;
                    }
                    return `## ${line.replace(/^#{1,6}\s+/, "")}`;
                })
                .join("\n");
        });
    }

    if (command === "ul") {
        return mapRegionLines(text, start, end, (lines) => {
            const nonEmpty = lines.filter((line) => line.trim() !== "");
            const allUl =
                nonEmpty.length > 0 && nonEmpty.every((line) => line.startsWith("- "));
            if (allUl) {
                return lines.map((line) => (line.startsWith("- ") ? line.slice(2) : line)).join("\n");
            }
            return lines
                .map((line) => {
                    if (line.trim() === "") {
                        return line;
                    }
                    return `- ${line.replace(/^(-|\d+\.)\s+/, "")}`;
                })
                .join("\n");
        });
    }

    if (command === "ol") {
        return mapRegionLines(text, start, end, (lines) => {
            const nonEmpty = lines.filter((line) => line.trim() !== "");
            const allOl =
                nonEmpty.length > 0 && nonEmpty.every((line) => /^\d+\.\s+/.test(line));
            if (allOl) {
                return lines.map((line) => line.replace(/^\d+\.\s+/, "")).join("\n");
            }
            let n = 0;
            return lines
                .map((line) => {
                    if (line.trim() === "") {
                        return line;
                    }
                    n += 1;
                    return `${n}. ${line.replace(/^(-|\d+\.)\s+/, "")}`;
                })
                .join("\n");
        });
    }

    if (command === "link") {
        const linkText = options.linkText ?? DEFAULT_LINK_TEXT;
        if (start === end) {
            const insertion = `[${linkText}](${LINK_URL})`;
            const urlStart = start + `[${linkText}](`.length;
            return {
                text: before + insertion + after,
                start: urlStart,
                end: urlStart + LINK_URL.length
            };
        }
        const replacement = `[${sel}](${LINK_URL})`;
        const urlStart = start + lenOf(`[${sel}](`);
        return {
            text: before + replacement + after,
            start: urlStart,
            end: urlStart + LINK_URL.length
        };
    }

    return { text, start, end };
}

function lenOf(value: string): number {
    return value.length;
}
