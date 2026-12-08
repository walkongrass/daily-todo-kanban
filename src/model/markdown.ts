/**
 * Line-level block Markdown detection and escaping for plain-text fields that
 * the kernel stores inside a single paragraph.
 *
 * The kernel parses a paragraph's markdown as a block document, so an
 * unescaped line-leading construct (`1. ordered`, `- bullet`, `# heading`, a
 * fence, a table row, ...) becomes a separate block. Task descriptions must
 * stay one `p` block, so the save path escapes the leading marker with a
 * backslash (`1.` becomes `1\.`), which CommonMark renders as the original
 * literal text. The loader strips that escape again so the UI only ever sees
 * display text.
 *
 * Kernel probe (SiYuan 3.8.12): `appendBlock` with `1\. ordered` stores a
 * `type='p'` block whose `blocks.markdown` keeps the backslash, and
 * `updateBlock` keeps the same paragraph block id; the same input without the
 * escape becomes an ordered list block (`type='l'`). Escaped `-`, `#`, `>`,
 * `|`, fences, `=`, `<` and `$` lines likewise stay paragraphs.
 */

/**
 * True when `line` starts (or, for underline/break rows, consists of) a
 * block-level Markdown construct that the kernel would turn into a block
 * other than the enclosing paragraph. `line` must already be trimmed.
 *
 * List markers and ATX headings require whitespace or end-of-line after the
 * marker, so inline punctuation such as "-5 degrees", "+1 degree",
 * "#hashtag" and "*bold*" stays ordinary text. Blockquotes, fences, tables,
 * thematic breaks, setext underlines, HTML blocks and math blocks are
 * block-level regardless: the kernel would split the paragraph, leaving all
 * but the first block untagged (invisible to the loader and cascade-deletable
 * on a later rebuild).
 */
export function isBlockMarkdownLine(line: string): boolean {
    // List item, ordered list item or ATX heading (`- item`, `1. item`,
    // `# heading`). Markers require whitespace/EOL so "-5", "1.5" and
    // "#tag" stay ordinary text.
    if (/^(?:[-+*](?:\s|$)|\d+[.)](?:\s|$)|#{1,6}(?:\s|$))/.test(line)) {
        return true;
    }
    // Blockquote: `>quote` is a blockquote too.
    if (line.startsWith(">")) {
        return true;
    }
    // Fenced code block.
    if (line.startsWith("```") || line.startsWith("~~~")) {
        return true;
    }
    // Table row.
    if (line.startsWith("|")) {
        return true;
    }
    // Thematic break: three or more of the same marker, spaces allowed.
    if (/^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
        return true;
    }
    // Setext heading underline (`===`, `---`, and longer runs).
    if (/^(?:=+|-+)$/.test(line)) {
        return true;
    }
    // GFM table delimiter row, with or without outer pipes.
    if (isTableDelimiterRow(line)) {
        return true;
    }
    // HTML block: comment, declaration, processing instruction or tag.
    if (/^<[A-Za-z/!?]/.test(line)) {
        return true;
    }
    // SiYuan math block.
    if (line.startsWith("$$")) {
        return true;
    }
    return false;
}

/**
 * True for a GFM table delimiter row such as `| --- | :---: |`, `--- | ---`
 * or `:-- | --:`. A row without any pipe is only a table delimiter when it
 * carries an alignment colon; hyphen-only lines are already handled as
 * thematic breaks/setext underlines.
 */
function isTableDelimiterRow(line: string): boolean {
    const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|");
    if (cells.length < 2) {
        // A single cell is still a delimiter row when the line had a pipe
        // (`---|`, `--- |` or `| --- |`). Without any pipe only an alignment
        // colon makes it a delimiter; a bare hyphen-only line is already a
        // thematic break/setext underline.
        return (
            /^\s*:?-+:?\s*$/.test(cells[0]) &&
            (line.includes("|") || line.includes(":"))
        );
    }
    return cells.every((cell) => /^\s*:?-+:?\s*$/.test(cell));
}

/**
 * Escapes the leading block-level Markdown marker on a single line so the
 * kernel keeps it inside the paragraph. Lines that are already plain text are
 * returned unchanged, including inline punctuation such as "-5 degrees" and
 * lines that are already escaped.
 */
export function escapeBlockMarkdownLine(line: string): string {
    if (!isBlockMarkdownLine(line)) {
        return line;
    }
    // An ordered marker must escape the `.`/`)` after the digits: a backslash
    // before a digit is not a CommonMark escape, so `\1. item` would render
    // the backslash literally and leave the marker intact.
    const ordered = /^(\d+)([.)])/.exec(line);
    if (ordered) {
        return `${ordered[1]}\\${ordered[2]}${line.slice(ordered[0].length)}`;
    }
    // Every other construct starts with an ASCII punctuation character, which
    // a backslash escapes.
    return `\\${line}`;
}

/**
 * Reverses {@link escapeBlockMarkdownLine} on a line loaded from stored
 * markdown.
 *
 * A backslash is only removed when the stored line is exactly the escaper's
 * output for the candidate. This keeps ordinary text (`\-5 degrees`,
 * `a \- b`) and backslash-before-digit forms (`\1. item`, `\12. item`) as
 * typed: a backslash before a digit is not a CommonMark escape, so the
 * escaper never produces those forms and the rendered document still shows
 * the backslash.
 */
export function unescapeBlockMarkdownLine(line: string): string {
    const ordered = /^(\d+)\\([.)])/.exec(line);
    if (ordered) {
        const candidate = `${ordered[1]}${ordered[2]}${line.slice(ordered[0].length)}`;
        if (escapeBlockMarkdownLine(candidate) === line) {
            return candidate;
        }
    }
    if (line.startsWith("\\")) {
        const candidate = line.slice(1);
        if (escapeBlockMarkdownLine(candidate) === line) {
            return candidate;
        }
    }
    return line;
}

/** Applies {@link escapeBlockMarkdownLine} to every line of `text`. */
export function escapeBlockMarkdown(text: string): string {
    return text.split("\n").map(escapeBlockMarkdownLine).join("\n");
}

/** Applies {@link unescapeBlockMarkdownLine} to every line of `text`. */
export function unescapeBlockMarkdown(text: string): string {
    return text.split("\n").map(unescapeBlockMarkdownLine).join("\n");
}
