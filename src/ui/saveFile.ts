/**
 * Cross-environment save helper for generated Markdown.
 *
 * In a browser the File System Access picker lets the user choose a location;
 * when it is unavailable (or denied) an anchor download is the fallback. In
 * Electron the anchor download is used directly because Electron's download
 * handler shows the native Save As dialog, while the picker's write
 * permission can be denied.
 */

export type SaveResult = "saved" | "cancelled";

interface SaveFilePickerOptions {
    suggestedName: string;
    types: Array<{
        description: string;
        accept: Record<string, string[]>;
    }>;
}

interface WritableFileStream {
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
}

interface FileSystemFileHandle {
    createWritable(): Promise<WritableFileStream>;
}

interface WindowWithSavePicker extends Window {
    showSaveFilePicker?: (
        options: SaveFilePickerOptions
    ) => Promise<FileSystemFileHandle>;
}

export function isElectron(): boolean {
    return (
        typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent)
    );
}

function triggerDownload(fileName: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
    } finally {
        // Revoke on the next tick so the click has consumed the URL.
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }
}

export interface SaveBlobOptions {
    mimeType: string;
    extension: string;
    description?: string;
}

/**
 * Saves an arbitrary Blob (Markdown text or a zip) through the picker or the
 * anchor fallback. Cancel semantics stay the same as the text helper.
 */
export async function saveBlobFile(
    fileName: string,
    blob: Blob,
    options: SaveBlobOptions
): Promise<SaveResult> {
    const windowWithPicker = window as WindowWithSavePicker;
    const picker = windowWithPicker.showSaveFilePicker;
    if (!isElectron() && typeof picker === "function") {
        try {
            const handle = await picker.call(windowWithPicker, {
                suggestedName: fileName,
                types: [
                    {
                        description: options.description ?? options.mimeType,
                        // The picker wants a bare MIME type; the Blob keeps
                        // parameters such as `;charset=utf-8`.
                        accept: {
                            [options.mimeType.split(";")[0].trim()]: [options.extension]
                        }
                    }
                ]
            });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            return "saved";
        } catch (err) {
            // A deliberate cancel must not silently download instead. Any
            // other failure (permission, unsupported handle) falls through.
            if ((err as { name?: string } | null)?.name === "AbortError") {
                return "cancelled";
            }
        }
    }
    triggerDownload(fileName, blob);
    return "saved";
}

export async function saveTextFile(
    fileName: string,
    text: string
): Promise<SaveResult> {
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    return saveBlobFile(fileName, blob, {
        mimeType: "text/markdown;charset=utf-8",
        extension: ".md",
        description: "Markdown"
    });
}
