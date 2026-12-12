import { saveExportFile } from "siyuan";
import { parseAssetUploadResponse } from "@/api";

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

export type MobileSaveResult = "saved" | "cancelled" | "unavailable";

export interface MobileSaveDeps {
    upload?(fileName: string, blob: Blob): Promise<string>;
    saveExport?(uri: string): Promise<"success" | "canceled" | "error">;
    removeAsset?(path: string): Promise<void>;
    now?: Date;
    random?(): number;
}

/**
 * A collision-proof asset name for one export: base-time-random.ext. Two
 * exports in the same second still get different names.
 */
export function uniqueAssetName(
    fileName: string,
    now: Date = new Date(),
    random: () => number = Math.random
): string {
    const dot = fileName.lastIndexOf(".");
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : "";
    const pad = (value: number): string => String(value).padStart(2, "0");
    const stamp =
        `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
        `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const suffix = Math.floor(random() * 36 ** 4)
        .toString(36)
        .padStart(4, "0")
        .slice(-4);
    return `${base}-${stamp}-${suffix}${extension}`;
}

async function uploadAsset(fileName: string, blob: Blob): Promise<string> {
    const form = new FormData();
    form.append("assetsDirPath", "/assets/");
    form.append("file[]", blob, fileName);
    const response = await fetch("/api/asset/upload", { method: "POST", body: form });
    const payload = await response.json().catch(() => null);
    return parseAssetUploadResponse(payload);
}

async function bridgeSave(uri: string): Promise<"success" | "canceled" | "error"> {
    // The published types say void; the app returns a status used by cancel
    // handling (compatibility.ts TSaveExportFileResult).
    const result = (await (
        saveExportFile as unknown as (
            uri: string
        ) => Promise<{ status?: string } | void>
    )(uri)) as { status?: string } | void;
    const status = result?.status;
    if (status === "canceled") {
        return "canceled";
    }
    if (status === "error") {
        return "error";
    }
    return "success";
}

async function removeAsset(path: string): Promise<void> {
    await fetch("/api/asset/removeUnusedAsset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path })
    });
}

/**
 * Mobile save path: upload the generated file as a temporary asset, hand its
 * relative uri to the native save bridge, then clean the asset up. The kernel
 * only accepts "/export/..." or "assets/..." uris; a frontend-generated file
 * can only take the assets route.
 */
export async function saveBlobFileMobile(
    fileName: string,
    blob: Blob,
    deps: MobileSaveDeps = {}
): Promise<MobileSaveResult> {
    const upload = deps.upload ?? uploadAsset;
    const saveExport = deps.saveExport ?? bridgeSave;
    const remove = deps.removeAsset ?? removeAsset;
    const assetName = uniqueAssetName(fileName, deps.now, deps.random);

    let assetPath = "";
    try {
        assetPath = await upload(assetName, blob);
    } catch {
        return "unavailable";
    }
    if (assetPath === "") {
        return "unavailable";
    }

    let outcome: "success" | "canceled" | "error";
    try {
        outcome = await saveExport(assetPath);
    } catch {
        outcome = "error";
    }
    try {
        await remove(assetPath);
    } catch (error) {
        console.warn("[daily-todo] failed to clean up exported asset", error);
    }

    if (outcome === "success") {
        return "saved";
    }
    if (outcome === "canceled") {
        return "cancelled";
    }
    return "unavailable";
}
