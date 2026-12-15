/**
 * Markdown → HTML preview rendering for conclusion-style editors.
 *
 * The SiYuan renderer exposes its own Lute engine as the global `Lute`
 * (`Lute.New().Md2HTML(markdown)`), so previews match how the kernel renders
 * the saved blocks without shipping a second Markdown library. Image sources
 * come out as workspace-relative `assets/…`; the plugin webview serves assets
 * at `/assets/…`, so only that prefix is rewritten. Everything else is mounted
 * as produced by Lute.
 */

interface LuteInstance {
    Md2HTML?(markdown: string): string;
}

interface LuteHost {
    New?: () => LuteInstance;
}

function luteHost(): LuteHost | null {
    const host = (globalThis as { Lute?: LuteHost }).Lute;
    return host !== undefined && host !== null && typeof host.New === "function"
        ? host
        : null;
}

/** Renders `markdown` to HTML, or returns "" when Lute is unavailable. */
export function renderMarkdownHtml(markdown: string): string {
    const host = luteHost();
    if (host === null) {
        return "";
    }
    try {
        const instance = host.New?.();
        if (instance === undefined || typeof instance.Md2HTML !== "function") {
            return "";
        }
        const html = String(instance.Md2HTML(markdown));
        return html.replaceAll('src="assets/', 'src="/assets/');
    } catch {
        return "";
    }
}
