import { mount, unmount } from "svelte";
import type { IProtyle } from "siyuan";
import { getDailyNoteDate } from "@/model/dailyNote";
import { dailyNoteAttrToDate } from "@/model/dates";
import type { DateStr } from "@/model/dates";
import StripHost from "@/ui/StripHost.svelte";

export interface DailyNoteInfo {
    docId: string;
    date: DateStr;
}

export interface InjectStripOptions {
    protyle: IProtyle;
    info: DailyNoteInfo;
    includeDone: boolean;
    collapsed: boolean;
    onToggleCollapse(): void;
    onToggleDone(taskId: string, done: boolean): void;
    onOpenTask(taskId: string): void;
}

interface StripEntry {
    container: HTMLElement;
    app: Record<string, any>;
    destroy(): void;
}

// One strip per document. The container lives outside the editable wysiwyg
// area, as a sibling before it, so it never becomes document data.
const strips = new Map<string, StripEntry>();

/**
 * Reads the daily-note marker (`custom-dailynote-YYYYMMDD`) from the loaded
 * document's IAL. This is a pure read: no kernel API call is made, so it is
 * safe to call on every protyle event.
 */
export function getDailyNoteInfo(protyle: IProtyle): DailyNoteInfo | null {
    const ial = protyle.background?.ial;
    if (!ial) {
        return null;
    }

    let date: DateStr | null = null;
    for (const [name, value] of Object.entries(ial)) {
        const parsed = dailyNoteAttrToDate(name, String(value));
        if (parsed !== null) {
            date = parsed;
            break;
        }
    }
    if (date === null) {
        return null;
    }

    const docId = protyle.block?.rootID || String(ial.id ?? "");
    if (!docId) {
        return null;
    }

    return { docId, date };
}

/**
 * Resolves whether `protyle` shows a daily note, with the attribute-read
 * fallback required by the design (§7.6).
 *
 * The loaded IAL is preferred: it costs no kernel call. When it is missing or
 * does not carry a `custom-dailynote-*` attribute (a document opened before
 * the attribute was indexed, for example), the document's attributes are read
 * by `block.rootID`. Without a document ID there is nothing to look up and no
 * fallback is possible.
 */
export async function resolveDailyNoteInfo(
    protyle: IProtyle
): Promise<DailyNoteInfo | null> {
    const fromIal = getDailyNoteInfo(protyle);
    if (fromIal !== null) {
        return fromIal;
    }

    const docId = protyle.block?.rootID;
    if (!docId) {
        return null;
    }
    const date = await getDailyNoteDate(docId);
    if (date === null) {
        return null;
    }
    return { docId, date };
}

/**
 * Inserts the cross-day strip container before `protyle.wysiwyg.element` and
 * mounts `StripHost` into it. Returns `null` when the document already has a
 * strip or when the editor element has no parent to insert before.
 */
export function injectStrip(options: InjectStripOptions): { destroy(): void } | null {
    const { protyle, info } = options;
    if (strips.has(info.docId)) {
        return null;
    }

    const wysiwygElement = protyle.wysiwyg?.element;
    const parent = wysiwygElement?.parentElement;
    if (!wysiwygElement || !parent) {
        return null;
    }

    const container = document.createElement("div");
    container.className = "todo-strip";
    container.dataset.todoStripFor = info.docId;
    parent.insertBefore(container, wysiwygElement);

    let app: Record<string, any>;
    try {
        app = mount(StripHost, {
            target: container,
            props: {
                docId: info.docId,
                docDate: info.date,
                includeDone: options.includeDone,
                collapsed: options.collapsed,
                onToggleCollapse: options.onToggleCollapse,
                onToggleDone: options.onToggleDone,
                onOpenTask: options.onOpenTask
            }
        });
    } catch (error) {
        container.remove();
        throw error;
    }

    let destroyed = false;
    const destroy = (): void => {
        if (destroyed) {
            return;
        }
        destroyed = true;
        void unmount(app);
        container.remove();
        if (strips.get(info.docId)?.destroy === destroy) {
            strips.delete(info.docId);
        }
    };

    strips.set(info.docId, { container, app, destroy });
    return { destroy };
}

/** Unmounts and removes the strip for `docId`, if one is injected. */
export function removeStrip(docId: string): void {
    strips.get(docId)?.destroy();
}

/** Unmounts and removes every injected strip (plugin unload, document switch). */
export function removeAllStrips(): void {
    for (const entry of [...strips.values()]) {
        entry.destroy();
    }
}
